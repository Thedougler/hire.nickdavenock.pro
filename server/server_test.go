package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"testing/synctest"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func testSite() fstest.MapFS {
	return fstest.MapFS{
		"index.html":           {Data: []byte("<title>Nick Davenock</title>")},
		"index.html.br":        {Data: []byte("BR")},
		"index.html.gz":        {Data: []byte("GZ")},
		"404.html":             {Data: []byte("This page doesn't exist.")},
		"sent/index.html":      {Data: []byte("Sent.")},
		"_astro/app.abc123.js": {Data: []byte("console.log(1)")},
		"favicon.svg":          {Data: []byte("<svg/>")},
	}
}

func newTestApp(t *testing.T, cfg config) *app {
	t.Helper()
	a, err := newApp(cfg, testSite(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func get(t *testing.T, h http.Handler, path string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestStaticServing(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	cases := []struct {
		name, path, enc, wantBody, wantEnc, wantCache string
		wantStatus                                    int
	}{
		{"index identity", "/", "", "<title>Nick Davenock</title>", "", "public, max-age=0, stale-if-error=604800, no-transform", 200},
		{"index brotli preferred", "/", "gzip, deflate, br", "BR", "br", "", 200},
		{"index gzip", "/", "gzip", "GZ", "gzip", "", 200},
		{"brotli refused with q=0", "/", "br;q=0, gzip", "GZ", "gzip", "", 200},
		{"directory index", "/sent/", "", "Sent.", "", "", 200},
		{"directory without slash", "/sent", "", "Sent.", "", "", 200},
		{"hashed asset is immutable", "/_astro/app.abc123.js", "", "console.log(1)", "", "public, max-age=31536000, immutable", 200},
		{"missing page", "/nope", "", "This page doesn't exist.", "", "no-store", 404},
		{"files outside the build are not served", "/etc/passwd", "", "This page doesn't exist.", "", "", 404},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rec := get(t, h, c.path, map[string]string{"Accept-Encoding": c.enc})
			if rec.Code != c.wantStatus {
				t.Fatalf("status %d, want %d", rec.Code, c.wantStatus)
			}
			if got := rec.Body.String(); got != c.wantBody {
				t.Errorf("body %q, want %q", got, c.wantBody)
			}
			if got := rec.Header().Get("Content-Encoding"); got != c.wantEnc {
				t.Errorf("encoding %q, want %q", got, c.wantEnc)
			}
			if c.wantCache != "" && rec.Header().Get("Cache-Control") != c.wantCache {
				t.Errorf("cache %q, want %q", rec.Header().Get("Cache-Control"), c.wantCache)
			}
			if rec.Header().Get("Content-Security-Policy") == "" || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
				t.Error("security headers missing")
			}
		})
	}
}

// The page loads nothing from another origin and runs no WebAssembly or worker, so the policy allows none of them.
func TestContentSecurityPolicyAllowsOnlyThisOrigin(t *testing.T) {
	policy := get(t, newTestApp(t, config{}).siteHandler(), "/", nil).Header().Get("Content-Security-Policy")
	for _, directive := range []string{"connect-src 'self';", "worker-src 'none';"} {
		if !strings.Contains(policy, directive) {
			t.Errorf("the policy lacks %s %s", directive, policy)
		}
	}
	for _, allowance := range []string{"https:", "blob:", "wasm-unsafe-eval"} {
		if strings.Contains(policy, allowance) {
			t.Errorf("the policy allows %s: %s", allowance, policy)
		}
	}
}

func TestContentTypes(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	for path, want := range map[string]string{"/_astro/app.abc123.js": "text/javascript; charset=utf-8", "/favicon.svg": "image/svg+xml", "/": "text/html; charset=utf-8"} {
		if got := get(t, h, path, nil).Header().Get("Content-Type"); got != want {
			t.Errorf("%s: %q, want %q", path, got, want)
		}
	}
}

// A cache that holds one encoding must not be told that it already has another.
func TestAPageIsSentAgainOnlyInAnotherEncoding(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	encodings := []string{"", "gzip", "br"}
	for _, held := range encodings {
		etag := get(t, h, "/", map[string]string{"Accept-Encoding": held}).Header().Get("ETag")
		if etag == "" {
			t.Fatalf("no ETag for encoding %q", held)
		}
		for _, asked := range encodings {
			want := http.StatusOK
			if asked == held {
				want = http.StatusNotModified
			}
			rec := get(t, h, "/", map[string]string{"Accept-Encoding": asked, "If-None-Match": etag})
			if rec.Code != want || (want == http.StatusNotModified && rec.Body.Len() != 0) {
				t.Errorf("holding %q and asking for %q: got %d with %d bytes, want %d", held, asked, rec.Code, rec.Body.Len(), want)
			}
			if got := rec.Header().Get("Content-Encoding"); want == http.StatusNotModified && got != "" {
				t.Errorf("the 304 for %q has no body, but says it is encoded with %q", asked, got)
			}
		}
	}
}

// Cloudflare weakens a tag when it changes the encoding, and a cache may hold several versions (RFC 9110, 13.1.2).
func TestACacheThatHoldsThePageGetsA304(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	etag := get(t, h, "/", nil).Header().Get("ETag")
	for _, c := range []struct {
		name string
		held []string
		want int
	}{
		{"weak", []string{"W/" + etag}, http.StatusNotModified},
		{"in a list", []string{`"other", ` + etag}, http.StatusNotModified},
		{"weak, in a list without spaces", []string{`W/"other",W/` + etag + `,"third"`}, http.StatusNotModified},
		{"in a second header line", []string{`"other"`, etag}, http.StatusNotModified},
		{"any version", []string{"*"}, http.StatusNotModified},
		{"another version", []string{`W/"other", "third"`}, http.StatusOK},
		{"unquoted", []string{strings.Trim(etag, `"`)}, http.StatusOK},
		{"empty", []string{""}, http.StatusOK},
	} {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header["If-None-Match"] = c.held
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != c.want {
				t.Errorf("holding %q: got %d, want %d", c.held, rec.Code, c.want)
			}
		})
	}
	if rec := get(t, h, "/nope", map[string]string{"If-None-Match": "*"}); rec.Code != http.StatusNotFound {
		t.Errorf("a missing page: got %d, want 404", rec.Code)
	}
}

