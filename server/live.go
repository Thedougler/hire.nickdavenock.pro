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

// liveSeries maps the JSON names /api/live answers with to queries over the homelab's public showcase recording rules.
// Each query reads exactly one series on the showcase's approved allowlist (homelab-ops policy/showcase/allowlist.rego),
// the figures already public on the live dashboard, at most wrapped in one function: sum() folds a labelled series
// into one figure, and avg_over_time() reads its last 7 days (Prometheus keeps no more).
var liveSeries = map[string]string{
	"machines_online":        "showcase:machines_online:count",
	"machines_expected":      "showcase:machines_expected:count",
	"pods_running":           "showcase:pods_running:count",
	"containers_running":     "showcase:containers_running:count",
	"workloads":              "showcase:workloads:count",
	"cpu_used_ratio":         "showcase:cpu_used:ratio",
	"memory_used_ratio":      "showcase:memory_used:ratio",
	"checks_passing_ratio":   "showcase:uptime:ratio",
	"uptime_7d_ratio":        "avg_over_time(showcase:uptime:ratio[7d])",
	"check_response_seconds": "showcase:check_response:seconds",
	"deploys_day":            "showcase:deploys_day:count",
	"ci_jobs_day":            "showcase:ci_jobs_day:count",
	"backups_day":            "showcase:backups_day:count",
	"pull_requests_merged":   "showcase:pull_requests_merged:count",
	"power_watts":            "showcase:power_watts:sum",
	"requests_blocked_1h":    "showcase:requests_blocked:count1h",
	"attacks_1h":             "sum(showcase:attacks:count1h)",
}

type liveFigures struct {
	base   string
	ttl    time.Duration
	client *http.Client

	mu      sync.Mutex
	at      time.Time
	values  map[string]float64
	pending chan struct{}
}

func newLiveFigures(base string, ttl time.Duration) *liveFigures {
	return &liveFigures{base: base, ttl: ttl, client: &http.Client{Timeout: 4 * time.Second}}
}

var errLiveDisabled = errors.New("live figures disabled")

// get returns the cached figures, refreshing them when older than the TTL; one refresh runs at a time.
func (l *liveFigures) get(ctx context.Context) (map[string]any, error) {
	if l.base == "" {
		return nil, errLiveDisabled
	}
	l.mu.Lock()
	if l.values != nil && time.Since(l.at) < l.ttl {
		out := l.snapshotLocked()
		l.mu.Unlock()
		return out, nil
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
	return l.snapshotLocked(), nil
}

func (l *liveFigures) snapshotLocked() map[string]any {
	out := make(map[string]any, len(l.values)+1)
	for k, v := range l.values {
		out[k] = v
	}
	out["at"] = l.at.UTC().Format(time.RFC3339)
	return out
}

func (l *liveFigures) cachedValue(key string) (float64, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	v, ok := l.values[key]
	return v, ok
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
