package main

import (
	"encoding/json"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

type app struct {
	cfg     config
	site    *staticSite
	log     *slog.Logger
	metrics *metrics
	reg     *prometheus.Registry
	live    *liveFigures
	contact *contactRelay
	rum     *rumCollector
	flags   *featureFlags
	llm     *clusterLLM
	github  *githubCache
	docs    *docSearch
}

func newApp(cfg config, site fs.FS, logger *slog.Logger) (*app, error) {
	s, err := loadSite(site)
	if err != nil {
		return nil, err
	}
	reg := prometheus.NewRegistry()
	reg.MustRegister(prometheus.NewGoCollector(), prometheus.NewProcessCollector(prometheus.ProcessCollectorOpts{}))
	m := newMetrics(reg)
	return &app{
		cfg:     cfg,
		site:    s,
		log:     logger,
		metrics: m,
		reg:     reg,
		live:    newLiveFigures(cfg.prometheusURL, 30*time.Second),
		contact: newContactRelay(cfg.alertmanagerURL, siteStyles(s), logger, m),
		rum:     newRUM(m),
		flags:   newFeatureFlags(cfg.flagsURL, 15*time.Second),
		llm:     newClusterLLM(cfg.llmURL, site),
		github:  newGitHub(cfg.githubToken, cfg.githubTokenFile, time.Hour),
		docs:    newDocSearch(cfg.context7Key),
	}, nil
}

// contentSecurityPolicy allows only this origin, plus the Hugging Face Hub for the in-browser model's files.
// 'wasm-unsafe-eval' lets WebAssembly compile; no inline script is allowed (the build emits none).
const contentSecurityPolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data:; font-src 'self'; connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co; " +
	"worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", contentSecurityPolicy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()")
		h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		// Cross-origin isolation lets the WebAssembly runtime use threads; "credentialless" keeps CORS fetches of the
		// model working without the Hub sending a CORP header.
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Embedder-Policy", "credentialless")
		next.ServeHTTP(w, r)
	})
}

func (a *app) siteHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/trace", a.handleTrace)
	mux.HandleFunc("GET /api/live", a.handleLive)
	mux.HandleFunc("POST /api/contact", a.handleContact)
	mux.HandleFunc("POST /api/rum", a.handleRUM)
	mux.HandleFunc("GET /api/flags", a.handleFlags)
	mux.HandleFunc("POST /api/chat", a.handleChat)
	mux.HandleFunc("GET /api/github", a.handleGitHub)
	mux.HandleFunc("GET /api/docs", a.handleDocs)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]string{"message": "Not found."})
	})
	mux.Handle("/", a.site)
	return a.metrics.instrument(securityHeaders(mux))
}

func (a *app) adminHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("ok\n")) })
	mux.Handle("GET /metrics", promhttp.HandlerFor(a.reg, promhttp.HandlerOpts{Registry: a.reg}))
	return mux
}

var rayEdge = regexp.MustCompile(`-([A-Z]{3})$`)

// edgeFromRay returns the Cloudflare data centre code at the end of a CF-Ray header ("8f1b2c3d4e5f6a7b-YVR").
func edgeFromRay(ray string) string {
	if m := rayEdge.FindStringSubmatch(strings.TrimSpace(ray)); m != nil {
		return m[1]
	}
	return ""
}

func (a *app) handleTrace(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	body := map[string]any{"pod": a.cfg.podName, "edge": nil, "nodes": nil}
	if e := edgeFromRay(r.Header.Get("Cf-Ray")); e != "" {
		body["edge"] = e
	}
	if n, ok := a.live.cachedValue("machines_expected"); ok {
		body["nodes"] = int(n)
	}
	body["serverMicros"] = float64(time.Since(start).Nanoseconds()) / 1000
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, body)
}

func (a *app) handleLive(w http.ResponseWriter, r *http.Request) {
	figures, err := a.live.get(r.Context())
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"message": "Live figures are unavailable right now."})
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=30")
	writeJSON(w, http.StatusOK, figures)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// clientIP is the visitor's address as Cloudflare or Traefik reports it, falling back to the TCP peer. It is used
// only for rate limiting and the daily visitor count, never stored or logged.
func clientIP(r *http.Request) string {
	if ip := strings.TrimSpace(r.Header.Get("Cf-Connecting-Ip")); net.ParseIP(ip) != nil {
		return ip
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		first, _, _ := strings.Cut(xff, ",")
		if ip := strings.TrimSpace(first); net.ParseIP(ip) != nil {
			return ip
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func itoa(n int) string { return strconv.Itoa(n) }