func TestStaticRejectsWrites(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /: %d", rec.Code)
	}
}

// The routes that the page no longer uses answer like one that never existed. /api/github named private repositories.
func TestUnknownAPIIsJSON404(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/nothing"}, {"GET", "/api/github"}, {"GET", "/api/trace"}, {"GET", "/api/docs"}, {"POST", "/api/chat"}, {"GET", "/api/flags"},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(route.method, route.path, nil))
		if rec.Code != 404 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") || strings.TrimSpace(rec.Body.String()) != `{"message":"Not found."}` {
			t.Errorf("%s %s: %d %s %s", route.method, route.path, rec.Code, rec.Header().Get("Content-Type"), rec.Body)
		}
	}
}

func TestClientIP(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "192.0.2.3:4567"
	if got := clientIP(r); got != "192.0.2.3" {
		t.Errorf("peer: %s", got)
	}
	r.Header.Set("X-Forwarded-For", "203.0.113.9, 192.0.2.1")
	if got := clientIP(r); got != "203.0.113.9" {
		t.Errorf("xff: %s", got)
	}
	r.Header.Set("Cf-Connecting-Ip", "198.51.100.7")
	if got := clientIP(r); got != "198.51.100.7" {
		t.Errorf("cf: %s", got)
	}
	r.Header.Set("Cf-Connecting-Ip", "not-an-ip")
	if got := clientIP(r); got != "203.0.113.9" {
		t.Errorf("bad cf falls back: %s", got)
	}
}

func TestValidateContact(t *testing.T) {
	ok := contactInput{Name: "Ada", Email: "ada@example.com", Message: "Hello, I have a role for you."}
	if p := validateContact(ok); len(p) != 0 {
		t.Fatalf("valid input rejected: %v", p)
	}
	bad := []contactInput{
		{Name: "", Email: ok.Email, Message: ok.Message},
		{Name: ok.Name, Email: "ada@example", Message: ok.Message},
		{Name: ok.Name, Email: "Ada <ada@example.com>", Message: ok.Message},
		{Name: ok.Name, Email: ok.Email, Message: "short"},
		{Name: ok.Name, Email: ok.Email, Message: strings.Repeat("x", 4001)},
		{Name: strings.Repeat("n", 121), Email: ok.Email, Message: ok.Message},
	}
	for i, in := range bad {
		if len(validateContact(in)) != 1 {
			t.Errorf("case %d: want one problem, got %v", i, validateContact(in))
		}
	}
}

func TestLimiter(t *testing.T) {
	l := newLimiter(2, time.Minute, 3, time.Hour)
	now := time.Unix(1_800_000_000, 0)
	if !l.allow("a", now) || !l.allow("a", now) || l.allow("a", now) {
		t.Fatal("per-key limit")
	}
	if !l.allow("b", now) || l.allow("c", now) {
		t.Fatal("global limit")
	}
	if l.allow("a", now.Add(2*time.Minute)) {
		t.Fatal("global window still full")
	}
	if !l.allow("a", now.Add(2*time.Hour)) {
		t.Fatal("windows should have expired")
	}
}

// Each pod keeps its own counts, so a limit meant for the whole site is shared between production's two pods.
func TestTwoPodsStayWithinTheSiteLimits(t *testing.T) {
	const pods, siteHourlyLimit = 2, 30
	now := time.Unix(1_800_000_000, 0)
	limiter := newContactRelay("", "", nil, nil).limiter
	perPod := 0
	for i := range siteHourlyLimit + 1 {
		if limiter.allow("visitor "+itoa(i), now) {
			perPod++
		}
	}
	if perPod*pods != siteHourlyLimit {
		t.Errorf("%d pods allow %d contact messages an hour, want %d", pods, perPod*pods, siteHourlyLimit)
	}
}

