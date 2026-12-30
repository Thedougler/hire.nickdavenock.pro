package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"log/slog"
	"mime"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// The contact form delivers through the homelab's existing alert path: the message becomes a short-lived alert in
// Alertmanager, whose `portfolio-contact` route sends it to Nick's phone. No mail server and no new credential. The
// visitor is told it was sent only once Alertmanager has accepted it; otherwise they keep what they wrote and get the
// reason and an address to write to instead. What they wrote goes to the relay and back to them, never to the log.

// What the visitor reads. A bot caught by the honeypot gets contactSent too, so it can't tell it was caught.
const (
	contactSent    = "Message sent."
	contactFailed  = "Your message didn't send. Please try again in a few minutes."
	contactTooFast = "Give the form a moment, then send your message again."
)

// Every answer that isn't "sent" ends with the address, so that a broken form never leaves a visitor without a way to
// reach Nick. The page shows the same one (`email` in src/data/site.ts). The inbox it forwards to never appears here.
const (
	contactEmail   = "hire@nickdavenock.pro"
	contactInstead = "You can also email me at "
)

// maxContactBody holds the longest message the form accepts. The form's maxlength counts UTF-16 units, and a form post
// URL-encodes each one in up to nine bytes, so the fields' limits (120, 254 and 4,000) come to about 39 kB. A body over
// the cap can't be read, so it can't be given back to the visitor either.
// HTML standard, "Limiting user input length: the maxlength attribute"
const maxContactBody = 48 << 10

// minFillTime is how long a person takes, at the least, to fill the form in, even with autofill.
const minFillTime = 2500 * time.Millisecond

type contactInput struct {
	Name    string `json:"name"`
	Email   string `json:"email"`
	Message string `json:"message"`
	Website string `json:"website"` // honeypot: people never see it, bots fill it
	Started int64  `json:"started"` // ms since epoch when the form appeared
}

type contactRelay struct {
	alertmanager string
	styles       template.HTML // the built site's <style> elements, for the form page
	client       *http.Client
	log          *slog.Logger
	metrics      *metrics
	limiter      *limiter
	now          func() time.Time
}

