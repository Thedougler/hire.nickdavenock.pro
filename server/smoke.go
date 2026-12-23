package main

import (
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
)

// runSmoke is the image's own test, run by the Dockerfile's smoke stage inside the final image: it serves the
// embedded site on loopback and checks the things a broken build would get wrong.
func runSmoke(site fs.FS) error {
	if err := checkRoots(x509.SystemCertPool()); err != nil {
		return err
	}
	app, err := newApp(config{podName: "smoke"}, site, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		return err
	}
	srv := httptest.NewServer(app.siteHandler())
	defer srv.Close()
	admin := httptest.NewServer(app.adminHandler())
	defer admin.Close()

	checks := []struct {
		name, url, encoding string
		status              int
		contains            string
		header              string
	}{
		{"home page", srv.URL + "/", "", 200, "Nick Davenock", "Content-Security-Policy"},
		{"home page, brotli", srv.URL + "/", "br", 200, "", "Content-Encoding"},
		{"404 page", srv.URL + "/no-such-page", "", 404, "doesn't exist", ""},
		{"trace", srv.URL + "/api/trace", "", 200, `"pod":"smoke"`, ""},
		{"health", admin.URL + "/healthz", "", 200, "ok", ""},
		{"metrics", admin.URL + "/metrics", "", 200, "portfolio_http_requests_total", ""},
	}
	for _, c := range checks {
		req, _ := http.NewRequest(http.MethodGet, c.url, nil)
		if c.encoding != "" {
			req.Header.Set("Accept-Encoding", c.encoding)
		}
		res, err := http.DefaultTransport.RoundTrip(req)
		if err != nil {
			return fmt.Errorf("%s: %w", c.name, err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != c.status {
			return fmt.Errorf("%s: status %d, want %d", c.name, res.StatusCode, c.status)
		}
		if c.contains != "" && !strings.Contains(string(body), c.contains) {
			return fmt.Errorf("%s: body lacks %q", c.name, c.contains)
		}
		if c.header != "" && res.Header.Get(c.header) == "" {
			return fmt.Errorf("%s: missing header %s", c.name, c.header)
		}
	}
	return nil
}

// checkRoots fails when the image has no CA certificates to verify a server with. It takes x509.SystemCertPool's
// results, because Go reports a missing bundle as an empty pool and no error.
func checkRoots(roots *x509.CertPool, err error) error {
	if err != nil {
		return fmt.Errorf("CA bundle unreadable: %w", err)
	}
	if roots.Equal(x509.NewCertPool()) {
		return errors.New("CA bundle missing: the image has no root certificates, so HTTPS to GitHub and Context7 would fail")
	}
	return nil
}
