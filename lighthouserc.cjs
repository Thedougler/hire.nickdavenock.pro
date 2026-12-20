// Lighthouse CI budgets, run against the real Go server serving the production build.
module.exports = {
  ci: {
    collect: {
      startServerCommand: "./server/portfolio -addr 127.0.0.1:4173 -admin 127.0.0.1:4174",
      startServerReadyPattern: "listening",
      url: ["http://127.0.0.1:4173/"],
      numberOfRuns: 3,
      settings: { chromeFlags: "--no-sandbox --headless=new" },
    },
    assert: {
      assertions: {
        "categories:performance": ["error", { minScore: 0.95, aggregationMethod: "median-run" }],
        "categories:accessibility": ["error", { minScore: 1 }],
        "categories:best-practices": ["error", { minScore: 0.95 }],
        "categories:seo": ["error", { minScore: 0.95 }],
        "largest-contentful-paint": ["error", { maxNumericValue: 2000, aggregationMethod: "median-run" }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.02 }],
        "total-blocking-time": ["error", { maxNumericValue: 150, aggregationMethod: "median-run" }],
        // The first view must stay small: the embedding model loads only near the Ask section, the language model only
        // when the visitor asks for it.
        "total-byte-weight": ["error", { maxNumericValue: 350000 }],
      },
    },
    upload: { target: "filesystem", outputDir: ".lighthouseci" },
  },
};