func newContactRelay(alertmanager string, styles template.HTML, log *slog.Logger, m *metrics) *contactRelay {
	return &contactRelay{
		alertmanager: strings.TrimRight(alertmanager, "/"),
		styles:       styles,
		client: &http.Client{
			// How long a visitor waits before the page says the message didn't send (docs/server.md, POST /api/contact).
			Timeout: 5 * time.Second,
			// A redirect is not acceptance. Following one turns the POST into a GET, whose 200 would pass for a delivery.
			// Context7: /golang/go, "Client CheckRedirect ErrUseLastResponse"
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		log:     log,
		metrics: m,
		// Each pod counts its own, so production's two pods together accept 30 an hour.
		limiter: newLimiter(3, 10*time.Minute, 15, time.Hour),
		now:     time.Now,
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
	r.Body = http.MaxBytesReader(w, r.Body, maxContactBody)
	in, isForm, err := decodeContact(r)
	respond := func(status int, message string) {
		if isForm {
			if status == http.StatusOK {
				http.Redirect(w, r, "/sent/", http.StatusSeeOther)
				return
			}
			c.writeFormPage(w, status, message, in)
			return
		}
		if status != http.StatusOK {
			message += " " + contactInstead + contactEmail + "."
		}
		writeJSON(w, status, map[string]string{"message": message})
	}
	if err != nil {
		c.metrics.contact.WithLabelValues("invalid").Inc()
		respond(http.StatusBadRequest, "The form couldn't be read. Please try again.")
		return
	}
	// Bots: answer as if it worked, so they learn nothing, and deliver nothing.
	if in.Website != "" {
		c.metrics.contact.WithLabelValues("spam").Inc()
		respond(http.StatusOK, contactSent)
		return
	}
	// Probably a bot, but autofill can be this fast, so say so. A start in the future is a visitor's clock running
	// ahead: it says nothing about speed, and refusing it would refuse every retry until our clock caught up.
	if elapsed := c.now().UnixMilli() - in.Started; in.Started > 0 && elapsed >= 0 && elapsed < minFillTime.Milliseconds() {
		c.metrics.contact.WithLabelValues("too_fast").Inc()
		respond(http.StatusUnprocessableEntity, contactTooFast)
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
	if err := c.deliver(r.Context(), id, in); err != nil {
		c.log.Error("contact delivery failed", "id", id, "err", err)
		c.metrics.contact.WithLabelValues("delivery_failed").Inc()
		respond(http.StatusServiceUnavailable, contactFailed)
		return
	}
	c.log.Info("contact message sent", "id", id)
	c.metrics.contact.WithLabelValues("sent").Inc()
	respond(http.StatusOK, contactSent)
}

// contactPage answers a plain form post that wasn't sent: the form from src/components/Contact.astro, filled in as the
// visitor left it, under the reason. Its look comes from src/styles/global.css. The alert takes the focus, because a
// screen reader doesn't reliably announce an alert that is already there when a page loads.
var contactPage = template.Must(template.New("contact").Parse(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Your message didn't send, Nick Davenock</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    {{.Styles}}
  </head>
  <body>
    <main id="main">
      <section aria-labelledby="contact-title">
        <div class="wrap">
          <h1 id="contact-title" style="font-size: var(--step-3); letter-spacing: -0.03em; margin-bottom: var(--space-l)">Tell me about the role, or the problem</h1>
          <form class="form" method="post" action="/api/contact" novalidate>
            <p class="full status" role="alert" data-kind="error" tabindex="-1" autofocus>{{.Problem}} {{.Instead}}<a href="mailto:{{.Email}}">{{.Email}}</a>.</p>
            <div class="field">
              <label for="c-name">Your name</label>
              <input id="c-name" name="name" autocomplete="name" required maxlength="120" value="{{.In.Name}}">
            </div>
            <div class="field">
              <label for="c-email">Your email</label>
              <input id="c-email" name="email" type="email" autocomplete="email" required maxlength="254" value="{{.In.Email}}">
            </div>
            <div class="field full">
              <label for="c-message">Message</label>
              <textarea id="c-message" name="message" rows="6" required minlength="10" maxlength="4000">{{.In.Message}}</textarea>
            </div>
            <div class="trap" aria-hidden="true">
              <label for="c-website">Leave this empty</label>
              <input id="c-website" name="website" tabindex="-1" autocomplete="off">
            </div>
            {{if .In.Started}}<input type="hidden" name="started" value="{{.In.Started}}">{{end}}
            <div class="full submit">
              <button class="button primary" type="submit">Send message</button>
              <a class="tap" href="/">Back to the home page</a>
            </div>
          </form>
        </div>
      </section>
    </main>
  </body>
</html>
`))

func (c *contactRelay) writeFormPage(w http.ResponseWriter, status int, problem string, in contactInput) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, no-transform") // it holds what the visitor wrote, and an address (no-transform: see static.go)
	w.WriteHeader(status)
	_ = contactPage.Execute(w, struct {
		Styles                  template.HTML
		Problem, Instead, Email string
		In                      contactInput
	}{c.styles, problem, contactInstead, contactEmail, in})
}

var styleElement = regexp.MustCompile(`(?s)<style[^>]*>.*?</style>`)

// siteStyles returns the shared styles and fonts from the built /sent/ page. The build inlines its stylesheet in each
// page (astro.config.mjs), so there is no file to link to.
func siteStyles(s *staticSite) template.HTML {
	page := s.resolve("/sent/")
	if page == nil {
		return ""
	}
	return template.HTML(bytes.Join(styleElement.FindAll(page.raw, -1), nil))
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
