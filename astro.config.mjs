// @ts-check
import { defineConfig } from "astro/config";

// A static build: every page is plain HTML and CSS, and script loads only where a section needs it.
// The Go server in server/ embeds dist/ and serves it with precompressed files and long-lived caching.
// Every option the built page depends on is set here, even at its default, so an Astro or Vite upgrade that changes a
// default can't change the output.
export default defineConfig({
  site: "https://hire.nickdavenock.pro",
  base: "/",
  output: "static",
  publicDir: "./public",
  // package.json's build script and mise.toml's build task read dist/.
  outDir: "./dist",
  // Each page is <path>/index.html, which the Go server and the canonical links (/sent/) expect.
  trailingSlash: "ignore",
  build: {
    format: "directory",
    // The whole stylesheet is small; inlining it removes a render-blocking request.
    inlineStylesheets: "always",
    assets: "_astro",
  },
  // prettier.config.mjs repeats it as astroCompressHTML: change them together.
  compressHTML: true,
  // How a component's styles are scoped decides their specificity against global.css.
  scopedStyleStrategy: "attribute",
  // No link prefetching script.
  prefetch: false,
  // The Go server sends the CSP header; Astro adds no CSP <meta>.
  security: { csp: false },
  vite: {
    worker: { format: "es" },
    // assetsInlineLimit 0 keeps every script an external file, so the CSP needs no inline-script allowance.
    build: {
      target: "es2022",
      assetsInlineLimit: 0,
      minify: "oxc",
      cssMinify: "lightningcss",
      cssCodeSplit: true,
      sourcemap: false,
    },
  },
});
