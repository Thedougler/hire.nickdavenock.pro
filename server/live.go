package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"
)

// liveSeries maps the JSON names /api/live answers with to queries over the homelab's public showcase recording rules. It
// has only the figures that the page shows. Each query reads exactly one series on the showcase's approved allowlist
// (homelab-ops policy/showcase/allowlist.rego), already public on the live dashboard, at most wrapped in one function:
// avg_over_time() reads its last 7 days (Prometheus keeps no more).
var liveSeries = map[string]string{
	"uptime_7d_ratio": "avg_over_time(showcase:uptime:ratio[7d])",
}

type liveFigures struct {
	base   string
	ttl    time.Duration
	client *http.Client

	mu      sync.Mutex
	at      time.Time
	values  map[string]float64 // Callers share this map, so a refresh replaces it and nothing changes it.
	pending chan struct{}
}

func newLiveFigures(base string, ttl time.Duration) *liveFigures {
	return &liveFigures{base: base, ttl: ttl, client: &http.Client{Timeout: 4 * time.Second}}
}

var errLiveDisabled = errors.New("live figures disabled")

// get returns the cached figures, refreshing them when older than the TTL; one refresh runs at a time.
func (l *liveFigures) get(ctx context.Context) (map[string]float64, error) {
	if l.base == "" {
		return nil, errLiveDisabled
	}
	l.mu.Lock()
	if l.values != nil && time.Since(l.at) < l.ttl {
		values := l.values
		l.mu.Unlock()
		return values, nil
	}
	if l.pending != nil {
		wait := l.pending
		l.mu.Unlock()
		select {
		case <-wait:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		return l.get(ctx)
	}
	l.pending = make(chan struct{})
	l.mu.Unlock()

	values, err := l.fetch(ctx)

	l.mu.Lock()
	defer l.mu.Unlock()
	close(l.pending)
	l.pending = nil
	if err != nil && l.values == nil {
		return nil, err
	}
	if err == nil {
		l.values, l.at = values, time.Now()
	}
	return l.values, nil
}

type promResponse struct {
	Status string `json:"status"`
	Data   struct {
		Result []struct {
			Value [2]any `json:"value"`
		} `json:"result"`
	} `json:"data"`
}

func (l *liveFigures) fetch(ctx context.Context) (map[string]float64, error) {
	values := map[string]float64{}
	var firstErr error
	for key, series := range liveSeries {
		v, err := l.query(ctx, series)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		if v != nil {
			values[key] = *v
		}
	}
	if len(values) == 0 && firstErr != nil {
		return nil, firstErr
	}
	return values, nil
}

func (l *liveFigures) query(ctx context.Context, series string) (*float64, error) {
	u := l.base + "/api/v1/query?" + url.Values{"query": {series}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	res, err := l.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("prometheus: %s", res.Status)
	}
	var body promResponse
	if err := json.NewDecoder(http.MaxBytesReader(nil, res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, err
	}
	if body.Status != "success" || len(body.Data.Result) != 1 {
		return nil, nil // absent or ambiguous: leave the figure out rather than guess
	}
	s, ok := body.Data.Result[0].Value[1].(string)
	if !ok {
		return nil, nil
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || v != v { // NaN
		return nil, nil
	}
	return &v, nil
}
