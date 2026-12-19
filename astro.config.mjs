// @ts-check
import { defineConfig } from "astro/config";

// A static build: every page is plain HTML and CSS, and script loads only where a section needs it.
// The Go server in server/ embeds dist/ and serves it with precompressed files and long-lived caching.
export default defineConfig({
  site: "https://hire.nickdavenock.pro",
  output: "static",
  build: {
    // The whole stylesheet is small; inlining it removes a render-blocking request.
    inlineStylesheets: "always",
    assets: "_astro",
  },
  compressHTML: true,
  vite: {
    worker: { format: "es" },
    // assetsInlineLimit 0 keeps every script an external file, so the CSP needs no inline-script allowance.
    build: { target: "es2022", assetsInlineLimit: 0 },
  },
});
