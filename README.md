# portfolio

Nick Davenock's portfolio site, [hire.nickdavenock.pro](https://hire.nickdavenock.pro): one fast, accessible page
served from his homelab's Kubernetes cluster.

## What's in it

- **Site** (`src/`): a static, mobile-first Astro site. Each interactive section loads its own small script.
  - The hero says who Nick is, the role he wants, where and when he can work, and one result. Beside it are three live
    figures and how long his servers took to answer. The homelab section draws the path the visit took
    (`/api/trace`), from the Cloudflare data centre to the pod. It's an accessible tab list that lights up hop by hop.
  - The projects section has four case studies and two smaller contributions, written in `src/data/site.ts` and readable
    without JavaScript. GitHub (`/api/github`) adds each featured pull request's state, the pinned repositories and other
    recent pull requests.
  - The live figures (`/api/live`) are the average share of service checks that passed over 7 days, machines up, merged
    pull requests, response time, deploys and CI jobs. The first three are in the hero.
  - The section "I put AI to work, and I know when not to" quotes the cluster's live public figures (`/api/live`) and Nick's GitHub
    (`/api/github`) word for word. Keyword search works at once. It also answers what a recruiter asks
    first, from `src/data/site.ts`. An embedding model (`Xenova/bge-small-en-v1.5`) adds semantic search, in the browser
    through Transformers.js. It loads when no keyword matches a question, or when the visitor turns it on.
  - Where the browser has WebGPU, a language model (`Qwen3.5 0.8B`) can write the answer on the visitor's GPU from the
    passages search found, which is retrieval-augmented generation (RAG). It downloads only when the visitor presses its
    button.
  - The `cluster-llm` feature flag turns on a language model on the cluster (`/api/chat`). `/api/flags` reports it as
    `clusterLlm`, true only while the flag is on and the model answers. Open the site with `?preview=on` to become a
    preview visitor, who can get flagged features before everyone else (remembered in that browser), and
    `?preview=off` to stop.
  - The contact form never sends Nick's email address to the page.
- **Server** (`server/`): a static Go binary with the build embedded, which serves precompressed files.
  - It serves the site on `:8080`, and `/healthz` and Prometheus `/metrics` on `:9090`.
  - `/api/live` reads only the approved showcase series from Prometheus, one series per query.
  - `/api/contact` turns a message into a short-lived Alertmanager alert, which homelab-ops routes to Nick's phone.
  - `/api/rum` turns Web Vitals and page views into Prometheus metrics, with no cookies.

## Develop

```sh
mise run setup        # node, go, the packages, Chromium and agent skills
mise run dev          # the site with hot reload (the /api routes need the Go server)
mise run build        # site + server/portfolio
mise run og-image     # redraw public/og.png, a shared link's preview, after changing the hero's facts
./server/portfolio    # http://localhost:8080
```

## Test

Each check is a `ci:<name>` task in `mise.toml`, and CI (`.forgejo/workflows/ci.yml`) runs all of them. The browser tests
have a workflow of their own, `e2e.yml`, which runs when a change can affect them and keeps the report of a failed run for
2 days:

```sh
mise run fmt          # fix the formatting, which ci:format checks
mise run ci           # every check but the browser tests
mise run test         # Vitest and go test -race
mise run e2e          # Playwright at phone and desktop sizes: behaviour, axe accessibility, visual regression
mise run lighthouse   # Lighthouse budgets (lighthouserc.cjs), by hand only
```

To refresh the visual baselines after an intended change, run the `baselines` workflow by hand. It renders them on the CI
runner and pushes them to the branch `update-visual-baselines` for review.

## Deploy

A push to `main` starts the workflow `portfolio.yml` of
[`Thedougler/image-builds`](https://git.nickdavenock.pro/Thedougler/image-builds). It builds the Dockerfile on the cluster's
BuildKit, and the build runs the unit tests and the binary's smoke test (`-smoke`) before anything is pushed. Then it
publishes a release tag. Flux image automation in homelab-ops pins its digest and rolls it out. Each open pull request that
changes the image also gets a preview on the LAN and tailnet, which the same workflow builds.

The image is `gcr.io/distroless/static-debian13:nonroot` plus the binary. The base brings the CA certificates that the
server's HTTPS calls to GitHub and Context7 need, and Renovate updates its digest.

Requests from the internet come through a Cloudflare Tunnel. On the LAN and the tailnet, split DNS points the same name
directly at the cluster. Behind the tunnel every request arrives from the cloudflared pods. The server reads the
visitor's address from `Cf-Connecting-Ip`.
