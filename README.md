# portfolio

Nick Davenock's portfolio site, [hire.nickdavenock.pro](https://hire.nickdavenock.pro): one fast, accessible page
served from his homelab's Kubernetes cluster.

## What's in it

- **Site** (`src/`): a static, mobile-first Astro site. Each interactive section loads its own small script.
  - The hero says who Nick is, the role he wants, where and when he can work, and what he does for an employer. Beside it
    is the page's one live figure (`/api/live`): the average share of health checks that passed over 7 days.
  - The projects section tells three short stories, written in `src/data/site.ts` for a reader who isn't technical.
    Where a story is technical, an engineer can open its source and how Nick did it.
  - "What I can do" says in plain words what the homelab shows an employer. Then it lists Nick's skills, each with the
    tools behind it, and links to the public dashboard.
  - "How I work" says how Nick learned, how he works with people and problems, and which jobs he gives to ordinary code,
    to AI and to himself.
  - "Quick answers" has the four questions that an employer asks first, answered in plain text from `src/data/site.ts`.
  - The hero and the contact section show `hire@nickdavenock.pro`, and so does each error about a message that didn't send.
    The inbox that it forwards to never appears on the page or in this repository.
  - Both sections also link to Nick's résumé, a one-page PDF. `scripts/resume.mjs` prints it from `src/data/site.ts`, so it
    says what the page says.
- **Server** (`server/`): a static Go binary with the build embedded, which serves precompressed files.
  - It serves the site on `:8080`, and `/healthz` and Prometheus `/metrics` on `:9090`.
  - `/api/live` answers with the page's one live figure, from an approved showcase series in Prometheus.
  - `/api/contact` turns a message into short-lived Alertmanager alerts, which homelab-ops routes to Nick's phone.
  - `/api/rum` turns Web Vitals and page views into Prometheus metrics, with no cookies.

## Public mirror

Nick develops this project in a private repository, and publishes its source for review in a read-only mirror on GitHub,
[`Thedougler/hire.nickdavenock.pro`](https://github.com/Thedougler/hire.nickdavenock.pro). © Nick Davenock, all rights
reserved.

Each commit message on the mirror has a `Private-Commit:` line with the private commit that it came from. To build the site
from the mirror, run `npm ci && npm run build`. The other commands in this README are for the private repository, because
the mirror has no CI workflows or agent files, and only some of the tasks and scripts.

## Develop

```sh
mise run setup        # node, go, the packages, Chromium and agent skills
mise run dev          # the site with hot reload (the /api routes need the Go server)
mise run build        # site + server/portfolio
mise run og-image     # redraw public/og.png, a shared link's preview, after changing the hero's facts
mise run resume       # print the résumé again, after changing anything it shows
./server/portfolio    # http://localhost:8080
```

## Test

Each check is a `ci:<name>` task in `mise.toml`, and CI (`.forgejo/workflows/ci.yml`) runs those that a change touches. The
browser tests have a workflow of their own, `e2e.yml`. It runs them when a file they read changes, unless they passed with
the same files. The report of a failed run stays for 2 days:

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

The image is `gcr.io/distroless/static-debian13:nonroot` plus the binary. Renovate updates the base's digest.

Requests from the internet come through a Cloudflare Tunnel. On the LAN and the tailnet, split DNS points the same name
directly at the cluster. Behind the tunnel every request arrives from the cloudflared pods. The server reads the
visitor's address from `Cf-Connecting-Ip`.
