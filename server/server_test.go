package main

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"html"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"testing/synctest"
	"time"
	"unicode/utf8"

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
		"prompt.json":          {Data: []byte(`{"system":"Answer from the notes only.","notes":[{"topic":"Backups","text":"Longhorn backs up every volume."}]}`)},
	}
}

func newTestApp(t *testing.T, cfg config) *app {
	t.Helper()
	if cfg.podName == "" {
		cfg.podName = "portfolio-test"
	}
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
		{"index identity", "/", "", "<title>Nick Davenock</title>", "", "public, max-age=0, must-revalidate, no-transform", 200},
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

// The smoke test makes no outbound call, so this is what stops an image that can't verify GitHub or Context7.
func TestSmokeNeedsCACertificates(t *testing.T) {
	ca := httptest.NewTLSServer(http.NotFoundHandler())
	defer ca.Close()
	bundle := x509.NewCertPool()
	bundle.AddCert(ca.Certificate())
	unreadable := errors.New("open /etc/ssl/certs/ca-certificates.crt: permission denied")

	cases := []struct {
		name  string
		roots *x509.CertPool
		err   error
		want  string // empty when the check passes
	}{
		{"a bundle", bundle, nil, ""},
		{"no bundle, as on scratch", x509.NewCertPool(), nil, "CA bundle missing: the image has no root certificates, so HTTPS to GitHub and Context7 would fail"},
		{"a bundle it can't read", nil, unreadable, "CA bundle unreadable: open /etc/ssl/certs/ca-certificates.crt: permission denied"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := ""
			if err := checkRoots(c.roots, c.err); err != nil {
				got = err.Error()
			}
			if got != c.want {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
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

func TestETagRevalidation(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	etag := get(t, h, "/", nil).Header().Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}
	if rec := get(t, h, "/", map[string]string{"If-None-Match": etag}); rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Fatalf("revalidation: %d with %d bytes", rec.Code, rec.Body.Len())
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

func TestEdgeFromRay(t *testing.T) {
	for ray, want := range map[string]string{"8f1b2c3d4e5f6a7b-YVR": "YVR", "abc-SEA ": "SEA", "": "", "abc-yvr": "", "abc-YVRX": "", "<script>-YVR": "YVR"} {
		if got := edgeFromRay(ray); got != want {
			t.Errorf("%q: %q, want %q", ray, got, want)
		}
	}
}

func TestTrace(t *testing.T) {
	h := newTestApp(t, config{podName: "portfolio-7d9f"}).siteHandler()
	rec := get(t, h, "/api/trace", map[string]string{"Cf-Ray": "8f1b2c3d4e5f6a7b-YVR"})
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["pod"] != "portfolio-7d9f" || body["edge"] != "YVR" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("trace %v", body)
	}
	rec = get(t, h, "/api/trace", nil)
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body["edge"] != nil {
		t.Fatalf("edge without Cloudflare: %v", body["edge"])
	}
}

func TestUnknownAPIIsJSON404(t *testing.T) {
	rec := get(t, newTestApp(t, config{}).siteHandler(), "/api/nothing", nil)
	if rec.Code != 404 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("%d %s", rec.Code, rec.Header().Get("Content-Type"))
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
	const pods = 2
	now := time.Unix(1_800_000_000, 0)
	for _, tc := range []struct {
		name    string
		limiter *limiter
		site    int
	}{
		{"contact messages an hour", newContactRelay("", "", nil, nil).limiter, 30},
		{"chat questions an hour", newClusterLLM("", testSite()).limiter, 120},
	} {
		perPod := 0
		for i := range tc.site + 1 {
			if tc.limiter.allow("visitor "+itoa(i), now) {
				perPod++
			}
		}
		if perPod*pods != tc.site {
			t.Errorf("%s: %d pods allow %d, want %d", tc.name, pods, perPod*pods, tc.site)
		}
	}
	if month := docsPerDay * pods * 31; month > 1000 {
		t.Errorf("%d pods can make %d Context7 calls a month; the free plan has 1,000", pods, month)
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
	if !alert.EndsAt.After(alert.StartsAt) {
		t.Error("alert must expire")
	}
	if got := testutil.ToFloat64(a.metrics.contact.WithLabelValues("sent")); got != 1 {
		t.Errorf("sent counter %v", got)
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
			a, err := newApp(config{alertmanagerURL: am.URL, podName: "portfolio-test"}, testSite(), slog.New(slog.NewTextHandler(&buf, nil)))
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
	form := url.Values{"name": {"Ada"}, "email": {"ada@example.com"}, "message": {"Hello from a browser without JavaScript."}}
	req := httptest.NewRequest(http.MethodPost, "/api/contact", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusSeeOther || rec.Header().Get("Location") != "/sent/" || am.got.Load() != 1 {
		t.Fatalf("%d %s, deliveries %d", rec.Code, rec.Header().Get("Location"), am.got.Load())
	}
}

// Without JavaScript a browser URL-encodes the form, so each of these characters takes nine bytes.
func TestContactFormPostTakesTheLongestMessageInAnyScript(t *testing.T) {
	am := newFakeAlertmanager(t, false)
	h := newTestApp(t, config{alertmanagerURL: am.URL}).siteHandler()
	form := url.Values{"name": {strings.Repeat("名", 120)}, "email": {"ada@example.com"}, "message": {strings.Repeat("語", 4000)}}
	req := httptest.NewRequest(http.MethodPost, "/api/contact", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusSeeOther || am.got.Load() != 1 {
		t.Fatalf("status %d, deliveries %d", rec.Code, am.got.Load())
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
		switch q {
		case "showcase:machines_expected:count":
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"value":[1,"4"]}]}}`)
		case "showcase:pods_running:count":
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[{"value":[1,"212"]}]}}`)
		default:
			_, _ = io.WriteString(w, `{"status":"success","data":{"result":[]}}`)
		}
	}))
	defer prom.Close()
	a := newTestApp(t, config{prometheusURL: prom.URL})
	h := a.siteHandler()
	rec := get(t, h, "/api/live", nil)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != 200 || body["machines_expected"] != 4.0 || body["pods_running"] != 212.0 || body["at"] == nil {
		t.Fatalf("%d %v", rec.Code, body)
	}
	if _, ok := body["cpu_used_ratio"]; ok {
		t.Error("absent series must be left out")
	}
	first := calls.Load()
	get(t, h, "/api/live", nil)
	if calls.Load() != first {
		t.Error("second request within the TTL should use the cache")
	}
	var trace map[string]any
	_ = json.Unmarshal(get(t, h, "/api/trace", nil).Body.Bytes(), &trace)
	if trace["nodes"] != 4.0 {
		t.Errorf("trace nodes %v", trace["nodes"])
	}
}

func TestLiveDisabledAndDown(t *testing.T) {
	if rec := get(t, newTestApp(t, config{}).siteHandler(), "/api/live", nil); rec.Code != 503 {
		t.Fatalf("disabled: %d", rec.Code)
	}
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(500) }))
	defer down.Close()
	if rec := get(t, newTestApp(t, config{prometheusURL: down.URL}).siteHandler(), "/api/live", nil); rec.Code != 503 {
		t.Fatalf("down: %d", rec.Code)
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
	for path, want := range map[string]string{"/": "page", "/_astro/x.js": "asset", "/api/rum": "rum", "/api/github": "github", "/api/docs": "docs", "/wp-login.php": "other", "/api/x": "other"} {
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

// newFakeFlagd answers OFREP bulk evaluations like the homelab's flags: every flag on for a preview visitor, off for
// everyone else. It also returns a flag the site doesn't know, which must be ignored.
func newFakeFlagd(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/ofrep/v1/evaluate/flags" {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		var body struct {
			Context map[string]any `json:"context"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		on := body.Context["preview"] == true
		_ = json.NewEncoder(w).Encode(map[string]any{"flags": []map[string]any{
			{"key": "cluster-llm", "value": on}, {"key": "something-else", "value": true},
		}})
	}))
	t.Cleanup(srv.Close)
	return srv
}

// newFakeLLM is an OpenAI-compatible server: it lists one model and streams a two-piece answer. chatStatus makes the
// answer fail instead; the request body is kept in got.
func newFakeLLM(t *testing.T, chatStatus int, got *atomic.Value) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/models", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"qwen3-4b"}]}`)
	})
	mux.HandleFunc("POST /v1/chat/completions", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got.Store(string(b))
		if chatStatus != http.StatusOK {
			w.WriteHeader(chatStatus)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, data := range []string{
			`{"choices":[{"delta":{"role":"assistant"}}]}`,
			`{"choices":[{"delta":{"content":"Longhorn backs up "}}]}`,
			`{"choices":[{"delta":{"content":"every volume."}}]}`,
			`[DONE]`,
		} {
			_, _ = io.WriteString(w, "data: "+data+"\n\n")
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func flagsFor(t *testing.T, h http.Handler, path string) map[string]any {
	t.Helper()
	rec := get(t, h, path, nil)
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || rec.Code != 200 {
		t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
	}
	return out
}

func postChat(h http.Handler, body, ip string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/chat", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Cf-Connecting-Ip", ip)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestFlagsAreOffWithoutFlagd(t *testing.T) {
	out := flagsFor(t, newTestApp(t, config{}).siteHandler(), "/api/flags?preview=1")
	if out["clusterLlm"] != false {
		t.Fatalf("%v", out)
	}
	if _, ok := out["browserLlm"]; ok {
		t.Errorf("the in-browser model is no longer flagged: %v", out)
	}
}

func TestClusterFlagNeedsAnAnsweringModel(t *testing.T) {
	flagd := newFakeFlagd(t)
	llm := newFakeLLM(t, http.StatusOK, &atomic.Value{})
	h := newTestApp(t, config{flagsURL: flagd.URL, llmURL: llm.URL}).siteHandler()
	if out := flagsFor(t, h, "/api/flags"); out["clusterLlm"] != false {
		t.Fatalf("visitor: %v", out)
	}
	out := flagsFor(t, h, "/api/flags?preview=1")
	if out["clusterLlm"] != true || out["clusterModel"] != "qwen3-4b" {
		t.Fatalf("preview: %v", out)
	}
	if _, ok := out["browserLlm"]; ok {
		t.Errorf("the in-browser model is no longer flagged: %v", out)
	}

	llm.Close() // deployed but down: the flag is on, the model doesn't answer
	h = newTestApp(t, config{flagsURL: flagd.URL, llmURL: llm.URL}).siteHandler()
	if out := flagsFor(t, h, "/api/flags?preview=1"); out["clusterLlm"] != false || out["clusterModel"] != nil {
		t.Fatalf("model down: %v", out)
	}

	flagd.Close() // flags unreachable: nothing unfinished shows
	h = newTestApp(t, config{flagsURL: flagd.URL}).siteHandler()
	if out := flagsFor(t, h, "/api/flags?preview=1"); out["clusterLlm"] != false {
		t.Fatalf("flagd down: %v", out)
	}
}

func TestChatStreamsAnAnswerFromTheWriteUps(t *testing.T) {
	got := &atomic.Value{}
	h := newTestApp(t, config{flagsURL: newFakeFlagd(t).URL, llmURL: newFakeLLM(t, http.StatusOK, got).URL}).siteHandler()
	rec := postChat(h, `{"question":"  How are backups done?  ","preview":true}`, "203.0.113.9")
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "text/event-stream" {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	body := rec.Body.String()
	for _, want := range []string{`data: {"t":"Longhorn backs up "}`, `data: {"t":"every volume."}`, "event: done\ndata: {\"ms\":"} {
		if !strings.Contains(body, want) {
			t.Errorf("stream lacks %q:\n%s", want, body)
		}
	}
	var sent struct {
		Model    string `json:"model"`
		Stream   bool   `json:"stream"`
		Messages []struct{ Role, Content string }
	}
	_ = json.Unmarshal([]byte(got.Load().(string)), &sent)
	if sent.Model != "qwen3-4b" || !sent.Stream || len(sent.Messages) != 2 {
		t.Fatalf("upstream request: %+v", sent)
	}
	if !strings.Contains(sent.Messages[0].Content, "- Backups: Longhorn backs up every volume.") {
		t.Errorf("the system prompt must carry the write-ups: %q", sent.Messages[0].Content)
	}
	if !strings.HasSuffix(sent.Messages[1].Content, "Question: How are backups done?") {
		t.Errorf("user message: %q", sent.Messages[1].Content)
	}
}

func TestChatOnlyAnswersWhileLiveAndWithinLimits(t *testing.T) {
	flagd := newFakeFlagd(t)
	h := newTestApp(t, config{flagsURL: flagd.URL, llmURL: newFakeLLM(t, http.StatusOK, &atomic.Value{}).URL}).siteHandler()
	if rec := postChat(h, `{"question":"Hi"}`, "203.0.113.1"); rec.Code != 404 {
		t.Errorf("flag off for this visitor: %d", rec.Code)
	}
	for _, q := range []string{`{"question":"   ","preview":true}`, `{"question":"` + strings.Repeat("a", 301) + `","preview":true}`, `not json`} {
		if rec := postChat(h, q, "203.0.113.1"); rec.Code != 400 {
			t.Errorf("%.40s: %d", q, rec.Code)
		}
	}
	for i := range 10 {
		if rec := postChat(h, `{"question":"Hi","preview":true}`, "203.0.113.2"); rec.Code != 200 {
			t.Fatalf("question %d: %d", i+1, rec.Code)
		}
	}
	if rec := postChat(h, `{"question":"Hi","preview":true}`, "203.0.113.2"); rec.Code != 429 {
		t.Errorf("eleventh question in ten minutes: %d", rec.Code)
	}

	failing := newTestApp(t, config{flagsURL: flagd.URL, llmURL: newFakeLLM(t, http.StatusInternalServerError, &atomic.Value{}).URL})
	rec := postChat(failing.siteHandler(), `{"question":"Hi","preview":true}`, "203.0.113.3")
	var msg map[string]string
	_ = json.Unmarshal(rec.Body.Bytes(), &msg)
	if rec.Code != 502 || msg["message"] == "" {
		t.Errorf("model failing: %d %s", rec.Code, rec.Body)
	}
}

// githubAnswer is a GraphQL answer with one private repository that still carries README text and a link (which
// must never leave the server), a public one without a language, a newer organisation repository, and a private
// pin that must be dropped.
const githubAnswer = `{"data":{
  "user":{
    "contributionsCollection":{"contributionCalendar":{"totalContributions":25088},"totalCommitContributions":17572,
      "totalPullRequestContributions":3008,"totalIssueContributions":4448},
    "repositories":{"nodes":[
      {"owner":{"login":"Thedougler"},"name":"homelab-ops","description":"Homelab.","primaryLanguage":{"name":"Python"},
       "pushedAt":"2026-12-20T10:00:00Z","isPrivate":true,"url":"https://github.com/Thedougler/homelab-ops",
       "readme":{"text":"# Homelab\n\nSecret machine names live here.\n"}},
      {"owner":{"login":"Thedougler"},"name":"notes","description":null,"primaryLanguage":null,
       "pushedAt":"2026-12-01T10:00:00Z","isPrivate":false,"url":"https://github.com/Thedougler/notes","readme":null}
    ]},
    "pinnedItems":{"nodes":[
      {"owner":{"login":"Thedougler"},"name":"vscode-server","description":"Editor.","primaryLanguage":{"name":"TypeScript"},
       "pushedAt":"2026-11-01T10:00:00Z","isPrivate":false,"url":"https://github.com/Thedougler/vscode-server",
       "readme":{"text":"# vscode-server\n\n[![CI](https://x/badge.svg)](https://x)\n\nRuns **VS Code** in a\n[browser](https://example.com).\n\nMore.\n"}},
      {"owner":{"login":"Thedougler"},"name":"homelab-ops","description":"Homelab.","primaryLanguage":{"name":"Python"},
       "pushedAt":"2026-12-20T10:00:00Z","isPrivate":true,"url":"https://github.com/Thedougler/homelab-ops",
       "readme":{"text":"Secret."}}
    ]},
    "pullRequests":{"nodes":[
      {"title":"Own work","url":"https://github.com/Thedougler/notes/pull/1","state":"MERGED","createdAt":"2026-12-21T00:00:00Z","mergedAt":"2026-12-21T01:00:00Z",
       "repository":{"nameWithOwner":"Thedougler/notes","isPrivate":false,"owner":{"login":"Thedougler"},"stargazerCount":0}},
      {"title":"Hob work","url":"https://github.com/hobvtt/hob/pull/2","state":"OPEN","createdAt":"2026-12-20T23:00:00Z","mergedAt":null,
       "repository":{"nameWithOwner":"hobvtt/hob","isPrivate":false,"owner":{"login":"hobvtt"},"stargazerCount":3}},
      {"title":"Private client fix","url":"https://github.com/acme/secret/pull/3","state":"MERGED","createdAt":"2026-12-20T22:00:00Z","mergedAt":"2026-12-20T22:30:00Z",
       "repository":{"nameWithOwner":"acme/secret","isPrivate":true,"owner":{"login":"acme"},"stargazerCount":0}},
      {"title":"Fence nodes before remediation","url":"https://github.com/medik8s/self-node-remediation/pull/408","state":"OPEN","createdAt":"2026-12-19T10:00:00+02:00","mergedAt":null,
       "repository":{"nameWithOwner":"medik8s/self-node-remediation","isPrivate":false,"owner":{"login":"medik8s"},"stargazerCount":123}},
      {"title":"Fix 2","url":"https://github.com/up/b/pull/2","state":"MERGED","createdAt":"2026-12-18T00:00:00Z","mergedAt":"2026-12-18T05:00:00Z",
       "repository":{"nameWithOwner":"up/b","isPrivate":false,"owner":{"login":"up"},"stargazerCount":5}},
      {"title":"Fix 3","url":"https://github.com/up/c/pull/3","state":"MERGED","createdAt":"2026-12-17T00:00:00Z","mergedAt":"2026-12-17T05:00:00Z",
       "repository":{"nameWithOwner":"up/c","isPrivate":false,"owner":{"login":"up"},"stargazerCount":5}},
      {"title":"Fix 4","url":"https://github.com/up/d/pull/4","state":"OPEN","createdAt":"2026-12-16T00:00:00Z","mergedAt":null,
       "repository":{"nameWithOwner":"up/d","isPrivate":false,"owner":{"login":"up"},"stargazerCount":5}},
      {"title":"Fix 5","url":"https://github.com/up/e/pull/5","state":"OPEN","createdAt":"2026-12-15T00:00:00Z","mergedAt":null,
       "repository":{"nameWithOwner":"up/e","isPrivate":false,"owner":{"login":"up"},"stargazerCount":5}},
      {"title":"Fix 6","url":"https://github.com/up/f/pull/6","state":"OPEN","createdAt":"2026-12-14T00:00:00Z","mergedAt":null,
       "repository":{"nameWithOwner":"up/f","isPrivate":false,"owner":{"login":"up"},"stargazerCount":5}},
      {"title":"Fix 7, one too many","url":"https://github.com/up/g/pull/7","state":"OPEN","createdAt":"2026-12-13T00:00:00Z","mergedAt":null,
       "repository":{"nameWithOwner":"up/g","isPrivate":false,"owner":{"login":"up"},"stargazerCount":5}}
    ]}
  },
  "organization":{"repositories":{"nodes":[
    {"owner":{"login":"hobvtt"},"name":"hob","description":"A tabletop.","primaryLanguage":{"name":"TypeScript"},
     "pushedAt":"2026-12-21T09:00:00Z","isPrivate":false,"url":"https://github.com/hobvtt/hob",
     "readme":{"text":"Hob is a virtual tabletop."}}
  ]}}
}}`

// featuredPullRequests are the pull requests the fake GitHub answers for, keyed by "owner/name#number", in the shape
// GitHub's pullRequest lookup returns them.
var featuredPullRequests = map[string]string{
	"medik8s/self-node-remediation#408": `{"title":"Don't re-fence a node that already rebooted for its SNR","url":"https://github.com/medik8s/self-node-remediation/pull/408","state":"OPEN","createdAt":"2026-12-19T10:00:00+02:00","mergedAt":null,"repository":{"nameWithOwner":"medik8s/self-node-remediation","isPrivate":false,"owner":{"login":"medik8s"},"stargazerCount":123}}`,
	"FairwindsOps/controller-utils#134": `{"title":"Keep the featured fix","url":"https://github.com/FairwindsOps/controller-utils/pull/134","state":"MERGED","createdAt":"2026-11-02T09:00:00Z","mergedAt":"2026-11-03T09:00:00Z","repository":{"nameWithOwner":"FairwindsOps/controller-utils","isPrivate":false,"owner":{"login":"FairwindsOps"},"stargazerCount":40}}`,
}

// featuredLookup matches one aliased repository.pullRequest lookup in a GraphQL query.
var featuredLookup = regexp.MustCompile(`(\w+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{\s*pullRequest\(number: (\d+)\) \{`)

// answerGitHub returns base with data.<alias> added for every featured lookup the query makes, and nothing else: as
// GitHub does, it answers only what is asked.
func answerGitHub(t *testing.T, query string, base string) string {
	t.Helper()
	var doc struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal([]byte(base), &doc); err != nil {
		t.Fatal(err)
	}
	for _, m := range featuredLookup.FindAllStringSubmatch(query, -1) {
		key := m[2] + "/" + m[3] + "#" + m[4]
		if pr, ok := featuredPullRequests[key]; ok {
			var v any
			if err := json.Unmarshal([]byte(`{"pullRequest":`+pr+`}`), &v); err != nil {
				t.Fatal(err)
			}
			doc.Data[m[1]] = v
		}
	}
	out, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

// newFakeGitHubAnswering answers GraphQL with answer and its featured lookups, or 500 while failing is set, counting
// the calls.
func newFakeGitHubAnswering(t *testing.T, answer string, calls *atomic.Int32, failing *atomic.Bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodPost || r.Header.Get("Authorization") != "bearer gh-token" {
			t.Errorf("unexpected %s with %q", r.Method, r.Header.Get("Authorization"))
		}
		if failing.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		var req struct {
			Query string `json:"query"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("GraphQL body: %v", err)
		}
		_, _ = io.WriteString(w, answerGitHub(t, req.Query, answer))
	}))
	t.Cleanup(srv.Close)
	return srv
}

// newFakeGitHub answers GraphQL with githubAnswer, or 500 while failing is set, counting the calls.
func newFakeGitHub(t *testing.T, calls *atomic.Int32, failing *atomic.Bool) *httptest.Server {
	t.Helper()
	return newFakeGitHubAnswering(t, githubAnswer, calls, failing)
}

// newGitHubApp is a test app reading the fake GitHub, on a clock the test moves.
func newGitHubApp(t *testing.T, cfg config, github string, clock *atomic.Int64) *app {
	t.Helper()
	cfg.githubToken = "gh-token"
	a := newTestApp(t, cfg)
	a.github.url = github
	a.github.now = func() time.Time { return time.Unix(clock.Load(), 0) }
	return a
}

func TestGitHubFacts(t *testing.T) {
	var calls atomic.Int32
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	h := newGitHubApp(t, config{}, newFakeGitHub(t, &calls, &atomic.Bool{}).URL, &clock).siteHandler()
	rec := get(t, h, "/api/github", nil)
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	var body struct {
		At            string
		Contributions map[string]int
		Repositories  []map[string]any
		Pinned        []map[string]any
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.At != "2027-01-15T08:00:00Z" {
		t.Errorf("at %q", body.At)
	}
	if c := body.Contributions; c["total"] != 25088 || c["commits"] != 17572 || c["pullRequests"] != 3008 || c["issues"] != 4448 {
		t.Errorf("contributions %v", c)
	}
	var names []string
	for _, r := range body.Repositories {
		names = append(names, r["owner"].(string)+"/"+r["name"].(string))
	}
	if strings.Join(names, " ") != "hobvtt/hob Thedougler/homelab-ops Thedougler/notes" {
		t.Errorf("repositories must merge both owners, newest push first: %v", names)
	}
	private := body.Repositories[1]
	if len(private) != 6 || private["private"] != true || private["language"] != "Python" || private["pushedAt"] != "2026-12-20T10:00:00Z" {
		t.Errorf("a private repository carries only owner, name, description, language, pushedAt and private: %v", private)
	}
	if strings.Contains(rec.Body.String(), "Secret") {
		t.Error("a private repository's README must never leave the server")
	}
	notes := body.Repositories[2]
	if notes["language"] != nil || notes["description"] != "" || notes["url"] != "https://github.com/Thedougler/notes" {
		t.Errorf("public repository without a language or README: %v", notes)
	}
	if _, ok := notes["summary"]; ok {
		t.Errorf("no README, no summary: %v", notes)
	}
	if body.Repositories[0]["summary"] != "Hob is a virtual tabletop." {
		t.Errorf("summary %v", body.Repositories[0]["summary"])
	}
	if len(body.Pinned) != 1 || body.Pinned[0]["name"] != "vscode-server" || body.Pinned[0]["summary"] != "Runs VS Code in a browser." ||
		body.Pinned[0]["url"] != "https://github.com/Thedougler/vscode-server" {
		t.Errorf("pinned must list public pins only, with their summary: %v", body.Pinned)
	}

	get(t, h, "/api/github", nil)
	clock.Add(59 * 60)
	get(t, h, "/api/github", nil)
	if calls.Load() != 1 {
		t.Errorf("GitHub asked %d times within the hour", calls.Load())
	}
	clock.Add(2 * 60)
	get(t, h, "/api/github", nil)
	if calls.Load() != 2 {
		t.Errorf("GitHub asked %d times after an hour, want 2", calls.Load())
	}
}

func TestGitHubUpstreamPullRequests(t *testing.T) {
	var clock atomic.Int64
	h := newGitHubApp(t, config{}, newFakeGitHub(t, &atomic.Int32{}, &atomic.Bool{}).URL, &clock).siteHandler()
	rec := get(t, h, "/api/github", nil)
	var body struct{ Upstream []map[string]any }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	for _, leaked := range []string{"Own work", "Hob work", "Private client fix", "acme/secret", "one too many"} {
		if strings.Contains(rec.Body.String(), leaked) {
			t.Errorf("%q must be dropped: own repositories, private ones and past the sixth are not upstream work", leaked)
		}
	}
	// Featured pull requests may sit anywhere in upstream; this test pins only the recent six and their order.
	recent := body.Upstream[:0]
	for _, p := range body.Upstream {
		if p["url"] != "https://github.com/FairwindsOps/controller-utils/pull/134" {
			recent = append(recent, p)
		}
	}
	body.Upstream = recent
	var repos []string
	for _, p := range body.Upstream {
		repos = append(repos, p["repo"].(string))
	}
	if strings.Join(repos, " ") != "medik8s/self-node-remediation up/b up/c up/d up/e up/f" {
		t.Fatalf("upstream must be the newest six to other people's public projects: %v", repos)
	}
	first := body.Upstream[0]
	want := map[string]any{"repo": "medik8s/self-node-remediation", "title": "Fence nodes before remediation",
		"url": "https://github.com/medik8s/self-node-remediation/pull/408", "state": "OPEN",
		"createdAt": "2026-12-19T08:00:00Z", "mergedAt": nil, "stars": 123.0}
	if len(first) != len(want) {
		t.Errorf("fields %v, want %v", first, want)
	}
	for k, v := range want {
		if first[k] != v {
			t.Errorf("%s: %v, want %v", k, first[k], v)
		}
	}
	if body.Upstream[1]["state"] != "MERGED" || body.Upstream[1]["mergedAt"] != "2026-12-18T05:00:00Z" {
		t.Errorf("merged pull request: %v", body.Upstream[1])
	}
}

// upstreamCount returns how many upstream entries carry url, and the state of the last one.
func upstreamCount(upstream []map[string]any, url string) (int, any) {
	n, state := 0, any(nil)
	for _, p := range upstream {
		if p["url"] == url {
			n++
			state = p["state"]
		}
	}
	return n, state
}

// TestGitHubFeaturedPullRequestsOutsideRecent: the recent window can hide the featured work, so the featured pull
// requests come from GitHub by number, with their state, and the recent six stay listed.
func TestGitHubFeaturedPullRequestsOutsideRecent(t *testing.T) {
	var doc map[string]any
	if err := json.Unmarshal([]byte(githubAnswer), &doc); err != nil {
		t.Fatal(err)
	}
	var recent []string
	var nodes []any
	for i := range 6 {
		url := "https://github.com/up/r" + string(rune('a'+i)) + "/pull/" + string(rune('1'+i))
		recent = append(recent, url)
		nodes = append(nodes, map[string]any{"title": "Recent " + string(rune('a'+i)), "url": url, "state": "OPEN",
			"createdAt": "2026-12-25T00:00:00Z", "mergedAt": nil,
			"repository": map[string]any{"nameWithOwner": "up/r" + string(rune('a'+i)), "isPrivate": false,
				"owner": map[string]any{"login": "up"}, "stargazerCount": 1}})
	}
	doc["data"].(map[string]any)["user"].(map[string]any)["pullRequests"] = map[string]any{"nodes": nodes}
	answer, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	var clock atomic.Int64
	h := newGitHubApp(t, config{}, newFakeGitHubAnswering(t, string(answer), &atomic.Int32{}, &atomic.Bool{}).URL, &clock).siteHandler()
	rec := get(t, h, "/api/github", nil)
	var body struct{ Upstream []map[string]any }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if n, state := upstreamCount(body.Upstream, "https://github.com/medik8s/self-node-remediation/pull/408"); n != 1 || state != "OPEN" {
		t.Errorf("featured #408 outside the recent window: listed %d times, state %v; want once, OPEN", n, state)
	}
	if n, state := upstreamCount(body.Upstream, "https://github.com/FairwindsOps/controller-utils/pull/134"); n != 1 || state != "MERGED" {
		t.Errorf("featured #134 outside the recent window: listed %d times, state %v; want once, MERGED", n, state)
	}
	for _, url := range recent {
		if n, _ := upstreamCount(body.Upstream, url); n != 1 {
			t.Errorf("recent %s listed %d times, want once", url, n)
		}
	}
}

// TestGitHubFeaturedPullRequestListedOnce: a featured pull request appears once, whether or not it is also among the
// recent ones: #408 is both, #134 only featured.
func TestGitHubFeaturedPullRequestListedOnce(t *testing.T) {
	var clock atomic.Int64
	h := newGitHubApp(t, config{}, newFakeGitHub(t, &atomic.Int32{}, &atomic.Bool{}).URL, &clock).siteHandler()
	rec := get(t, h, "/api/github", nil)
	var body struct{ Upstream []map[string]any }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if n, _ := upstreamCount(body.Upstream, "https://github.com/medik8s/self-node-remediation/pull/408"); n != 1 {
		t.Errorf("#408 is recent and featured, listed %d times, want once", n)
	}
	if n, state := upstreamCount(body.Upstream, "https://github.com/FairwindsOps/controller-utils/pull/134"); n != 1 || state != "MERGED" {
		t.Errorf("featured #134 listed %d times, state %v; want once, MERGED", n, state)
	}
}

// TestGitHubFeaturedPullRequestPartialAnswer: a featured pull request GitHub can't find, or one in a repository that
// went private, is left out while the rest is served; a closed one keeps its state.
func TestGitHubFeaturedPullRequestPartialAnswer(t *testing.T) {
	const closed = `{"pullRequest":{"title":"Closed","url":"https://github.com/up/a/pull/1","state":"CLOSED","createdAt":"2026-11-02T09:00:00Z","mergedAt":null,"repository":{"nameWithOwner":"up/a","isPrivate":false,"owner":{"login":"up"},"stargazerCount":1}}}`
	private := strings.NewReplacer("Closed", "Secret", `"isPrivate":false`, `"isPrivate":true`).Replace(closed)
	for _, c := range []struct{ name, reboot, owners, want string }{
		{"not found", `null`, closed, "CLOSED"},
		{"no pull request", `{"pullRequest":null}`, closed, "CLOSED"},
		{"private", private, `null`, ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"data":{"user":{"contributionsCollection":{"contributionCalendar":{"totalContributions":7}}},"featuredReboot":`+c.reboot+`,"featuredOwners":`+c.owners+`},"errors":[{"message":"Could not resolve"}]}`)
			}))
			t.Cleanup(srv.Close)
			var clock atomic.Int64
			rec := get(t, newGitHubApp(t, config{}, srv.URL, &clock).siteHandler(), "/api/github", nil)
			var body struct {
				Contributions struct{ Total int }
				Upstream      []map[string]any
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 200 || body.Contributions.Total != 7 {
				t.Fatalf("%d %s", rec.Code, rec.Body)
			}
			if c.want == "" {
				if len(body.Upstream) != 0 {
					t.Errorf("a private pull request leaked: %v", body.Upstream)
				}
				return
			}
			if len(body.Upstream) != 1 || body.Upstream[0]["state"] != c.want {
				t.Errorf("upstream %v, want one %s", body.Upstream, c.want)
			}
		})
	}
}

