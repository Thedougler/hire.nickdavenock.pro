// Facts the page states. Each one is checked against Nick's repositories (Thedougler/homelab-ops at origin/main, and
// the projects it deploys); keep it that way: no employer, date or figure goes here unless a source shows it.
export const person = {
  name: "Nick Davenock",
  role: "Platform, SRE and software engineer",
  github: "https://github.com/Thedougler",
  showcase: "https://mylab.nickdavenock.pro/",
};

export type Project = {
  id: string;
  title: string;
  summary: string;
  detail: string[];
  link?: { href: string; label: string };
  // Hidden projects are kept here, ready, but not shown until their facts are confirmed.
  hidden?: boolean;
};

export const projects: Project[] = [
  {
    id: "snr",
    title: "Fixing a double reboot in Kubernetes self-healing",
    summary:
      "My cluster rebooted a node a second time, right after it had recovered. I traced the cause through the operator's source and took a fix upstream; the maintainer confirmed the bug.",
    detail: [
      "In Self Node Remediation v5.8.0, a control-plane node that had just come back could be fenced again: its peers still saw the old remediation and kept answering that it was unhealthy.",
      "I proposed a fix in pull request #408. The maintainer confirmed the bug and suggested comparing boot IDs instead, so I'm reworking it across three medik8s repositories. Until it ships, my cluster runs v5.8.0 with the fix, built by its own pipeline.",
    ],
    link: { href: "https://github.com/medik8s/self-node-remediation/pull/408", label: "Pull request #408" },
  },
  {
    id: "hob",
    title: "hob, a virtual tabletop your AI agent can drive",
    summary:
      "A self-hosted virtual tabletop and campaign manager. Campaigns are plain Markdown in git, and every action is a typed command that the app, your scripts and your own AI agent share.",
    detail: [
      "Each action is an avtt command with JSON output, a dry run and undo, the same from the app and the command line. hob ships no agent and calls no model: bring Claude Code, Codex or your own.",
      "It is in early development, with 3,700 commits so far: a React Three Fiber client, game systems as TypeScript extensions, and a preview on my cluster sharing a time-sliced GPU, built on my own runners.",
    ],
  },
  {
    id: "showcase",
    title: "A public window into the homelab",
    summary: "A live Grafana dashboard of the whole lab's capacity, health, security and speed, open to anyone without exposing anything else.",
    detail: [
      "It reaches the internet through a Cloudflare Tunnel, so no port is open at home. The same path allowlist is enforced twice, at Cloudflare's edge and in the cluster, so one mistake can't open Grafana, and a policy check limits it to approved aggregate figures.",
    ],
    link: { href: "https://mylab.nickdavenock.pro/", label: "Open the live dashboard" },
  },
  {
    id: "catpcha",
    title: "CATPCHA, a honeypot for AI agents",
    summary: "A cat-ranking puzzle guarding an encrypted note, built to measure how hard an automated client will try to get in.",
    detail: [
      "One Go binary with HTMX, the note sealed with AES-256-GCM, and Prometheus counters for every session and answer. In the cluster it holds no secrets, has no outbound network at all, and scales to zero until someone visits.",
    ],
  },
  {
    id: "luci-theme-forma",
    title: "Forma, a modern theme for OpenWrt",
    summary: "A new theme for LuCI, the web interface of OpenWrt routers. The package and its tests came first; the design system is next.",
    detail: [
      "CI builds it with the OpenWrt SDK and tests it on four disposable routers, one a twin of my own, screenshotting every page at three sizes in light and dark.",
    ],
    link: { href: "https://github.com/Thedougler/luci-theme-forma", label: "Repository on GitHub" },
  },
];

export const capabilities = [
  {
    title: "Kubernetes and GitOps",
    body: "Four bare-metal nodes on K3s, and Git is the only way in. A merge gate lands each pull request once its checks pass, and Flux applies a deploy branch that only moves after CI is green.",
  },
  {
    title: "Safe rollouts",
    body: "Flagger runs each eligible app's update as a canary on live traffic and rolls it back on its own if it fails. A failed deploy reverts the dependency updates behind it.",
  },
  {
    title: "Infrastructure and policy as code",
    body: "Cloudflare, GitHub, the tailnet and ZFS are OpenTofu. Rego and Kyverno policies block unsafe changes, and an end-to-end suite proves them on a throwaway cluster.",
  },
  {
    title: "Observability",
    body: "Prometheus, Loki, Tempo and Grafana. Critical alerts reach my phone at once; warnings wait for one digest, so every buzz needs me.",
  },
  {
    title: "CI on my own hardware",
    body: "One GitHub App hands every queued job to a fresh runner: a one-job pod for Linux, a Windows VM that boots on demand, or my MacBook. Each runner is used once.",
  },
  {
    title: "Self-healing",
    body: "A hardware watchdog resets a frozen node, and a node that stays down for three minutes is fenced while its workloads move. I took a fix for one of its bugs upstream.",
  },
];

// The path this page's request took, drawn live in the hero.
export const requestPath = [
  {
    id: "edge",
    name: "Cloudflare edge",
    body: "Your browser reached the Cloudflare data centre nearest you. My home network's address is never published, and no port is open at home.",
  },
  {
    id: "tunnel",
    name: "Cloudflare Tunnel",
    body: "Two cloudflared pods in the cluster dial out to Cloudflare and hold the connection open. Inside the cluster, the only place they can reach is the gateway.",
  },
  {
    id: "gateway",
    name: "Traefik gateway",
    body: "A Gateway API route sends the request to this site, with a per-visitor rate limit in front of the contact form.",
  },
  {
    id: "pod",
    name: "This site's pod",
    body: "A Go binary holding the whole site in memory, precompressed. Two replicas on different machines, non-root, read-only, and with no route to the internet.",
  },
];

// The path every change to this site takes to production.
export const deliveryPath = [
  { id: "push", name: "git push", body: "A change lands on main, and every open pull request gets its own preview." },
  { id: "runner", name: "Self-hosted runner", body: "A one-job runner pod starts on the cluster, runs the tests, and is thrown away." },
  { id: "buildkit", name: "BuildKit", body: "The cluster's shared BuildKit builds the image, smoke test first. If it fails, nothing ships." },
  { id: "registry", name: "Registry", body: "The image is pushed with an immutable tag, its SBOM and its build provenance." },
  { id: "flux", name: "Flux", body: "Flux opens a pull request pinning the new digest, then rolls it out with no pod unavailable." },
];
