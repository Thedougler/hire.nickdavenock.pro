package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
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
		"_astro/model.wasm":    {Data: []byte{0, 97, 115, 109}},
		"favicon.svg":          {Data: []byte("<svg/>")},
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
		{"index identity", "/", "", "<title>Nick Davenock</title>", "", "public, max-age=0, must-revalidate", 200},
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

func TestContentTypes(t *testing.T) {
	h := newTestApp(t, config{}).siteHandler()
	for path, want := range map[string]string{"/_astro/model.wasm": "application/wasm", "/_astro/app.abc123.js": "text/javascript; charset=utf-8", "/favicon.svg": "image/svg+xml", "/": "text/html; charset=utf-8"} {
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
	r.RemoteAddr = "***REMOVED***:4567"
	if got := clientIP(r); got != "***REMOVED***" {
		t.Errorf("peer: %s", got)
	}
	r.Header.Set("X-Forwarded-For", "203.0.113.9, ***REMOVED***")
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
	tooFast := valid
	tooFast.Started = time.Now().UnixMilli()
	for _, in := range []contactInput{honeypot, tooFast} {
		if rec := postJSON(h, in, "198.51.100.2"); rec.Code != 200 {
			t.Errorf("spam should look accepted, got %d", rec.Code)
		}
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

func TestContactDeliveryFailureIsStillAccepted(t *testing.T) {
	am := newFakeAlertmanager(t, true)
	a := newTestApp(t, config{alertmanagerURL: am.URL})
	rec := postJSON(a.siteHandler(), contactInput{Name: "Ada", Email: "ada@example.com", Message: "Hello there, friend."}, "198.51.100.5")
	if rec.Code != 200 || testutil.ToFloat64(a.metrics.contact.WithLabelValues("delivery_failed")) != 1 {
		t.Fatalf("status %d", rec.Code)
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
	for path, want := range map[string]string{"/": "page", "/_astro/x.js": "asset", "/api/rum": "rum", "/wp-login.php": "other", "/api/x": "other"} {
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
