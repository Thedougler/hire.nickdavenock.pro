package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Nick's GitHub, read from the GraphQL API at most once an hour: his contribution totals, his own and hobvtt's
// active repositories, his pinned ones, his recent pull requests to other people's public projects and the two the
// page's case studies feature, by number. The page and the cluster model both read it, so what they say about his work
// comes from GitHub rather than a hand-kept list.
//
// The token can see private repositories. Of those only the name, description, language and last push leave this
// file: never a link, and never anything read from the README, so a private project is named but never described
// beyond what its own description says.
//
// The featured pull requests are the ones in src/data/site.ts. They have their own aliased lookups, because newer pull
// requests push them out of the recent ones and a closed one never is among them.
// Context7: /github/docs, "GraphQL aliases"
const githubQuery = `query {
  user(login: "Thedougler") {
    contributionsCollection {
      contributionCalendar { totalContributions }
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
    }
    repositories(first: 100, ownerAffiliations: [OWNER], isFork: false, isArchived: false, orderBy: {field: PUSHED_AT, direction: DESC}) {
      nodes { ...repo }
    }
    pinnedItems(first: 6, types: [REPOSITORY]) {
      nodes { ... on Repository { ...repo } }
    }
    pullRequests(first: 20, orderBy: {field: CREATED_AT, direction: DESC}, states: [OPEN, MERGED]) {
      nodes { ...pull }
    }
  }
  organization(login: "hobvtt") {
    repositories(first: 100, isFork: false, isArchived: false, orderBy: {field: PUSHED_AT, direction: DESC}) {
      nodes { ...repo }
    }
  }
  featuredReboot: repository(owner: "medik8s", name: "self-node-remediation") {
    pullRequest(number: 408) { ...pull }
  }
  featuredOwners: repository(owner: "FairwindsOps", name: "controller-utils") {
    pullRequest(number: 134) { ...pull }
  }
}
fragment pull on PullRequest {
  title url state createdAt mergedAt
  repository { nameWithOwner isPrivate owner { login } stargazerCount }
}
fragment repo on Repository {
  owner { login }
  name
  description
  primaryLanguage { name }
  pushedAt
  isPrivate
  url
  readme: object(expression: "HEAD:README.md") { ... on Blob { text } }
}`

const (
	maxSummary  = 600 // characters of a README's first paragraph
	maxUpstream = 6   // recent pull requests to other people's projects, before the featured ones
)

type githubContributions struct {
	Total        int `json:"total"`
	Commits      int `json:"commits"`
	PullRequests int `json:"pullRequests"`
	Issues       int `json:"issues"`
}

