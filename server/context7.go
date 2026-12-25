package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Documentation for the language models' answers, from Context7's Search API (context7.com/docs/search-api): one GET
// with the visitor's question returns the best-matching documentation snippets as plain text, ready for a prompt.
// It grounds answers about the tools Nick uses in their docs rather than the model's memory. The cluster model gets
// it in its prompt (/api/chat); the browser's model asks for it through GET /api/docs. Both share one cache and quota.
//
// It is optional: every answer works without it. The free plan allows 1,000 calls a month, so each of production's two
// pods spends at most docsPerDay a UTC day (together 930 in a 31-day month). A pod keeps each answer for docsTTL
// (documentation rarely changes), in at most docsCacheSize entries so a stream of unique questions can't grow memory.
// Without a key, with the day's quota spent, or when Context7 is slow or failing, the model answers without
// documentation.
const (
	docsPerDay    = 15
	docsTTL       = 7 * 24 * time.Hour
	docsCacheSize = 500
	maxDocs       = 6000 // characters added to the cluster model's prompt
	maxPageDocs   = 2500 // characters for the browser's much smaller model (GET /api/docs)
)

type docEntry struct {
	at   time.Time
	text string
}

type docSearch struct {
	base    string // Context7's API base, without /v3
	key     string
	client  *http.Client
	now     func() time.Time
	limiter *limiter // GET /api/docs only; /api/chat has its own

	mu    sync.Mutex
	cache map[string]docEntry // by normalised question
	day   string              // the UTC day spent counts
	spent int
}

func newDocSearch(key string) *docSearch {
	return &docSearch{
		base:    "https://context7.com/api",
		key:     key,
		client:  &http.Client{Timeout: 5 * time.Second},
		now:     time.Now,
		limiter: newLimiter(20, 10*time.Minute, 300, time.Hour),
		cache:   map[string]docEntry{},
	}
}

// normaliseQuestion makes trivially different spellings of a question share one cache entry.
func normaliseQuestion(q string) string {
	return strings.TrimRight(strings.Join(strings.Fields(strings.ToLower(q)), " "), "?!. ")
}

// lookup returns documentation for a question, or "" when there is none or it can't be had in time. An error means
// Context7 was asked and failed; the caller answers without documentation either way.
func (d *docSearch) lookup(ctx context.Context, question string) (string, error) {
	if d.key == "" {
		return "", nil
	}
	key := normaliseQuestion(question)
	now := d.now()
	d.mu.Lock()
	if e, ok := d.cache[key]; ok && now.Sub(e.at) < docsTTL {
		d.mu.Unlock()
		return e.text, nil
	}
	// Reserve the call before making it, so concurrent questions can't exceed the day's quota.
	if day := now.UTC().Format(time.DateOnly); day != d.day {
		d.day, d.spent = day, 0
	}
	if d.spent >= docsPerDay {
		d.mu.Unlock()
		return "", nil
	}
	d.spent++
	d.mu.Unlock()

	text, err := d.search(ctx, question)
	if err != nil {
		return "", err
	}
	d.mu.Lock()
	d.storeLocked(key, docEntry{at: now, text: text})
	d.mu.Unlock()
	return text, nil
}

// storeLocked caches an answer, first dropping expired entries and then, if still full, the oldest one.
func (d *docSearch) storeLocked(key string, e docEntry) {
	if _, ok := d.cache[key]; !ok && len(d.cache) >= docsCacheSize {
		var oldest string
		for k, v := range d.cache {
			if e.at.Sub(v.at) >= docsTTL {
				delete(d.cache, k)
				continue
			}
			if oldest == "" || v.at.Before(d.cache[oldest].at) {
				oldest = k
			}
		}
		if len(d.cache) >= docsCacheSize {
			delete(d.cache, oldest)
		}
	}
	d.cache[key] = e
}

// search asks Context7's Search API (GET /v3/search?query=…, bearer key). The default response is plain text;
// 404 no_documentation_found means nothing matched, an empty answer worth caching.
func (d *docSearch) search(ctx context.Context, question string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	u := d.base + "/v3/search?" + url.Values{"query": {question}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+d.key)
	res, err := d.client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return "", nil
	default:
		return "", fmt.Errorf("context7: %s", res.Status)
	}
	// Only the first maxDocs characters are used, so read no more than they can take (4 bytes per character at most).
	raw, err := io.ReadAll(io.LimitReader(res.Body, 4*maxDocs))
	if err != nil {
		return "", err
	}
	text := strings.TrimSpace(string(raw))
	if len(text) > maxDocs {
		text = cutRunes(text, maxDocs, "\n")
	}
	return text, nil
}

// handleDocs gives the browser's language model the same documentation the cluster's gets, from the same cache and
// quota. Having none is a normal answer, never an error: the page then answers without documentation.
func (a *app) handleDocs(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" || utf8.RuneCountInString(q) > maxQuestion {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Ask a question of up to 300 characters."})
		return
	}
	if !a.docs.limiter.allow(clientIP(r), a.docs.now()) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"message": "That's a lot of questions at once; try again in a few minutes."})
		return
	}
	docs, err := a.docs.lookup(r.Context(), q)
	if err != nil {
		a.log.Warn("context7", "err", err)
	}
	out := map[string]string{"docs": ""}
	if docs != "" {
		out["docs"] = cutRunes(docs, maxPageDocs, "\n")
		out["source"] = "Context7"
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
}