type fakeAlertmanager struct {
	*httptest.Server
	got   atomic.Int32
	last  atomic.Value
	fails bool
}

func newFakeAlertmanager(t *testing.T, fails bool) *fakeAlertmanager {
	f := &fakeAlertmanager{fails: fails}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v2/alerts" || r.Method != http.MethodPost {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		var alerts []amAlert
		_ = json.NewDecoder(r.Body).Decode(&alerts)
		f.last.Store(alerts)
		f.got.Add(1)
		if f.fails {
			w.WriteHeader(http.StatusInternalServerError)
		}
	}))
	t.Cleanup(f.Close)
	return f
}

func postJSON(h http.Handler, body any, ip string) *httptest.ResponseRecorder {
	b, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "/api/contact", strings.NewReader(string(b)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Cf-Connecting-Ip", ip)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// postForm posts as a browser without JavaScript does.
func postForm(h http.Handler, form url.Values) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/contact", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestContactDelivers(t *testing.T) {
	am := newFakeAlertmanager(t, false)
	a := newTestApp(t, config{alertmanagerURL: am.URL + "/"})
	h := a.siteHandler()
	started := time.Now().Add(-time.Minute).UnixMilli()
	rec := postJSON(h, contactInput{Name: "Ada\nLovelace", Email: "ada@example.com", Message: "We have a platform role.", Started: started}, "198.51.100.1")
	if rec.Code != 200 || am.got.Load() != 1 {
		t.Fatalf("status %d, deliveries %d", rec.Code, am.got.Load())
	}
	alert := am.last.Load().([]amAlert)[0]
	if alert.Labels["alertname"] != "PortfolioContact" || alert.Labels["severity"] != "contact" || alert.Labels["contact_id"] == "" {
		t.Errorf("labels %v", alert.Labels)
	}
	if !strings.Contains(alert.Annotations["summary"], "Ada Lovelace <ada@example.com>") || alert.Annotations["description"] != "We have a platform role." {
		t.Errorf("annotations %v", alert.Annotations)
	}
	if n := len(am.last.Load().([]amAlert)); n != 1 || strings.Contains(alert.Annotations["summary"], "part") {
		t.Errorf("a short message came as %d notifications, the first titled %q", n, alert.Annotations["summary"])
	}
	if !alert.EndsAt.After(alert.StartsAt) {
		t.Error("alert must expire")
	}
	if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("sent")); got != 1 {
		t.Errorf("sent counter %v", got)
	}
}

// ntfyMessage is the text that ntfy makes of one contact alert, with timestamps of the greatest length.
// Context7: /binwiederhier/ntfy, "alertmanager template" (server/templates/alertmanager.yml)
func ntfyMessage(a amAlert) string {
	const at = "2026-12-30T05:00:00.123456789Z"
	return "Status: Firing\nReceiver: ntfy-contact\nAlert: " + a.Labels["alertname"] + "\nInstance: <no value>\nSeverity: " + a.Labels["severity"] +
		"\nStarts at: " + at + "\nEnds at: " + at + "\nSummary: " + a.Annotations["summary"] + "\nDescription: " + a.Annotations["description"] + "\nSource: \n\n"
}

// ntfy refuses a message over 4,096 bytes, and by then the visitor has read "Message sent."
func TestContactDeliversTheLongestMessageWhole(t *testing.T) {
	longest := func(s string) string { return string([]rune(strings.Repeat(s, 4000))[:3999]) + "." }
	for name, message := range map[string]string{
		"words":              longest("We need someone to look after our servers. "),
		"paragraphs":         longest("Dear Nick,\n\nWe have a role.\n"),
		"one unbroken word":  longest("x"),
		"three-byte letters": longest("語"),
		"four-byte letters":  longest("🙂"),
	} {
		t.Run(name, func(t *testing.T) {
			am := newFakeAlertmanager(t, false)
			h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
			in := contactInput{Name: strings.Repeat("🙂", 120), Email: strings.Repeat("a", 242) + "@example.com", Message: message}
			if rec := postJSON(h, in, "198.51.100.1"); rec.Code != http.StatusOK || am.got.Load() != 1 {
				t.Fatalf("status %d %s, deliveries %d", rec.Code, rec.Body, am.got.Load())
			}
			alerts := am.last.Load().([]amAlert)
			var got strings.Builder
			ids := map[string]bool{}
			for i, alert := range alerts {
				got.WriteString(alert.Annotations["description"])
				ids[alert.Labels["contact_id"]] = true
				if n := len(ntfyMessage(alert)); n > 4096 {
					t.Errorf("part %d is %d bytes in ntfy, which refuses more than 4096", i+1, n)
				}
				if want := fmt.Sprintf("part %d of %d", i+1, len(alerts)); !strings.HasSuffix(alert.Annotations["summary"], want) {
					t.Errorf("summary %q doesn't end in %q", alert.Annotations["summary"], want)
				}
			}
			if got.String() != message {
				t.Errorf("the parts hold %d bytes, the message %d", got.Len(), len(message))
			}
			// Alertmanager groups by contact_id and sends one alert per group, so parts that share one are lost.
			if len(ids) != len(alerts) {
				t.Errorf("%d parts have %d contact_ids", len(alerts), len(ids))
			}
		})
	}
}