type githubRepo struct {
	Owner       string    `json:"owner"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Language    *string   `json:"language"`
	PushedAt    time.Time `json:"pushedAt"`
	Private     bool      `json:"private"`
	URL         string    `json:"url,omitempty"`
	Summary     string    `json:"summary,omitempty"`
}

// githubPull is a pull request to someone else's public project: the upstream work that shows a bug followed past
// Nick's own code.
type githubPull struct {
	Repo      string     `json:"repo"`
	Title     string     `json:"title"`
	URL       string     `json:"url"`
	State     string     `json:"state"`
	CreatedAt time.Time  `json:"createdAt"`
	MergedAt  *time.Time `json:"mergedAt"`
	Stars     int        `json:"stars"`
}

// githubFacts is one refresh's answer. It is never changed after it is built, so readers share it without copying.
type githubFacts struct {
	At            string              `json:"at"`
	Contributions githubContributions `json:"contributions"`
	Repositories  []githubRepo        `json:"repositories"`
	Pinned        []githubRepo        `json:"pinned"`
	Upstream      []githubPull        `json:"upstream"`
	note          string              // the repositories and upstream work as prompt lines, built once per refresh
}

// ownOwners are the accounts whose repositories are Nick's own work, not upstream.
var ownOwners = map[string]bool{"Thedougler": true, "hobvtt": true}

type githubCache struct {
	url       string
	token     string
	tokenFile string // read in place of token, when set
	ttl       time.Duration
	client    *http.Client
	now       func() time.Time

	mu      sync.Mutex
	at      time.Time
	facts   *githubFacts
	pending chan struct{}
}

func newGitHub(token, tokenFile string, ttl time.Duration) *githubCache {
	return &githubCache{
		url:       "https://api.github.com/graphql",
		token:     token,
		tokenFile: tokenFile,
		ttl:       ttl,
		client:    &http.Client{Timeout: 8 * time.Second},
		now:       time.Now,
	}
}

var errGitHubDisabled = errors.New("github facts disabled")

// currentToken is the token to ask GitHub with now. Production's expires after an hour and is replaced in its file
// (homelab-ops, docs/services/portfolio.md), so the file is read each time rather than once at start.
func (g *githubCache) currentToken() (string, error) {
	token := g.token
	if g.tokenFile != "" {
		b, err := os.ReadFile(g.tokenFile)
		if err != nil {
			return "", fmt.Errorf("github token: %w", err)
		}
		token = strings.TrimSpace(string(b))
	}
	if token == "" {
		return "", errGitHubDisabled
	}
	return token, nil
}

// get returns the cached facts, refreshing them when older than the TTL; one refresh runs at a time, and a failed
// refresh keeps the last answer.
func (g *githubCache) get(ctx context.Context) (*githubFacts, error) {
	g.mu.Lock()
	if g.facts != nil && g.now().Sub(g.at) < g.ttl {
		facts := g.facts
		g.mu.Unlock()
		return facts, nil
	}
	if g.pending != nil {
		wait := g.pending
		g.mu.Unlock()
		select {
		case <-wait:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		return g.get(ctx)
	}
	g.pending = make(chan struct{})
	g.mu.Unlock()

	facts, err := g.fetch(ctx)

	g.mu.Lock()
	defer g.mu.Unlock()
	close(g.pending)
	g.pending = nil
	if err == nil {
		g.facts = facts
	}
	// A failure keeps the last answer but still waits a TTL before trying again, so a GitHub outage costs one
	// request an hour rather than one per visitor.
	g.at = g.now()
	if g.facts == nil {
		return nil, err
	}
	return g.facts, nil
}

type graphqlRepo struct {
	Owner struct {
		Login string `json:"login"`
	} `json:"owner"`
	Name            string `json:"name"`
	Description     string `json:"description"`
	PrimaryLanguage *struct {
		Name string `json:"name"`
	} `json:"primaryLanguage"`
	PushedAt  time.Time `json:"pushedAt"`
	IsPrivate bool      `json:"isPrivate"`
	URL       string    `json:"url"`
	Readme    *struct {
		Text string `json:"text"`
	} `json:"readme"`
}

type graphqlRepos struct {
	Nodes []graphqlRepo `json:"nodes"`
}

type graphqlPull struct {
	Title      string     `json:"title"`
	URL        string     `json:"url"`
	State      string     `json:"state"`
	CreatedAt  time.Time  `json:"createdAt"`
	MergedAt   *time.Time `json:"mergedAt"`
	Repository struct {
		NameWithOwner string `json:"nameWithOwner"`
		IsPrivate     bool   `json:"isPrivate"`
		Owner         struct {
			Login string `json:"login"`
		} `json:"owner"`
		StargazerCount int `json:"stargazerCount"`
	} `json:"repository"`
}

// graphqlFeatured is one featured pull request's lookup. GitHub answers null, beside an error, for one it can't find.
type graphqlFeatured struct {
	PullRequest *graphqlPull `json:"pullRequest"`
}

type graphqlResponse struct {
	Data struct {
		User *struct {
			ContributionsCollection struct {
				ContributionCalendar struct {
					TotalContributions int `json:"totalContributions"`
				} `json:"contributionCalendar"`
				TotalCommitContributions      int `json:"totalCommitContributions"`
				TotalPullRequestContributions int `json:"totalPullRequestContributions"`
				TotalIssueContributions       int `json:"totalIssueContributions"`
			} `json:"contributionsCollection"`
			Repositories graphqlRepos `json:"repositories"`
			PinnedItems  graphqlRepos `json:"pinnedItems"`
			PullRequests struct {
				Nodes []graphqlPull `json:"nodes"`
			} `json:"pullRequests"`
		} `json:"user"`
		Organization *struct {
			Repositories graphqlRepos `json:"repositories"`
		} `json:"organization"`
		FeaturedReboot *graphqlFeatured `json:"featuredReboot"`
		FeaturedOwners *graphqlFeatured `json:"featuredOwners"`
	} `json:"data"`
	Errors []struct {
		Message string `json:"message"`
	} `json:"errors"`
}

func (g *githubCache) fetch(ctx context.Context) (*githubFacts, error) {
	token, err := g.currentToken()
	if err != nil {
		return nil, err
	}
	body, _ := json.Marshal(map[string]string{"query": githubQuery})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.url, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "bearer "+token)
	res, err := g.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("github: %s", res.Status)
	}
	var out graphqlResponse
	if err := json.NewDecoder(http.MaxBytesReader(nil, res.Body, 4<<20)).Decode(&out); err != nil {
		return nil, err
	}
	user := out.Data.User
	if user == nil {
		if len(out.Errors) > 0 {
			return nil, fmt.Errorf("github: %s", out.Errors[0].Message)
		}
		return nil, errors.New("github: no user in the answer")
	}

	cc := user.ContributionsCollection
	facts := &githubFacts{
		At: g.now().UTC().Format(time.RFC3339),
		Contributions: githubContributions{
			Total:        cc.ContributionCalendar.TotalContributions,
			Commits:      cc.TotalCommitContributions,
			PullRequests: cc.TotalPullRequestContributions,
			Issues:       cc.TotalIssueContributions,
		},
		Repositories: make([]githubRepo, 0, len(user.Repositories.Nodes)),
		Pinned:       make([]githubRepo, 0, len(user.PinnedItems.Nodes)),
		Upstream:     make([]githubPull, 0, maxUpstream+2),
	}
	for _, n := range user.Repositories.Nodes {
		facts.Repositories = append(facts.Repositories, publicFacts(n))
	}
	if org := out.Data.Organization; org != nil {
		for _, n := range org.Repositories.Nodes {
			facts.Repositories = append(facts.Repositories, publicFacts(n))
		}
	}
	sort.SliceStable(facts.Repositories, func(i, j int) bool {
		return facts.Repositories[i].PushedAt.After(facts.Repositories[j].PushedAt)
	})
	for _, n := range user.PinnedItems.Nodes {
		if !n.IsPrivate {
			facts.Pinned = append(facts.Pinned, publicFacts(n))
		}
	}
	sort.SliceStable(user.PullRequests.Nodes, func(i, j int) bool {
		return user.PullRequests.Nodes[i].CreatedAt.After(user.PullRequests.Nodes[j].CreatedAt)
	})
	for _, p := range user.PullRequests.Nodes {
		if len(facts.Upstream) == maxUpstream {
			break
		}
		if isUpstream(p) {
			facts.Upstream = append(facts.Upstream, publicPull(p))
		}
	}
	for _, f := range []*graphqlFeatured{out.Data.FeaturedReboot, out.Data.FeaturedOwners} {
		if f == nil || f.PullRequest == nil || !isUpstream(*f.PullRequest) {
			continue
		}
		pull := publicPull(*f.PullRequest)
		if !slices.ContainsFunc(facts.Upstream, func(p githubPull) bool { return p.URL == pull.URL }) {
			facts.Upstream = append(facts.Upstream, pull)
		}
	}
	facts.note = repositoriesNote(facts.Repositories, facts.Upstream)
	return facts, nil
}

// isUpstream says whether a pull request went to someone else's public project; no other leaves GitHub's answer.
func isUpstream(p graphqlPull) bool {
	return !p.Repository.IsPrivate && !ownOwners[p.Repository.Owner.Login]
}

func publicPull(p graphqlPull) githubPull {
	pull := githubPull{
		Repo:      p.Repository.NameWithOwner,
		Title:     p.Title,
		URL:       p.URL,
		State:     p.State,
		CreatedAt: p.CreatedAt.UTC(),
		Stars:     p.Repository.StargazerCount,
	}
	if p.MergedAt != nil {
		merged := p.MergedAt.UTC()
		pull.MergedAt = &merged
	}
	return pull
}

// publicFacts is the only way a repository leaves GitHub's answer: a private one keeps its name, description,
// language and last push, and nothing else.
func publicFacts(n graphqlRepo) githubRepo {
	r := githubRepo{
		Owner:       n.Owner.Login,
		Name:        n.Name,
		Description: n.Description,
		PushedAt:    n.PushedAt.UTC(),
		Private:     n.IsPrivate,
	}
	if n.PrimaryLanguage != nil {
		r.Language = &n.PrimaryLanguage.Name
	}
	if !n.IsPrivate {
		r.URL = n.URL
		if n.Readme != nil {
			r.Summary = readmeSummary(n.Readme.Text)
		}
	}
	return r
}

// repositoriesNote lists the repositories and upstream pull requests for the cluster model's prompt, one line each.
func repositoriesNote(repos []githubRepo, upstream []githubPull) string {
	var b strings.Builder
	for _, r := range repos {
		fmt.Fprintf(&b, "- %s/%s", r.Owner, r.Name)
		if r.Language != nil {
			fmt.Fprintf(&b, " (%s)", *r.Language)
		}
		b.WriteString(": ")
		b.WriteString(r.Description)
		if r.Summary != "" {
			b.WriteString(" ")
			b.WriteString(r.Summary)
		}
		b.WriteString("\n")
	}
	for _, p := range upstream {
		fmt.Fprintf(&b, "- upstream: %s pull request %q (%s)\n", p.Repo, p.Title, p.State)
	}
	return b.String()
}

var (
	mdImage    = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	mdLink     = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`)
	mdRefLink  = regexp.MustCompile(`\[([^\]]+)\]\[[^\]]*\]`)
	mdAutoLink = regexp.MustCompile(`<(https?://[^>\s]+)>`)
	mdTag      = regexp.MustCompile(`<[^>]+>`)
	mdCode     = regexp.MustCompile("`([^`]+)`")
	mdStrong   = regexp.MustCompile(`\*\*([^*]+)\*\*|__([^_]+)__`)
	mdEmph     = regexp.MustCompile(`\*([^*\s][^*]*)\*|\b_([^_]+)_\b`)
	mdRule     = regexp.MustCompile(`^(?:[-=*_]\s*){3,}$|^=+$|^-+$`)
	mdList     = regexp.MustCompile(`^(?:[-*+]|\d+[.)])\s`)
)