func TestGitHubFailureKeepsTheLastAnswer(t *testing.T) {
	var calls atomic.Int32
	var failing atomic.Bool
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	h := newGitHubApp(t, config{}, newFakeGitHub(t, &calls, &failing).URL, &clock).siteHandler()
	if rec := get(t, h, "/api/github", nil); rec.Code != 200 {
		t.Fatalf("first: %d", rec.Code)
	}
	failing.Store(true)
	clock.Add(2 * 3600)
	if rec := get(t, h, "/api/github", nil); rec.Code != 200 || !strings.Contains(rec.Body.String(), "homelab-ops") || calls.Load() != 2 {
		t.Fatalf("a failed refresh must keep the last answer: %d, %d calls", rec.Code, calls.Load())
	}
}

func TestGitHubUnavailable(t *testing.T) {
	want := `{"message":"GitHub figures are unavailable right now."}` + "\n"
	if rec := get(t, newTestApp(t, config{}).siteHandler(), "/api/github", nil); rec.Code != 503 || rec.Body.String() != want {
		t.Errorf("without a token: %d %s", rec.Code, rec.Body)
	}
	var failing atomic.Bool
	failing.Store(true)
	var clock atomic.Int64
	h := newGitHubApp(t, config{}, newFakeGitHub(t, &atomic.Int32{}, &failing).URL, &clock).siteHandler()
	if rec := get(t, h, "/api/github", nil); rec.Code != 503 || rec.Body.String() != want {
		t.Errorf("GitHub failing with nothing cached: %d %s", rec.Code, rec.Body)
	}
}