func TestContactSpamIsSilentlyDropped(t *testing.T) {
	am := newFakeAlertmanager(t, false)
	h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
	valid := contactInput{Name: "Bot", Email: "bot@example.com", Message: "Buy my backlinks today!"}
	honeypot := valid
	honeypot.Website = "http://spam.example"
	if rec := postJSON(h, honeypot, "198.51.100.2"); rec.Code != 200 {
		t.Errorf("spam should look accepted, got %d", rec.Code)
	}
	if am.got.Load() != 0 {
		t.Fatalf("spam delivered %d times", am.got.Load())
	}
}

func TestContactValidationAndRateLimit(t *testing.T) {
	am := newFakeAlertmanager(t, false)
	h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
	if rec := postJSON(h, contactInput{Name: "Ada", Email: "nope", Message: "Hello there, friend."}, "198.51.100.3"); rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "email") {
		t.Fatalf("invalid email: %d %s", rec.Code, rec.Body.String())
	}
	in := contactInput{Name: "Ada", Email: "ada@example.com", Message: "Hello there, friend."}
	for i := 0; i < 3; i++ {
		if rec := postJSON(h, in, "198.51.100.4"); rec.Code != 200 {
			t.Fatalf("message %d: %d", i, rec.Code)
		}
	}
	if rec := postJSON(h, in, "198.51.100.4"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("fourth message: %d", rec.Code)
	}
}

// limitPassesOn is a transport whose time limit passes when its channel receives, in place of the client's own timer.
type limitPassesOn <-chan struct{}

func (passed limitPassesOn) RoundTrip(r *http.Request) (*http.Response, error) {
	ctx, cancel := context.WithCancelCause(r.Context())
	defer cancel(nil)
	go func() {
		select {
		case <-passed:
			cancel(context.DeadlineExceeded)
		case <-ctx.Done():
		}
	}()
	return http.DefaultTransport.RoundTrip(r.WithContext(ctx))
}

// pipeListener serves in-process connections, which a synctest bubble can see are idle; a loopback socket's it can't.
// Context7: /golang/go, "testing/synctest net.Pipe http"
type pipeListener struct {
	conns  chan net.Conn
	closed chan struct{}
	close  func()
}

func newPipeListener() *pipeListener {
	l := &pipeListener{conns: make(chan net.Conn), closed: make(chan struct{})}
	l.close = sync.OnceFunc(func() { close(l.closed) })
	return l
}

func (l *pipeListener) Close() error   { l.close(); return nil }
func (l *pipeListener) Addr() net.Addr { return &net.UnixAddr{Name: "pipe"} }
func (l *pipeListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.conns:
		return c, nil
	case <-l.closed:
		return nil, net.ErrClosed
	}
}

func (l *pipeListener) dial(context.Context, string, string) (net.Conn, error) {
	server, client := net.Pipe()
	select {
	case l.conns <- server:
		return client, nil
	case <-l.closed:
		return nil, net.ErrClosed
	}
}

func TestDrainRefusesNewRequestsEverywhereWhileOneFinishes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		held := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-release })
		listeners := []*pipeListener{newPipeListener(), newPipeListener()}
		var servers []*http.Server
		get := func(l *pipeListener) (int, error) {
			res, err := (&http.Transport{DialContext: l.dial, DisableKeepAlives: true}).RoundTrip(httptest.NewRequest(http.MethodGet, "http://test/", nil))
			if err != nil {
				return 0, err
			}
			return res.StatusCode, res.Body.Close()
		}
		for _, l := range listeners {
			s := &http.Server{Handler: held}
			servers = append(servers, s)
			go func() { _ = s.Serve(l) }()
		}
		status, drained := make(chan int, 1), make(chan struct{})
		go func() { code, _ := get(listeners[0]); status <- code }()
		synctest.Wait() // the request is in flight
		go func() { drain(servers); close(drained) }()
		synctest.Wait() // drain is waiting for it
		select {
		case <-drained:
			t.Error("drained with a request still in flight")
		default:
		}
		for i, l := range listeners {
			select {
			case <-l.closed:
				if _, err := get(l); err == nil {
					t.Errorf("listener %d answered a new request", i)
				}
			default:
				t.Errorf("listener %d still accepts requests", i)
			}
		}
		close(release)
		if code := <-status; code != http.StatusOK {
			t.Errorf("the request in flight got %d", code)
		}
		<-drained
	})
}

