package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"
)

// Feature flags, evaluated by flagd in the cluster over OFREP (the OpenFeature Remote Evaluation Protocol,
// flagd.dev/reference/flagd-ofrep) and defined in homelab-ops, so turning a feature on is a pull request there. A
// flag is on for everyone when its default variant is "on"; a visitor who opened the site with ?preview=on is
// evaluated with preview=true, which the flags' targeting turns on, so a feature can be tried before it's live.
//
// Every flag is off when flagd isn't configured or can't be reached: a missing flag service never shows unfinished work.
var flagKeys = []string{"cluster-llm"}

type featureFlags struct {
	base   string
	ttl    time.Duration
	client *http.Client

	mu    sync.Mutex
	cache map[bool]flagValues // by the preview context, the only thing a visitor can vary
}

type flagValues struct {
	at     time.Time
	values map[string]bool
}

func newFeatureFlags(base string, ttl time.Duration) *featureFlags {
	return &featureFlags{base: base, ttl: ttl, client: &http.Client{Timeout: 2 * time.Second}, cache: map[bool]flagValues{}}
}

// evaluate returns every known flag for a visitor, from a cache refreshed every TTL. A failed refresh keeps the last
// answer for that context, or every flag off if there is none.
func (f *featureFlags) evaluate(ctx context.Context, preview bool) map[string]bool {
	off := map[string]bool{}
	for _, k := range flagKeys {
		off[k] = false
	}
	if f.base == "" {
		return off
	}
	f.mu.Lock()
	cached, ok := f.cache[preview]
	f.mu.Unlock()
	if ok && time.Since(cached.at) < f.ttl {
		return cached.values
	}
	values, err := f.fetch(ctx, preview)
	if err != nil {
		if ok {
			return cached.values
		}
		return off
	}
	f.mu.Lock()
	f.cache[preview] = flagValues{at: time.Now(), values: values}
	f.mu.Unlock()
	return values
}

type ofrepBulk struct {
	Flags []struct {
		Key       string          `json:"key"`
		Value     json.RawMessage `json:"value"`
		ErrorCode string          `json:"errorCode"`
	} `json:"flags"`
}

func (f *featureFlags) fetch(ctx context.Context, preview bool) (map[string]bool, error) {
	body, _ := json.Marshal(map[string]any{"context": map[string]any{"targetingKey": "visitor", "preview": preview}})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, f.base+"/ofrep/v1/evaluate/flags", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("flagd: %s", res.Status)
	}
	var bulk ofrepBulk
	if err := json.NewDecoder(http.MaxBytesReader(nil, res.Body, 1<<16)).Decode(&bulk); err != nil {
		return nil, err
	}
	values := map[string]bool{}
	for _, k := range flagKeys {
		values[k] = false
	}
	for _, flag := range bulk.Flags {
		if _, known := values[flag.Key]; !known || flag.ErrorCode != "" {
			continue
		}
		var on bool
		if json.Unmarshal(flag.Value, &on) == nil {
			values[flag.Key] = on
		}
	}
	return values, nil
}
