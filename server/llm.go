package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// The language model on the cluster: any OpenAI-compatible server (llama.cpp's llama-server, vLLM) at LLM_URL. It
// answers from the page's own copy (prompt.json, built from src/), Nick's repositories as GitHub lists them
// (github.go), documentation Context7 finds for the question (context7.go) and the public live figures, never
// anything else. The page offers it only while the cluster-llm flag is on and the server answers its health check,
// so it is never shown deployed-but-broken or working-but-unannounced.
const (
	maxQuestion  = 300 // characters, the same cap as the page's input
	maxReplyToks = 400
)

type promptFile struct {
	System string `json:"system"`
	Notes  []struct {
		Topic string `json:"topic"`
		Text  string `json:"text"`
	} `json:"notes"`
}

type clusterLLM struct {
	base    string
	client  *http.Client // health checks; answers use the request's context instead of a fixed timeout
	stream  *http.Client
	system  string // SYSTEM and the page's passages: the prompt's fixed prefix, so the server's prompt cache reuses it
	limiter *limiter
	now     func() time.Time

	mu      sync.Mutex
	checked time.Time
	model   string // the first model the server lists; empty while it doesn't answer
}

// newClusterLLM reads SYSTEM and the page's passages from the embedded build. Without LLM_URL or prompt.json there is no
// cluster model.
func newClusterLLM(base string, site fs.FS) *clusterLLM {
	l := &clusterLLM{
		base:   base,
		client: &http.Client{Timeout: 2 * time.Second},
		stream: &http.Client{},
		// Each pod counts its own, so production's two pods together answer 120 an hour.
		limiter: newLimiter(10, 10*time.Minute, 60, time.Hour),
		now:     time.Now,
	}
	raw, err := fs.ReadFile(site, "prompt.json")
	if err != nil {
		l.base = ""
		return l
	}
	var p promptFile
	if json.Unmarshal(raw, &p) != nil || p.System == "" || len(p.Notes) == 0 {
		l.base = ""
		return l
	}
	var b strings.Builder
	b.WriteString(p.System)
	b.WriteString("\n\nNotes:\n")
	for _, n := range p.Notes {
		fmt.Fprintf(&b, "- %s: %s\n", n.Topic, n.Text)
	}
	l.system = b.String()
	return l
}

// systemPrompt is SYSTEM and the page's passages, then the repositories. GitHub's list changes at most hourly and
// comes last, so the passages stay a prefix the model server's prompt cache can reuse.
func (l *clusterLLM) systemPrompt(github *githubFacts) string {
	if github == nil || github.note == "" {
		return l.system
	}
	return l.system + "\nRepositories:\n" + github.note
}

// userMessage is the live figures, any documentation, then the question.
func userMessage(live, docs, question string) string {
	var b strings.Builder
	b.WriteString(live)
	if docs != "" {
		b.WriteString("\nDocumentation:\n")
		b.WriteString(docs)
		b.WriteString("\n")
	}
	b.WriteString("\nQuestion: ")
	b.WriteString(question)
	return b.String()
}

// ready returns the model's name while the server answers, checking at most every 30 s.
func (l *clusterLLM) ready(ctx context.Context) (string, bool) {
	if l.base == "" {
		return "", false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.checked.IsZero() && l.now().Sub(l.checked) < 30*time.Second {
		return l.model, l.model != ""
	}
	// Detached from the visitor's request: one who leaves mid-check mustn't mark the model down for 30 s.
	l.model = l.check(context.WithoutCancel(ctx))
	l.checked = l.now()
	return l.model, l.model != ""
}

func (l *clusterLLM) check(ctx context.Context) string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, l.base+"/v1/models", nil)
	if err != nil {
		return ""
	}
	res, err := l.client.Do(req)
	if err != nil {
		return ""
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return ""
	}
	var body struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.NewDecoder(http.MaxBytesReader(nil, res.Body, 1<<16)).Decode(&body) != nil || len(body.Data) == 0 {
		return ""
	}
	return body.Data[0].ID
}

