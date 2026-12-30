package main

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

// asset is one file of the build held in memory with its precompressed variants.
type asset struct {
	raw, br, gz []byte
	contentType string
	hash        string
	immutable   bool
}

type staticSite struct {
	files    map[string]*asset
	notFound *asset
}

func loadSite(site fs.FS) (*staticSite, error) {
	s := &staticSite{files: map[string]*asset{}}
	err := fs.WalkDir(site, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(p, ".br") || strings.HasSuffix(p, ".gz") {
			return err
		}
		raw, err := fs.ReadFile(site, p)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(raw)
		a := &asset{
			raw:         raw,
			contentType: contentType(p),
			hash:        hex.EncodeToString(sum[:8]),
			immutable:   strings.HasPrefix(p, "_astro/"),
		}
		a.br, _ = fs.ReadFile(site, p+".br")
		a.gz, _ = fs.ReadFile(site, p+".gz")
		s.files["/"+p] = a
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.notFound = s.files["/404.html"]
	return s, nil
}

func contentType(p string) string {
	switch path.Ext(p) {
	case ".mjs", ".js":
		return "text/javascript; charset=utf-8"
	case ".webmanifest":
		return "application/manifest+json"
	}
	if t := mime.TypeByExtension(path.Ext(p)); t != "" {
		return t
	}
	return "application/octet-stream"
}

// resolve maps a URL path to a file: "/" and "/x/" to their index.html, "/x" to "/x/index.html" when that exists.
func (s *staticSite) resolve(urlPath string) *asset {
	clean := path.Clean("/" + urlPath)
	if a, ok := s.files[clean]; ok && clean != "/" {
		return a
	}
	if a, ok := s.files[strings.TrimSuffix(clean, "/")+"/index.html"]; ok {
		return a
	}
	return nil
}

func (s *staticSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	a, status := s.resolve(r.URL.Path), http.StatusOK
	if a == nil {
		a, status = s.notFound, http.StatusNotFound
		if a == nil {
			http.NotFound(w, r)
			return
		}
	}
	h := w.Header()
	h.Set("Content-Type", a.contentType)
	h.Set("Vary", "Accept-Encoding")
	switch {
	case status != http.StatusOK:
		h.Set("Cache-Control", "no-store")
	case a.immutable:
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	case strings.HasPrefix(a.contentType, "text/html"):
		// no-transform keeps Cloudflare's Email Address Obfuscation, which is on for this zone, out of the page. It would
		// replace the address with "[email protected]" until a script decodes it, so not at all without JavaScript.
		// Cloudflare docs: waf/tools/scrape-shield/email-address-obfuscation, "Troubleshoot"
		//
		// stale-if-error lets Cloudflare show its copy for a week when the homelab doesn't answer; must-revalidate would
		// forbid that. No stale-while-revalidate: an old page can name _astro/ files that a new pod no longer has.
		// Cloudflare docs: cache/guides/invalidate-cache, "Stale content during revalidation"
		h.Set("Cache-Control", "public, max-age=0, stale-if-error=604800, no-transform")
	default:
		h.Set("Cache-Control", "public, max-age=3600")
	}
	body, suffix := a.raw, ""
	switch enc := r.Header.Get("Accept-Encoding"); {
	case a.br != nil && acceptsEncoding(enc, "br"):
		h.Set("Content-Encoding", "br")
		body, suffix = a.br, "-br"
	case a.gz != nil && acceptsEncoding(enc, "gzip"):
		h.Set("Content-Encoding", "gzip")
		body, suffix = a.gz, "-gzip"
	}
	// A strong ETag names exact bytes, so each encoding has its own (RFC 9110, 8.8.3).
	etag := `"` + a.hash + suffix + `"`
	h.Set("ETag", etag)
	if status == http.StatusOK && matchesETag(r.Header.Values("If-None-Match"), etag) {
		h.Del("Content-Encoding") // it describes a body, and a 304 has none (RFC 9110, 15.4.5)
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Length", itoa(len(body)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

// matchesETag reports whether If-None-Match names the ETag, by weak comparison (RFC 9110, 13.1.2). Cloudflare gives out a
// weak tag when it changed the encoding. Splitting at commas is safe, because this server's own tags have none.
// Cloudflare docs: cache/reference/etag-headers, "Strong ETags"
func matchesETag(ifNoneMatch []string, etag string) bool {
	for _, line := range ifNoneMatch {
		for tag := range strings.SplitSeq(line, ",") {
			tag = strings.TrimSpace(tag)
			if tag == "*" || strings.TrimPrefix(tag, "W/") == etag {
				return true
			}
		}
	}
	return false
}

// acceptsEncoding reports whether an Accept-Encoding header allows the coding (q=0 refuses it).
func acceptsEncoding(header, coding string) bool {
	for _, part := range strings.Split(header, ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(name), coding) {
			continue
		}
		params = strings.ReplaceAll(params, " ", "")
		return params != "q=0" && params != "q=0.0" && params != "q=0.00" && params != "q=0.000"
	}
	return false
}