// readmeSummary is a README's first paragraph of prose as plain text: headings, badges, images, HTML, code, lists
// and tables are skipped, Markdown links and emphasis become their text, and the result is capped at maxSummary
// characters on a word boundary. It is empty when the README has no such paragraph.
func readmeSummary(md string) string {
	var para []string
	fenced := false
	for _, raw := range strings.Split(md, "\n") {
		line := strings.TrimSpace(raw)
		if strings.HasPrefix(line, "```") || strings.HasPrefix(line, "~~~") {
			fenced = !fenced
			if len(para) > 0 {
				break
			}
			continue
		}
		if fenced {
			continue
		}
		if mdRule.MatchString(line) && len(para) > 0 && (line[0] == '=' || line[0] == '-') {
			para = para[:0] // the paragraph was a setext heading
			continue
		}
		prose := line != "" && !strings.HasPrefix(line, "#") && !strings.HasPrefix(line, "<") &&
			!strings.HasPrefix(line, "![") && !strings.HasPrefix(line, "[![") && !strings.HasPrefix(line, "|") &&
			!strings.HasPrefix(line, ">") && !mdRule.MatchString(line) && !mdList.MatchString(line)
		if prose {
			para = append(para, line)
			continue
		}
		if len(para) > 0 {
			break
		}
	}
	if len(para) == 0 {
		return ""
	}
	s := strings.Join(para, " ")
	s = mdImage.ReplaceAllString(s, "")
	s = mdLink.ReplaceAllString(s, "$1")
	s = mdRefLink.ReplaceAllString(s, "$1")
	s = mdAutoLink.ReplaceAllString(s, "$1")
	s = mdTag.ReplaceAllString(s, "")
	s = mdCode.ReplaceAllString(s, "$1")
	s = mdStrong.ReplaceAllString(s, "$1$2")
	s = mdEmph.ReplaceAllString(s, "$1$2")
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= maxSummary {
		return s
	}
	return cutRunes(s, maxSummary-1, " ") + "…"
}

// cutRunes returns at most n characters of s, cut back to the last sep inside them when there is one.
func cutRunes(s string, n int, sep string) string {
	count := 0
	for i := range s {
		if count == n {
			s = s[:i]
			if j := strings.LastIndex(s, sep); j > 0 {
				s = s[:j]
			}
			return strings.TrimRight(s, " ,;:")
		}
		count++
	}
	return s
}

func (a *app) handleGitHub(w http.ResponseWriter, r *http.Request) {
	facts, err := a.github.get(r.Context())
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"message": "GitHub figures are unavailable right now."})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, facts)
}