func TestContactDeliveryFailureIsReported(t *testing.T) {
	const failure = "Your message didn't send. Please try again in a few minutes. You can also email me at hire@nickdavenock.pro."
	const failureOnPage = `Your message didn't send. Please try again in a few minutes. You can also email me at <a href="mailto:hire@nickdavenock.pro">hire@nickdavenock.pro</a>.`
	// Accepts each message and never answers: it says when it has read one, then when the client has hung up.
	received, hungUp := make(chan struct{}), make(chan struct{}, 2)
	silent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		received <- struct{}{}
		<-r.Context().Done()
		hungUp <- struct{}{}
	}))
	t.Cleanup(silent.Close)
	refused := httptest.NewServer(http.NotFoundHandler())
	refusedURL := refused.URL
	refused.Close()
	failing := newFakeAlertmanager(t, true)
	redirecting := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/login" {
			http.Redirect(w, r, "/login", http.StatusFound)
		}
	}))
	t.Cleanup(redirecting.Close)

	cases := []struct {
		name, relay string
		silent      bool
	}{
		{"empty relay URL", "", false},
		{"relay returns 500", failing.URL, false},
		{"relay redirects to a page that answers 200", redirecting.URL, false},
		{"connection refused", refusedURL, false},
		{"relay slower than the client timeout", silent.URL, true},
	}
	const ip = "198.51.100.20"
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			a := newTestApp(t, config{alertmanagerURL: tc.relay})
			if tc.silent {
				a.contact.client.Transport = limitPassesOn(received)
			}
			h := a.siteHandler()

			in := contactInput{Name: `Ada <b>"&" Lovelace`, Email: "ada@example.com", Message: `Hello <i>there</i> & "friends".`, Started: time.Now().Add(-time.Minute).UnixMilli()}
			rec := postJSON(h, in, ip)
			var body map[string]string
			_ = json.Unmarshal(rec.Body.Bytes(), &body)
			if rec.Code != http.StatusServiceUnavailable || body["message"] != failure {
				t.Fatalf("json: %d %s", rec.Code, rec.Body.String())
			}

			form := url.Values{"name": {in.Name}, "email": {in.Email}, "message": {in.Message}}
			req := httptest.NewRequest(http.MethodPost, "/api/contact", strings.NewReader(form.Encode()))
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			req.Header.Set("Cf-Connecting-Ip", ip)
			rec = httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			page := rec.Body.String()
			if rec.Code != http.StatusServiceUnavailable || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") || rec.Header().Get("Location") != "" {
				t.Fatalf("form: %d %q %s", rec.Code, rec.Header().Get("Content-Type"), rec.Header().Get("Location"))
			}
			if !strings.Contains(page, `role="alert"`) || !strings.Contains(html.UnescapeString(page), failureOnPage) {
				t.Errorf("form page lacks the alert: %s", page)
			}
			// Without no-transform, Cloudflare replaces the address with "[email protected]" until a script decodes it.
			if got := rec.Header().Get("Cache-Control"); got != "no-store, no-transform" {
				t.Errorf("form page cache %q", got)
			}
			for _, v := range []string{html.EscapeString(in.Name), html.EscapeString(in.Message)} {
				if !strings.Contains(page, v) {
					t.Errorf("form page does not prefill %q", v)
				}
			}
			if strings.Contains(page, "<b>") || strings.Contains(page, "<i>") {
				t.Errorf("form page echoes raw markup")
			}
			if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("delivery_failed")); got != 2 {
				t.Errorf("delivery_failed %v after two failed submissions", got)
			}
			if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("sent")); got != 0 {
				t.Errorf("sent %v after failed submissions", got)
			}
			if tc.silent {
				for range 2 { // the JSON message and the form post
					<-hungUp
				}
			}
		})
	}

	t.Run("retry after the relay recovers", func(t *testing.T) {
		var down atomic.Bool
		down.Store(true)
		var accepted atomic.Int32
		relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if down.Load() {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			accepted.Add(1)
		}))
		t.Cleanup(relay.Close)
		a := newTestApp(t, config{alertmanagerURL: relay.URL})
		h := a.siteHandler()
		in := contactInput{Name: "Ada", Email: "ada@example.com", Message: "Hello there, friend.", Started: time.Now().Add(-time.Minute).UnixMilli()}
		if rec := postJSON(h, in, ip); rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("failing relay: %d", rec.Code)
		}
		down.Store(false)
		if rec := postJSON(h, in, ip); rec.Code != http.StatusOK {
			t.Fatalf("recovered relay: %d", rec.Code)
		}
		if accepted.Load() != 1 {
			t.Errorf("accepted deliveries %d", accepted.Load())
		}
		if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("sent")); got != 1 {
			t.Errorf("sent %v", got)
		}
		if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("delivery_failed")); got != 1 {
			t.Errorf("delivery_failed %v", got)
		}
	})
}

