package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Real user monitoring (RUM). Browsers post one page view and their Web Vitals; nothing is stored per visitor. Distinct
// visitors are counted with a salted hash of address and user agent whose salt is random and replaced every UTC day,
// so yesterday's hashes cannot be linked to today's and no cookie is needed.

type rumBeacon struct {
	Kind     string  `json:"kind"`
	Path     string  `json:"path"`
	Referrer string  `json:"referrer"`
	Width    float64 `json:"width"`
	Name     string  `json:"name"`
	Value    float64 `json:"value"`
	Rating   string  `json:"rating"`
}

type rumCollector struct {
	m *metrics

	mu        sync.Mutex
	day       string
	salt      [16]byte
	seen      map[[16]byte]struct{}
	referrers map[string]struct{}
}

const (
	maxVisitorsTracked = 200_000
	maxReferrers       = 40
)

func newRUM(m *metrics) *rumCollector {
	return &rumCollector{m: m, seen: map[[16]byte]struct{}{}, referrers: map[string]struct{}{}}
}

var (
	hostLike    = regexp.MustCompile(`^[a-z0-9.-]{1,253}$`)
	countryLike = regexp.MustCompile(`^[A-Z]{2}$`)
	knownPaths  = map[string]bool{"/": true, "/sent/": true}
	vitalNames  = map[string]bool{"LCP": true, "FCP": true, "TTFB": true, "INP": true, "CLS": true}
	ratings     = map[string]bool{"good": true, "needs-improvement": true, "poor": true}
)

func device(width float64) string {
	switch {
	case width <= 0:
		return "unknown"
	case width < 640:
		return "phone"
	case width < 1024:
		return "tablet"
	default:
		return "desktop"
	}
}

// referrerLabel keeps the referrer label's cardinality bounded: the first maxReferrers hosts are kept, later ones are
// "other".
func (c *rumCollector) referrerLabel(host string) string {
	host = strings.ToLower(strings.TrimPrefix(host, "www."))
	if host == "" {
		return "direct"
	}
	if !hostLike.MatchString(host) {
		return "other"
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.referrers[host]; ok {
		return host
	}
	if len(c.referrers) >= maxReferrers {
		return "other"
	}
	c.referrers[host] = struct{}{}
	return host
}

func (c *rumCollector) countVisitor(ip, ua string, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	day := now.UTC().Format("2006-01-02")
	if day != c.day {
		c.day = day
		_, _ = rand.Read(c.salt[:])
		c.seen = map[[16]byte]struct{}{}
	}
	if len(c.seen) >= maxVisitorsTracked {
		return
	}
	sum := sha256.Sum256(append(append(c.salt[:], ip...), ua...))
	var key [16]byte
	copy(key[:], sum[:16])
	c.seen[key] = struct{}{}
	c.m.visitorsDay.Set(float64(len(c.seen)))
}

func (c *rumCollector) record(b rumBeacon, country, ip, ua string, now time.Time) bool {
	dev := device(b.Width)
	switch b.Kind {
	case "view":
		path := b.Path
		if !knownPaths[path] {
			path = "other"
		}
		if !countryLike.MatchString(country) {
			country = "unknown"
		}
		c.m.pageViews.WithLabelValues(path, c.referrerLabel(b.Referrer), country, dev).Inc()
		c.countVisitor(ip, ua, now)
		return true
	case "vital":
		if !vitalNames[b.Name] || b.Value < 0 || b.Value > 120_000 {
			return false
		}
		if ratings[b.Rating] {
			c.m.vitalRating.WithLabelValues(b.Name, b.Rating, dev).Inc()
		}
		if b.Name == "CLS" {
			c.m.vitalCLS.WithLabelValues(dev).Observe(b.Value)
		} else {
			c.m.vitalSeconds.WithLabelValues(b.Name, dev).Observe(b.Value / 1000)
		}
		return true
	}
	return false
}

func (a *app) handleRUM(w http.ResponseWriter, r *http.Request) {
	var b rumBeacon
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&b); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if !a.rum.record(b, r.Header.Get("Cf-Ipcountry"), clientIP(r), r.UserAgent(), time.Now()) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
