package main

import (
	"net/http"
	"strconv"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

type metrics struct {
	requests     *prometheus.CounterVec
	duration     *prometheus.HistogramVec
	pageViews    *prometheus.CounterVec
	visitorsDay  prometheus.Gauge
	vitalSeconds *prometheus.HistogramVec
	vitalCLS     *prometheus.HistogramVec
	vitalRating  *prometheus.CounterVec
	contact      *prometheus.CounterVec
}

func newMetrics(reg prometheus.Registerer) *metrics {
	m := &metrics{
		requests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "portfolio_http_requests_total", Help: "HTTP requests served, by route group and status code.",
		}, []string{"route", "code"}),
		duration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "portfolio_http_request_duration_seconds", Help: "Server time per request, by route group.",
			Buckets: []float64{0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.1, 0.5, 2},
		}, []string{"route"}),
		pageViews: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "portfolio_page_views_total", Help: "Page views reported by visitors' browsers.",
		}, []string{"path", "referrer", "country", "device"}),
		visitorsDay: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "portfolio_visitors_today", Help: "Distinct visitors since midnight UTC, counted without cookies (a salted hash that rotates daily).",
		}),
		vitalSeconds: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "portfolio_web_vital_seconds", Help: "Core Web Vitals measured in visitors' browsers (LCP, FCP, TTFB, INP).",
			Buckets: []float64{0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1, 1.2, 1.8, 2.5, 3, 4, 6, 10},
		}, []string{"name", "device"}),
		vitalCLS: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "portfolio_web_vital_cls", Help: "Cumulative Layout Shift measured in visitors' browsers.",
			Buckets: []float64{0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1},
		}, []string{"device"}),
		vitalRating: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "portfolio_web_vital_ratings_total", Help: "Web Vitals by the browser's rating (good, needs-improvement, poor).",
		}, []string{"name", "rating", "device"}),
		contact: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "portfolio_contact_messages_total", Help: "Contact form submissions by outcome.",
		}, []string{"outcome"}),
	}
	reg.MustRegister(m.requests, m.duration, m.pageViews, m.visitorsDay, m.vitalSeconds, m.vitalCLS, m.vitalRating, m.contact)
	return m
}

type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (s *statusRecorder) WriteHeader(code int) { s.code = code; s.ResponseWriter.WriteHeader(code) }

// Unwrap lets http.ResponseController reach the real writer, so streamed answers (/api/chat) can flush.
func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// routeGroup keeps label cardinality fixed: arbitrary paths from scanners collapse into "other".
func routeGroup(path string) string {
	switch {
	case path == "/" || path == "/index.html":
		return "page"
	case len(path) > 7 && path[:8] == "/_astro/":
		return "asset"
	case path == "/api/trace", path == "/api/live", path == "/api/contact", path == "/api/rum", path == "/api/flags",
		path == "/api/chat", path == "/api/github", path == "/api/docs":
		return path[5:]
	default:
		return "other"
	}
}

func (m *metrics) instrument(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		next.ServeHTTP(rec, r)
		group := routeGroup(r.URL.Path)
		m.requests.WithLabelValues(group, strconv.Itoa(rec.code)).Inc()
		m.duration.WithLabelValues(group).Observe(time.Since(start).Seconds())
	})
}
