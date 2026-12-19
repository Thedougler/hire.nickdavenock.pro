package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"mime"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// The contact form delivers through the homelab's existing alert path: the message becomes a short-lived alert in
// Alertmanager, whose `portfolio-contact` route sends it to Nick's phone. No mail server, no new credential, and his
// address never appears on the site. Every accepted message is also written to the log (and so to Loki), so a
// delivery failure never loses it.

type contactInput struct {
	Name    string `json:"name"`
	Email   string `json:"email"`
	Message string `json:"message"`
	Website string `json:"website"` // honeypot: people never see it, bots fill it
	Started int64  `json:"started"` // ms since epoch when the form appeared
}

type contactRelay struct {
	alertmanager string
	client       *http.Client
	log          *slog.Logger
	metrics      *metrics
	limiter      *limiter
	now          func() time.Time
}

func newContactRelay(alertmanager string, log *slog.Logger, m *metrics) *contactRelay {
	return &contactRelay{
		alertmanager: strings.TrimRight(alertmanager, "/"),
		client:       &http.Client{Timeout: 5 * time.Second},
		log:          log,
		metrics:      m,
		limiter:      newLimiter(3, 10*time.Minute, 30, time.Hour),
		now:          time.Now,
	}
}

// validateContact returns one plain sentence per problem, written for the visitor.
func validateContact(in contactInput) []string {
	var problems []string
	name, msg := strings.TrimSpace(in.Name), strings.TrimSpace(in.Message)
	if name == "" || utf8.RuneCountInString(name) > 120 {
		problems = append(problems, "Enter your name (up to 120 characters).")
	}
	if addr, err := mail.ParseAddress(strings.TrimSpace(in.Email)); err != nil || addr.Address != strings.TrimSpace(in.Email) || len(in.Email) > 254 || !strings.Contains(addr.Address[strings.LastIndex(addr.Address, "@"):], ".") {
		problems = append(problems, "Enter an email address I can reply to.")
	}
	if n := utf8.RuneCountInString(msg); n < 10 || n > 4000 {
		problems = append(problems, "Write a message between 10 and 4,000 characters.")
	}
	return problems
}

func (a *app) handleContact(w http.ResponseWriter, r *http.Request) {
	a.contact.serve(w, r)
}

func (c *contactRelay) serve(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	in, isForm, err := decodeContact(r)
	respond := func(status int, message string) {
		if isForm {
			if status == http.StatusOK {
				http.Redirect(w, r, "/sent/", http.StatusSeeOther)
				return
			}
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(status)
			fmt.Fprintln(w, message, "Go back and try again.")
			return
		}
		writeJSON(w, status, map[string]string{"message": message})
	}
	if err != nil {
		c.metrics.contact.WithLabelValues("invalid").Inc()
		respond(http.StatusBadRequest, "The form couldn't be read.")
		return
	}
	// Bots: answer as if it worked, so they learn nothing, and deliver nothing.
	if in.Website != "" || (in.Started > 0 && c.now().UnixMilli()-in.Started < 2500) {
		c.metrics.contact.WithLabelValues("spam").Inc()
		respond(http.StatusOK, "Sent.")
		return
	}
	if problems := validateContact(in); len(problems) > 0 {
		c.metrics.contact.WithLabelValues("invalid").Inc()
		respond(http.StatusUnprocessableEntity, strings.Join(problems, " "))
		return
	}
	if !c.limiter.allow(clientIP(r), c.now()) {
		c.metrics.contact.WithLabelValues("rate_limited").Inc()
		respond(http.StatusTooManyRequests, "Too many messages from your connection. Try again in a few minutes.")
		return
	}
	id := newID()
	c.log.Info("contact message", "id", id, "name", strings.TrimSpace(in.Name), "email", strings.TrimSpace(in.Email), "message", strings.TrimSpace(in.Message))
	if err := c.deliver(r.Context(), id, in); err != nil {
		// Logged above, so it is not lost; tell the visitor it went through, since Nick will still see it.
		c.log.Error("contact delivery failed", "id", id, "err", err)
		c.metrics.contact.WithLabelValues("delivery_failed").Inc()
		respond(http.StatusOK, "Sent.")
		return
	}
	c.metrics.contact.WithLabelValues("sent").Inc()
	respond(http.StatusOK, "Sent.")
}

func decodeContact(r *http.Request) (contactInput, bool, error) {
	var in contactInput
	mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if mt == "application/json" {
		return in, false, json.NewDecoder(r.Body).Decode(&in)
	}
	if err := r.ParseForm(); err != nil {
		return in, true, err
	}
	in.Name, in.Email, in.Message, in.Website = r.PostForm.Get("name"), r.PostForm.Get("email"), r.PostForm.Get("message"), r.PostForm.Get("website")
	in.Started, _ = strconv.ParseInt(r.PostForm.Get("started"), 10, 64)
	return in, true, nil
}

type amAlert struct {
	Labels      map[string]string `json:"labels"`
	Annotations map[string]string `json:"annotations"`
	StartsAt    time.Time         `json:"startsAt"`
	EndsAt      time.Time         `json:"endsAt"`
}

func (c *contactRelay) deliver(ctx context.Context, id string, in contactInput) error {
	if c.alertmanager == "" {
		return fmt.Errorf("no Alertmanager configured")
	}
	now := c.now().UTC()
	alert := amAlert{
		Labels: map[string]string{"alertname": "PortfolioContact", "severity": "contact", "contact_id": id},
		Annotations: map[string]string{
			"summary":     fmt.Sprintf("hire.nickdavenock.pro: message from %s <%s>", oneLine(in.Name, 120), oneLine(in.Email, 254)),
			"description": truncate(strings.TrimSpace(in.Message), 3000),
		},
		StartsAt: now,
		// Short-lived: the route sends it once and never repeats; it expires on its own.
		EndsAt: now.Add(10 * time.Minute),
	}
	body, _ := json.Marshal([]amAlert{alert})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.alertmanager+"/api/v2/alerts", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("alertmanager: %s", res.Status)
	}
	return nil
}

func oneLine(s string, max int) string {
	return truncate(strings.Join(strings.Fields(s), " "), max)
}

func truncate(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max]) + "…"
}

func newID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// limiter allows `perKey` events per key within `keyWindow` and `global` events overall within `globalWindow`.
type limiter struct {
	mu                      sync.Mutex
	perKey, global          int
	keyWindow, globalWindow time.Duration
	byKey                   map[string][]time.Time
	all                     []time.Time
}

func newLimiter(perKey int, keyWindow time.Duration, global int, globalWindow time.Duration) *limiter {
	return &limiter{perKey: perKey, keyWindow: keyWindow, global: global, globalWindow: globalWindow, byKey: map[string][]time.Time{}}
}

func prune(ts []time.Time, cutoff time.Time) []time.Time {
	i := 0
	for i < len(ts) && ts[i].Before(cutoff) {
		i++
	}
	return ts[i:]
}

func (l *limiter) allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.all = prune(l.all, now.Add(-l.globalWindow))
	for k, ts := range l.byKey {
		if ts = prune(ts, now.Add(-l.keyWindow)); len(ts) == 0 {
			delete(l.byKey, k)
		} else {
			l.byKey[k] = ts
		}
	}
	if len(l.all) >= l.global || len(l.byKey[key]) >= l.perKey {
		return false
	}
	l.all = append(l.all, now)
	l.byKey[key] = append(l.byKey[key], now)
	return true
}
