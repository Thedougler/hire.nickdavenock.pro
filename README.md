# portfolio

Nick Davenock's portfolio site, [hire.nickdavenock.pro](https://hire.nickdavenock.pro): one fast, accessible page
served from his homelab's Kubernetes cluster.

## What's in it

- **Site** (`src/`): Astro, static, mobile first. Each interactive section loads its own small script.
  - The hero draws the path each visit took (`/api/trace`): the Cloudflare location, the tunnel, the gateway and the
    pod that answered, as an accessible tab list that lights up hop by hop.
  - The homelab section shows live reliability figures (`/api/live`): 7-day uptime, machines up, response time,
    deploys, CI jobs and merged pull requests.
  - "Ask about my homelab" answers from public-safe write-ups (`src/data/knowledge.ts`) and the cluster's live public
    figures. Keyword search works at once; an embedding model (`Xenova/bge-small-en-v1.5`) loads by itself near the
    section and finds answers by meaning, in the browser through Transformers.js.
  - In progress, behind the `llm` feature flag: a language model (Qwen3.5 0.8B) that runs on the visitor's GPU with
    WebGPU and writes each answer from the passages search found. Open the site with `?llm=on` to try it in your
    browser (remembered there) and `?llm=off` to hide it again; visitors never see it.
  - The contact form sends no email address to the page.
- **Server** (`server/`): Go, a single static binary with the build embedded, serving precompressed files.
  - Listeners: the site on `:8080`; `/healthz` and Prometheus `/metrics` on `:9090`.
  - `/api/live` reads only the approved showcase series from Prometheus, one series per query.
  - `/api/contact` turns a message into a short-lived Alertmanager alert, which homelab-ops routes to Nick's phone.
  - `/api/rum` turns Web Vitals and page views into Prometheus metrics, with no cookies.

## Develop

```sh
mise install          # node and go, pinned in mise.toml
mise run install      # the npm packages
mise run dev          # the site with hot reload (the /api routes need the Go server)
mise run build        # site + server/portfolio
./server/portfolio    # http://localhost:8080
```

## Test

Each check is a `ci:<name>` task in `mise.toml` that lists the files it reads. CI (`.github/workflows/ci.yml`) runs only
the checks a change touches:

```sh
mise run ci           # every check
mise run test         # Vitest and go test -race
mise run e2e          # Playwright at phone and desktop sizes: behaviour, axe accessibility, visual regression
mise run lighthouse   # Lighthouse CI budgets (lighthouserc.cjs)
```

To refresh the visual baselines after an intended change, run the `ci` workflow by hand with **update-snapshots**
ticked. It renders them on the CI runner and pushes them to the branch `update-visual-baselines` for review.

## Ship

`.github/workflows/image.yml` calls homelab-ops' shared `app-image.yml`. It builds the Dockerfile on the cluster's
BuildKit, and the build runs the unit tests and the binary's `-smoke` check before anything is pushed. A push to `main`
publishes a release tag. Flux image automation in homelab-ops then pins its digest and rolls it out
(`clusters/homelab/apps/production/portfolio/`). Each open pull request also gets a preview on the LAN and tailnet.

The internet reaches the site through homelab-ops' Cloudflare Tunnel `***REMOVED***`
(`infrastructure/cloudflare/tunnel.tf`, which also owns the `hire` DNS record); the LAN and the tailnet reach the same
name directly through split DNS. Behind the tunnel every request arrives from the cloudflared pods, so the server reads
the visitor's address from `Cf-Connecting-Ip`.