func TestContactLogsNoPersonalData(t *testing.T) {
	const name, email, message = "Grace Hopper-Test", "grace.private@example.com", "Remember the secret handshake, please."
	for _, tc := range []struct {
		name  string
		fails bool
	}{{"delivered", false}, {"delivery failed", true}} {
		t.Run(tc.name, func(t *testing.T) {
			am := newFakeAlertmanager(t, tc.fails)
			var buf bytes.Buffer
			a, err := newApp(config{alertmanagerURL: am.URL}, testSite(), slog.New(slog.NewTextHandler(&buf, nil)))
			if err != nil {
				t.Fatal(err)
			}
			in := contactInput{Name: name, Email: email, Message: message, Started: time.Now().Add(-time.Minute).UnixMilli()}
			postJSON(a.siteHandler(), in, "198.51.100.30")
			if am.got.Load() != 1 {
				t.Fatalf("deliveries %d", am.got.Load())
			}
			id := am.last.Load().([]amAlert)[0].Labels["contact_id"]
			logs := buf.String()
			if id == "" || !strings.Contains(logs, id) {
				t.Errorf("logs lack contact_id %q: %s", id, logs)
			}
			for _, secret := range []string{name, email, message} {
				if strings.Contains(logs, secret) {
					t.Errorf("logs hold personal data %q: %s", secret, logs)
				}
			}
		})
	}
}

// A visitor whose message is refused for any reason can still write to Nick.
func TestContactRefusalsGiveTheAddress(t *testing.T) {
	ok := contactInput{Name: "Ada", Email: "ada@example.com", Message: "Hello there, friend."}
	now := time.Now()
	invalid, tooFast := ok, ok
	invalid.Message = "short"
	tooFast.Started = now.UnixMilli()
	encode := func(in contactInput) (asJSON, asForm string) {
		body, _ := json.Marshal(in)
		return string(body), url.Values{"name": {in.Name}, "email": {in.Email}, "message": {in.Message}, "started": {strconv.FormatInt(in.Started, 10)}}.Encode()
	}
	cases := []struct {
		name       string
		in         contactInput
		broken     bool
		sentBefore int
		wantStatus int
	}{
		{name: "invalid", in: invalid, wantStatus: http.StatusUnprocessableEntity},
		{name: "too fast", in: tooFast, wantStatus: http.StatusUnprocessableEntity},
		{name: "unreadable", broken: true, wantStatus: http.StatusBadRequest},
		{name: "rate limited", in: ok, sentBefore: 3, wantStatus: http.StatusTooManyRequests},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			am := newFakeAlertmanager(t, false)
			a := newTestApp(t, config{alertmanagerURL: am.URL})
			a.contact.now = func() time.Time { return now } // so that "too fast" stays too fast on a slow machine
			h := a.siteHandler()
			for range tc.sentBefore {
				postJSON(h, ok, "198.51.100.50")
			}
			asJSON, asForm := encode(tc.in)
			if tc.broken {
				asJSON, asForm = "{", "name=%zz"
			}
			for contentType, body := range map[string]string{"application/json": asJSON, "application/x-www-form-urlencoded": asForm} {
				req := httptest.NewRequest(http.MethodPost, "/api/contact", strings.NewReader(body))
				req.Header.Set("Content-Type", contentType)
				req.Header.Set("Cf-Connecting-Ip", "198.51.100.50")
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, req)
				if rec.Code != tc.wantStatus || !strings.Contains(rec.Body.String(), "You can also email me at") || !strings.Contains(rec.Body.String(), "hire@nickdavenock.pro") {
					t.Errorf("%s: %d %s", contentType, rec.Code, rec.Body.String())
				}
			}
		})
	}
}

func TestContactTooFastIsAskedToRetry(t *testing.T) {
	const tooFast = "Give the form a moment, then send your message again. You can also email me at hire@nickdavenock.pro."
	am := newFakeAlertmanager(t, false)
	a := newTestApp(t, config{alertmanagerURL: am.URL})
	h := a.siteHandler()
	valid := contactInput{Name: "Ada", Email: "ada@example.com", Message: "Hello there, friend."}
	const ip = "198.51.100.40"
	now := time.Now()
	for _, started := range []int64{now.UnixMilli(), now.Add(-time.Second).UnixMilli()} {
		in := valid
		in.Started = started
		rec := postJSON(h, in, ip)
		var body map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		if rec.Code != http.StatusUnprocessableEntity || body["message"] != tooFast {
			t.Fatalf("too fast: %d %s", rec.Code, rec.Body.String())
		}
	}
	if am.got.Load() != 0 {
		t.Fatalf("too-fast messages delivered %d times", am.got.Load())
	}
	if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("too_fast")); got != 2 {
		t.Errorf("too_fast counter %v", got)
	}
	fresh := valid
	fresh.Started = now.Add(-time.Minute).UnixMilli()
	for i := 0; i < 3; i++ {
		if rec := postJSON(h, fresh, ip); rec.Code != http.StatusOK {
			t.Fatalf("message %d after too-fast attempts: %d", i, rec.Code)
		}
	}
	clockAhead := valid
	clockAhead.Started = now.Add(time.Hour).UnixMilli()
	if rec := postJSON(h, clockAhead, "198.51.100.43"); rec.Code != http.StatusOK {
		t.Errorf("a visitor whose clock runs ahead: %d %s", rec.Code, rec.Body.String())
	}
	honeypot := fresh
	honeypot.Website = "http://spam.example"
	spam := postJSON(h, honeypot, "198.51.100.41")
	real := postJSON(h, fresh, "198.51.100.42")
	if spam.Code != real.Code || spam.Body.String() != real.Body.String() {
		t.Errorf("honeypot answers %d %q, real success %d %q", spam.Code, spam.Body.String(), real.Code, real.Body.String())
	}
}

