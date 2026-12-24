// Lighthouse CI budgets, run against the real Go server serving the production build.
//
// Every budget is on what the code determines, not on how much CPU this runner got. The performance score, Total
// Blocking Time and Largest Contentful Paint are main-thread wall-clock times, simulated from the tasks Chrome
// observed, so they follow the runner node's load: the same commit's lighthouse job passed on one node and failed on
// another (TBT 306 ms against 150, CI runs 50893973839 and 50895463319), and on k3s-***REMOVED*** 38 of 51 runs failed
// against 1 of 45 elsewhere. What the initial page load makes the main thread do is the script it loads, so the
// script and the bytes it costs are budgeted instead.
module.exports = {
  ci: {
    collect: {
      startServerCommand: "./server/portfolio -addr 127.0.0.1:4173 -admin 127.0.0.1:4174",
      startServerReadyPattern: "listening",
      url: ["http://127.0.0.1:4173/"],
      numberOfRuns: 1,
      settings: { chromeFlags: "--no-sandbox --headless=new" },
    },
    assert: {
      assertions: {
        "categories:accessibility": ["error", { minScore: 1 }],
        "categories:best-practices": ["error", { minScore: 0.95 }],
        "categories:seo": ["error", { minScore: 0.95 }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.02 }],
        // The initial page load must stay small: the embedding model is lazy-loaded near the AI section, the language
        // model only when the visitor asks for it.
        "total-byte-weight": ["error", { maxNumericValue: 350000 }],
        // The script the initial page load runs, the main thread's work (23.8 kB in 10 requests on 2026-12-22).
        "resource-summary:script:size": ["error", { maxNumericValue: 40000 }],
      },
    },
    upload: { target: "filesystem", outputDir: ".lighthouseci" },
  },
};