// newFakeGitHubRecording answers GraphQL like newFakeGitHub, counting the calls and keeping the Authorization header of
// the last one in last.
func newFakeGitHubRecording(t *testing.T, calls *atomic.Int32, last *atomic.Value) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		last.Store(r.Header.Get("Authorization"))
		var req struct {
			Query string `json:"query"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("GraphQL body: %v", err)
		}
		_, _ = io.WriteString(w, answerGitHub(t, req.Query, githubAnswer))
	}))
	t.Cleanup(srv.Close)
	return srv
}

// newGitHubTokenFileApp is a test app whose GitHub token is read from path, reading GitHub at github, on a clock the
// test moves.
func newGitHubTokenFileApp(t *testing.T, path, github string, clock *atomic.Int64) *app {
	t.Helper()
	a := newTestApp(t, config{githubTokenFile: path})
	a.github.url = github
	a.github.now = func() time.Time { return time.Unix(clock.Load(), 0) }
	return a
}

func lastAuthorization(last *atomic.Value) string {
	got, _ := last.Load().(string)
	return got
}

// The token file is a Kubernetes Secret: the mount adds a trailing newline, which is not part of the token.
func TestGitHubTokenFileTrailingNewline(t *testing.T) {
	path := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(path, []byte("gh-token-1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	var last atomic.Value
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	h := newGitHubTokenFileApp(t, path, newFakeGitHubRecording(t, &calls, &last).URL, &clock).siteHandler()
	if rec := get(t, h, "/api/github", nil); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if got := lastAuthorization(&last); got != "bearer gh-token-1" {
		t.Errorf("GitHub got Authorization %q, want %q", got, "bearer gh-token-1")
	}
}

// The cluster renews the token file in place. Once the hour's cache has expired, the next refresh uses the new token.
func TestGitHubTokenFileRenewedInPlace(t *testing.T) {
	path := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(path, []byte("gh-token-1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	var last atomic.Value
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	h := newGitHubTokenFileApp(t, path, newFakeGitHubRecording(t, &calls, &last).URL, &clock).siteHandler()
	if rec := get(t, h, "/api/github", nil); rec.Code != 200 {
		t.Fatalf("first answer: %d %s", rec.Code, rec.Body)
	}
	if err := os.WriteFile(path, []byte("gh-token-2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	clock.Add(61 * 60)
	if rec := get(t, h, "/api/github", nil); rec.Code != 200 {
		t.Fatalf("after renewal: %d %s", rec.Code, rec.Body)
	}
	if got := lastAuthorization(&last); got != "bearer gh-token-2" {
		t.Errorf("GitHub got Authorization %q after the token file was renewed, want %q", got, "bearer gh-token-2")
	}
}

// A token file that does not exist yet is the same as no token: 503, and GitHub is not asked. Once it appears, the
// next request answers at once.
func TestGitHubTokenFileAppearsLater(t *testing.T) {
	path := filepath.Join(t.TempDir(), "token")
	var calls atomic.Int32
	var last atomic.Value
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	h := newGitHubTokenFileApp(t, path, newFakeGitHubRecording(t, &calls, &last).URL, &clock).siteHandler()
	if rec := get(t, h, "/api/github", nil); rec.Code != 503 {
		t.Fatalf("without the token file: %d %s", rec.Code, rec.Body)
	}
	if calls.Load() != 0 {
		t.Errorf("GitHub asked %d times before the token file existed", calls.Load())
	}
	if err := os.WriteFile(path, []byte("gh-token-1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if rec := get(t, h, "/api/github", nil); rec.Code != 200 {
		t.Errorf("once the token file exists, without moving the clock: %d %s", rec.Code, rec.Body)
	}
}

func TestReadmeSummary(t *testing.T) {
	long := strings.Repeat("word ", 200)
	cases := []struct{ name, md, want string }{
		{"skips headings, badges, images, HTML and blanks",
			"# Title\n\n[![CI](https://ci/badge.svg)](https://ci)\n![logo](logo.png)\n<p align=\"center\">\n<img src=x>\n</p>\n\nFirst line\nsecond line.\n\nSecond paragraph.",
			"First line second line."},
		{"links and emphasis become text",
			"A [tool](https://x.dev) for **bold** and *quiet* and __strong__ and _soft_ work with `code`, keeping snake_case_names.",
			"A tool for bold and quiet and strong and soft work with code, keeping snake_case_names."},
		{"setext heading and code are not prose", "Title\n=====\n\n```sh\nmake\n```\n\nThe prose.", "The prose."},
		{"lists and quotes are not prose", "- one\n- two\n\n> quoted\n\nPlain words.", "Plain words."},
		{"nothing qualifies", "# Only a heading\n\n![x](y)\n", ""},
	}
	for _, c := range cases {
		if got := readmeSummary(c.md); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
	got := readmeSummary(long)
	if n := utf8.RuneCountInString(got); n > maxSummary || n < maxSummary-10 {
		t.Errorf("summary of %d characters, want at most %d", n, maxSummary)
	}
	if !strings.HasSuffix(got, "word…") {
		t.Errorf("the cap must fall on a word boundary: %q", got[len(got)-20:])
	}
}

// newFakeContext7 answers the Search API with text (status 200), or with status alone, counting the calls.
func newFakeContext7(t *testing.T, status int, text string, calls *atomic.Int32) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodGet || r.URL.Path != "/v3/search" || r.URL.Query().Get("query") == "" ||
			r.Header.Get("Authorization") != "Bearer c7-key" {
			t.Errorf("unexpected %s %s with %q", r.Method, r.URL, r.Header.Get("Authorization"))
		}
		w.WriteHeader(status)
		_, _ = io.WriteString(w, text)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// newDocsApp is a test app with a cluster model, GitHub and Context7, on a clock the test moves.
func newDocsApp(t *testing.T, context7 string, clock *atomic.Int64, got *atomic.Value) *app {
	t.Helper()
	var ghCalls atomic.Int32
	cfg := config{flagsURL: newFakeFlagd(t).URL, llmURL: newFakeLLM(t, http.StatusOK, got).URL, context7Key: "c7-key"}
	a := newGitHubApp(t, cfg, newFakeGitHub(t, &ghCalls, &atomic.Bool{}).URL, clock)
	a.docs.base = context7
	a.docs.now = func() time.Time { return time.Unix(clock.Load(), 0) }
	return a
}

type sentChat struct {
	Messages []struct{ Role, Content string }
}

func lastChat(t *testing.T, got *atomic.Value) sentChat {
	t.Helper()
	var sent sentChat
	if err := json.Unmarshal([]byte(got.Load().(string)), &sent); err != nil || len(sent.Messages) != 2 {
		t.Fatalf("upstream request: %v %+v", err, sent)
	}
	return sent
}

func TestChatAddsRepositoriesAndDocumentation(t *testing.T) {
	var calls atomic.Int32
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	got := &atomic.Value{}
	c7 := newFakeContext7(t, http.StatusOK, "Longhorn: recurring backups are set per volume.", &calls)
	h := newDocsApp(t, c7.URL, &clock, got).siteHandler()
	if rec := postChat(h, `{"question":"How are backups done?","preview":true}`, "203.0.113.20"); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	sent := lastChat(t, got)
	system := sent.Messages[0].Content
	notes := strings.Index(system, "- Backups: Longhorn backs up every volume.")
	repos := strings.Index(system, "\nRepositories:\n- hobvtt/hob (TypeScript): A tabletop. Hob is a virtual tabletop.\n")
	if notes < 0 || repos < notes {
		t.Errorf("the system prompt must hold the notes, then the repositories: %q", system)
	}
	if !strings.Contains(system, "- Thedougler/homelab-ops (Python): Homelab.\n") || !strings.Contains(system, "- Thedougler/notes: \n") {
		t.Errorf("private and language-less repositories: %q", system)
	}
	if strings.Contains(system, "Secret") || strings.Contains(system, "Private client fix") {
		t.Error("private work reached the prompt")
	}
	if !strings.Contains(system, "\n- upstream: medik8s/self-node-remediation pull request \"Fence nodes before remediation\" (OPEN)\n") {
		t.Errorf("the prompt must list upstream pull requests: %q", system)
	}
	user := sent.Messages[1].Content
	if !strings.Contains(user, "Documentation:\nLonghorn: recurring backups are set per volume.\n") ||
		!strings.HasSuffix(user, "Question: How are backups done?") {
		t.Errorf("user message: %q", user)
	}
	postChat(h, `{"question":"  how are BACKUPS done ","preview":true}`, "203.0.113.20")
	if calls.Load() != 1 || !strings.Contains(lastChat(t, got).Messages[1].Content, "Documentation:") {
		t.Errorf("the same question must reuse the cached documentation: %d calls", calls.Load())
	}
}

func TestChatAnswersWithoutDocumentation(t *testing.T) {
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	var calls atomic.Int32
	got := &atomic.Value{}
	failing := newDocsApp(t, newFakeContext7(t, http.StatusServiceUnavailable, `{"error":"search_failed"}`, &calls).URL, &clock, got)
	rec := postChat(failing.siteHandler(), `{"question":"How are backups done?","preview":true}`, "203.0.113.21")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "every volume.") || strings.Contains(lastChat(t, got).Messages[1].Content, "Documentation:") {
		t.Errorf("Context7 failing: %d %s", rec.Code, rec.Body)
	}

	var spentCalls atomic.Int32
	spent := newDocsApp(t, newFakeContext7(t, http.StatusOK, "Docs.", &spentCalls).URL, &clock, got)
	spent.docs.day, spent.docs.spent = time.Unix(clock.Load(), 0).UTC().Format(time.DateOnly), docsPerDay
	rec = postChat(spent.siteHandler(), `{"question":"How are backups done?","preview":true}`, "203.0.113.22")
	if rec.Code != 200 || spentCalls.Load() != 0 || strings.Contains(lastChat(t, got).Messages[1].Content, "Documentation:") {
		t.Errorf("quota spent: %d, %d calls", rec.Code, spentCalls.Load())
	}
}

func TestDocsCacheLastsAWeekWithinADailyBudget(t *testing.T) {
	var calls atomic.Int32
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	d := newDocSearch("c7-key")
	d.base = newFakeContext7(t, http.StatusOK, "Docs.", &calls).URL
	d.now = func() time.Time { return time.Unix(clock.Load(), 0) }
	ctx := t.Context()
	day := int64(24 * 3600)

	if text, err := d.lookup(ctx, "How do backups work?"); text != "Docs." || err != nil {
		t.Fatalf("%q %v", text, err)
	}
	clock.Add(6 * day)
	d.lookup(ctx, "how do  backups work")
	if calls.Load() != 1 {
		t.Errorf("a six-day-old answer must be reused: %d calls", calls.Load())
	}
	clock.Add(2 * day)
	d.lookup(ctx, "How do backups work?")
	if calls.Load() != 2 {
		t.Errorf("an eight-day-old answer must be fetched again: %d calls", calls.Load())
	}

	for i := range docsPerDay {
		d.lookup(ctx, "question "+itoa(i))
	}
	if text, _ := d.lookup(ctx, "one too many"); text != "" || calls.Load() != docsPerDay+1 {
		t.Errorf("the day's quota must cap the misses: %q, %d calls", text, calls.Load())
	}
	clock.Add(day)
	if text, _ := d.lookup(ctx, "one too many"); text != "Docs." {
		t.Error("a new UTC day must restore the quota")
	}
}

func TestDocsCacheIsBounded(t *testing.T) {
	d := newDocSearch("c7-key")
	start := time.Unix(1_800_000_000, 0)
	for i := range docsCacheSize + 1 {
		d.storeLocked("q"+itoa(i), docEntry{at: start.Add(time.Duration(i) * time.Second), text: "x"})
	}
	if len(d.cache) != docsCacheSize {
		t.Errorf("%d entries, want %d", len(d.cache), docsCacheSize)
	}
	if _, ok := d.cache["q0"]; ok {
		t.Error("the oldest entry must go first")
	}
	if _, ok := d.cache["q"+itoa(docsCacheSize)]; !ok {
		t.Error("the newest entry must be kept")
	}
}

func TestDocsEndpoint(t *testing.T) {
	var calls atomic.Int32
	var clock atomic.Int64
	clock.Store(1_800_000_000)
	long := strings.Repeat("Longhorn backs up volumes.\n", 200)
	a := newDocsApp(t, newFakeContext7(t, http.StatusOK, long, &calls).URL, &clock, &atomic.Value{})
	h := a.siteHandler()
	docsFor := func(h http.Handler, q, ip string) (*httptest.ResponseRecorder, map[string]string) {
		rec := get(t, h, "/api/docs?"+url.Values{"q": {q}}.Encode(), map[string]string{"Cf-Connecting-Ip": ip})
		var out map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec, out
	}

	rec, out := docsFor(h, "How are backups done?", "203.0.113.30")
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" || out["source"] != "Context7" ||
		!strings.HasPrefix(out["docs"], "Longhorn backs up volumes.") || utf8.RuneCountInString(out["docs"]) > maxPageDocs {
		t.Fatalf("%d %v", rec.Code, out)
	}
	if _, again := docsFor(h, "how are backups done", "203.0.113.30"); again["docs"] != out["docs"] || calls.Load() != 1 {
		t.Errorf("a cached answer must not ask Context7 again: %d calls", calls.Load())
	}

	unset := newTestApp(t, config{}).siteHandler()
	if rec, out := docsFor(unset, "How are backups done?", "203.0.113.31"); rec.Code != 200 || out["docs"] != "" || out["source"] != "" {
		t.Errorf("without a key: %d %v", rec.Code, out)
	}

	for _, q := range []string{"   ", strings.Repeat("a", 301)} {
		if rec, out := docsFor(h, q, "203.0.113.32"); rec.Code != 400 || out["message"] != "Ask a question of up to 300 characters." {
			t.Errorf("%.20q: %d %v", q, rec.Code, out)
		}
	}
	for i := range 20 {
		if rec, _ := docsFor(h, "How are backups done?", "203.0.113.33"); rec.Code != 200 {
			t.Fatalf("question %d: %d", i+1, rec.Code)
		}
	}
	if rec, out := docsFor(h, "How are backups done?", "203.0.113.33"); rec.Code != 429 || out["message"] == "" {
		t.Errorf("twenty-first question in ten minutes: %d %v", rec.Code, out)
	}
}