func TestContactFormPostRedirects(t *testing.T) {
	am := newFakeAlertmanager(t, false)
	h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
	rec := postForm(h, url.Values{"name": {"Ada"}, "email": {"ada@example.com"}, "message": {"Hello from a browser without JavaScript."}})
	if rec.Code != http.StatusSeeOther || rec.Header().Get("Location") != "/sent/" || am.got.Load() != 1 {
		t.Fatalf("%d %s, deliveries %d", rec.Code, rec.Header().Get("Location"), am.got.Load())
	}
}

// Without JavaScript a browser URL-encodes the form, so each of these characters takes nine bytes.
func TestContactFormPostTakesTheLongestMessageInAnyScript(t *testing.T) {
	am := newFakeAlertmanager(t, false)
	h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
	rec := postForm(h, url.Values{"name": {strings.Repeat("名", 120)}, "email": {"ada@example.com"}, "message": {strings.Repeat("語", 4000)}})
	if rec.Code != http.StatusSeeOther || am.got.Load() != 1 {
		t.Fatalf("status %d, deliveries %d", rec.Code, am.got.Load())
	}
}

// A browser counts a line break as one character towards the form's maxlength, and posts it as two. Bytes that aren't
// UTF-8 come only from something other than a browser.
func TestContactFormPostReadsTheTextAsTheVisitorSawIt(t *testing.T) {
	for name, c := range map[string]struct{ posted, want string }{
		"line breaks":   {strings.Repeat("a line\r\n", 571) + "end", strings.Repeat("a line\n", 571) + "end"}, // 4,000 characters
		"invalid bytes": {"Hello there" + strings.Repeat("\x80", 3900), "Hello there\uFFFD"},
	} {
		t.Run(name, func(t *testing.T) {
			am := newFakeAlertmanager(t, false)
			h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
			if rec := postForm(h, url.Values{"name": {"Ada"}, "email": {"ada@example.com"}, "message": {c.posted}}); rec.Code != http.StatusSeeOther {
				t.Fatalf("status %d", rec.Code)
			}
			var got strings.Builder
			for _, alert := range am.last.Load().([]amAlert) {
				got.WriteString(alert.Annotations["description"])
			}
			if got.String() != c.want {
				t.Errorf("delivered %d bytes, want %d", got.Len(), len(c.want))
			}
		})
	}
}