// liveNote lists the live figures for the prompt, sorted so the same figures always read the same.
func liveNote(figures map[string]any) string {
	if len(figures) == 0 {
		return ""
	}
	keys := make([]string, 0, len(figures))
	for k := range figures {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString("Live figures from the cluster right now:\n")
	for _, k := range keys {
		fmt.Fprintf(&b, "- %s: %v\n", k, figures[k])
	}
	return b.String()
}

var errUpstream = errors.New("the cluster model didn't answer")

// answer streams the model's reply to w as server-sent events: {"t": text} per piece, then a "done" event with the
// piece count and the time taken. Only the header is checked before streaming starts; afterwards a failure just ends
// the stream, and the page keeps what arrived.
func (l *clusterLLM) answer(ctx context.Context, w http.ResponseWriter, model, system, user string) error {
	body, _ := json.Marshal(map[string]any{
		"model":       model,
		"stream":      true,
		"max_tokens":  maxReplyToks,
		"temperature": 0.2,
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": user},
		},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, l.base+"/v1/chat/completions", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	start := l.now()
	res, err := l.stream.Do(req)
	if err != nil {
		return errUpstream
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return errUpstream
	}

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flush := http.NewResponseController(w).Flush

	pieces := 0
	scan := bufio.NewScanner(res.Body)
	scan.Buffer(make([]byte, 0, 64<<10), 1<<20)
	for scan.Scan() {
		data, ok := strings.CutPrefix(scan.Text(), "data: ")
		if !ok {
			continue
		}
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if json.Unmarshal([]byte(data), &chunk) != nil || len(chunk.Choices) == 0 || chunk.Choices[0].Delta.Content == "" {
			continue
		}
		pieces++
		event, _ := json.Marshal(map[string]string{"t": chunk.Choices[0].Delta.Content})
		fmt.Fprintf(w, "data: %s\n\n", event)
		_ = flush()
	}
	done, _ := json.Marshal(map[string]int64{"tokens": int64(pieces), "ms": l.now().Sub(start).Milliseconds()})
	fmt.Fprintf(w, "event: done\ndata: %s\n\n", done)
	_ = flush()
	return nil
}

type chatRequest struct {
	Question string `json:"question"`
	Preview  bool   `json:"preview"`
}

func (a *app) handleChat(w http.ResponseWriter, r *http.Request) {
	var req chatRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Send your question as JSON."})
		return
	}
	q := strings.TrimSpace(req.Question)
	if q == "" || utf8.RuneCountInString(q) > maxQuestion {
		writeJSON(w, http.StatusBadRequest, map[string]string{"message": "Ask a question of up to 300 characters."})
		return
	}
	model, up := a.llm.ready(r.Context())
	if !up || !a.flags.evaluate(r.Context(), req.Preview)["cluster-llm"] {
		writeJSON(w, http.StatusNotFound, map[string]string{"message": "The cluster's language model isn't available right now."})
		return
	}
	if !a.llm.limiter.allow(clientIP(r), a.llm.now()) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"message": "That's a lot of questions at once; try again in a few minutes."})
		return
	}
	// The server's 30 s write timeout suits pages, not a streamed answer: give this one two minutes (docs/server.md,
	// POST /api/chat), and bound the model's work by the same deadline.
	deadline := time.Now().Add(2 * time.Minute)
	_ = http.NewResponseController(w).SetWriteDeadline(deadline)
	ctx, cancel := context.WithDeadline(r.Context(), deadline)
	defer cancel()
	// The context is gathered in parallel, each part bounded by its own client's timeout; a missing part just leaves
	// the model with less to go on.
	var (
		figures map[string]any
		github  *githubFacts
		docs    string
		docsErr error
		wg      sync.WaitGroup
	)
	wg.Go(func() { figures, _ = a.live.get(ctx) })
	wg.Go(func() { github, _ = a.github.get(ctx) })
	wg.Go(func() { docs, docsErr = a.docs.lookup(ctx, q) })
	wg.Wait()
	if docsErr != nil {
		a.log.Warn("context7", "err", docsErr)
	}
	if err := a.llm.answer(ctx, w, model, a.llm.systemPrompt(github), userMessage(liveNote(figures), docs, q)); err != nil {
		a.log.Warn("cluster model", "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"message": "The cluster's language model didn't answer; try again in a moment."})
	}
}

// handleFlags tells the page which features to show this visitor. cluster-llm also needs the model to be answering,
// and names it.
func (a *app) handleFlags(w http.ResponseWriter, r *http.Request) {
	preview := r.URL.Query().Get("preview") == "1"
	flags := a.flags.evaluate(r.Context(), preview)
	out := map[string]any{"clusterLlm": false}
	if flags["cluster-llm"] {
		if model, up := a.llm.ready(r.Context()); up {
			out["clusterLlm"] = true
			out["clusterModel"] = model
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
}