func TestRUM(t *testing.T) {
	a := newTestApp(t, config{})
	h := a.siteHandler()
	post := func(body string, headers map[string]string) int {
		req := httptest.NewRequest(http.MethodPost, "/api/rum", strings.NewReader(body))
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	if c := post(`{"kind":"view","path":"/","referrer":"www.linkedin.com","width":390}`, map[string]string{"Cf-Ipcountry": "CA", "Cf-Connecting-Ip": "198.51.100.9"}); c != 204 {
		t.Fatalf("view: %d", c)
	}
	if got := testutil.ToFloat64(a.metrics.pageViews.WithLabelValues("/", "linkedin.com", "CA", "phone")); got != 1 {
		t.Errorf("page view counter %v", got)
	}
	post(`{"kind":"view","path":"/","width":1400}`, map[string]string{"Cf-Connecting-Ip": "198.51.100.9", "User-Agent": "same"})
	post(`{"kind":"view","path":"/","width":1400}`, map[string]string{"Cf-Connecting-Ip": "198.51.100.9", "User-Agent": "same"})
	if got := testutil.ToFloat64(a.metrics.visitorsDay); got != 2 {
		t.Errorf("distinct visitors %v, want 2", got)
	}
	if c := post(`{"kind":"vital","name":"LCP","value":812,"rating":"good","width":1400}`, nil); c != 204 {
		t.Fatalf("vital: %d", c)
	}
	if c := post(`{"kind":"vital","name":"CLS","value":0.02,"rating":"good","width":1400}`, nil); c != 204 {
		t.Fatalf("cls: %d", c)
	}
	if n := testutil.CollectAndCount(a.metrics.vitalSeconds); n != 1 {
		t.Errorf("vital series %d", n)
	}
	for _, bad := range []string{`{"kind":"vital","name":"FID","value":1}`, `{"kind":"vital","name":"LCP","value":-1}`, `{"kind":"other"}`, `not json`} {
		if c := post(bad, nil); c != 400 {
			t.Errorf("%s: %d, want 400", bad, c)
		}
	}
}

func TestRUMBoundsLabelCardinality(t *testing.T) {
	r := newRUM(newMetrics(prometheus.NewRegistry()))
	for i := 0; i < maxReferrers+10; i++ {
		r.record(rumBeacon{Kind: "view", Path: "/x" + itoa(i), Referrer: "site" + itoa(i) + ".example"}, "zz", "1.2.3.4", "", time.Now())
	}
	if got := r.referrerLabel("late.example"); got != "other" {
		t.Errorf("referrer past the cap: %s", got)
	}
	if n := testutil.CollectAndCount(r.m.pageViews); n > maxReferrers+1 {
		t.Errorf("page view series %d exceeds the bound", n)
	}
}

func TestVisitorSaltRotatesDaily(t *testing.T) {
	r := newRUM(newMetrics(prometheus.NewRegistry()))
	day1 := time.Date(2026, 12, 19, 23, 0, 0, 0, time.UTC)
	r.countVisitor("1.2.3.4", "ua", day1)
	r.countVisitor("1.2.3.4", "ua", day1.Add(30*time.Minute))
	if got := testutil.ToFloat64(r.m.visitorsDay); got != 1 {
		t.Fatalf("same visitor counted %v times", got)
	}
	r.countVisitor("1.2.3.4", "ua", day1.Add(2*time.Hour))
	if got := testutil.ToFloat64(r.m.visitorsDay); got != 1 {
		t.Fatalf("new day should start at 1, got %v", got)
	}
}

// showcaseQuery is the shape every /api/live query must have: one showcase series, optionally a range on it, inside at
// most one function. A query that names any other series could publish a figure the showcase allowlist doesn't cover.
var showcaseQuery = regexp.MustCompile(`^(?:[a-z_]+\()?showcase:[a-z0-9_]+:[a-z0-9_]+(?:\[\d+[smhd]\])?\)?$`)

func TestLiveSeriesReadOnlyShowcase(t *testing.T) {
	for key, q := range liveSeries {
		if !showcaseQuery.MatchString(q) {
			t.Errorf("%s: query %q must read exactly one showcase series", key, q)
		}
	}
}

func TestLiveFigures(t *testing.T) {
	var calls atomic.Int32
	prom := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		q := r.URL.Query().Get("query")
		if !showcaseQuery.MatchString(q) {
			t.Errorf("query %q must read exactly one showcase series", q)
		}
		_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"value":[1,"0.9994"]}]}}`)
	}))
	defer prom.Close()
	a := newTestApp(t, config{prometheusURL: prom.URL})
	h := a.siteHandler()
	rec := get(t, h, "/api/live", nil)
	// Prometheus has a value for every series, so anything more here is a figure that the page doesn't show.
	if body := strings.TrimSpace(rec.Body.String()); rec.Code != 200 || body != `{"uptime_7d_ratio":0.9994}` {
		t.Fatalf("%d %s", rec.Code, body)
	}
	first := calls.Load()
	get(t, h, "/api/live", nil)
	if calls.Load() != first {
		t.Error("second request within the TTL should use the cache")
	}
}

func TestLiveFigureWithoutAValueIsLeftOut(t *testing.T) {
	prom := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"status":"success","data":{"result":[]}}`)
	}))
	defer prom.Close()
	rec := get(t, newTestApp(t, config{prometheusURL: prom.URL}).siteHandler(), "/api/live", nil)
	if body := strings.TrimSpace(rec.Body.String()); rec.Code != 200 || body != `{}` {
		t.Fatalf("%d %s", rec.Code, body)
	}
}

// The page takes an error without a message for one of Cloudflare or the proxy, and says that the homelab is down.
func TestLiveDisabledAndDown(t *testing.T) {
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(500) }))
	defer down.Close()
	for name, prometheus := range map[string]string{"disabled": "", "down": down.URL} {
		rec := get(t, newTestApp(t, config{prometheusURL: prometheus}).siteHandler(), "/api/live", nil)
		var body struct{ Message string }
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 503 || body.Message == "" {
			t.Errorf("%s: %d %q, want a 503 with a message", name, rec.Code, rec.Body.String())
		}
	}
}

func TestAdmin(t *testing.T) {
	a := newTestApp(t, config{})
	get(t, a.siteHandler(), "/", nil)
	h := a.adminHandler()
	if rec := get(t, h, "/healthz", nil); rec.Code != 200 {
		t.Fatal("healthz")
	}
	rec := get(t, h, "/metrics", nil)
	if !strings.Contains(rec.Body.String(), `portfolio_http_requests_total{code="200",route="page"} 1`) {
		t.Fatalf("metrics:\n%s", rec.Body.String())
	}
}

func TestRouteGroupIsBounded(t *testing.T) {
	for path, want := range map[string]string{"/": "page", "/_astro/x.js": "asset", "/api/live": "live", "/api/contact": "contact", "/api/rum": "rum", "/api/github": "other", "/wp-login.php": "other", "/api/x": "other"} {
		if got := routeGroup(path); got != want {
			t.Errorf("%s: %s, want %s", path, got, want)
		}
	}
}

func TestAcceptsEncoding(t *testing.T) {
	cases := map[string]bool{"br": true, "gzip, br": true, "br;q=0": false, "BR; q=0.5": true, "gzip": false, "": false}
	for header, want := range cases {
		if got := acceptsEncoding(header, "br"); got != want {
			t.Errorf("%q: %v", header, got)
		}
	}
}
