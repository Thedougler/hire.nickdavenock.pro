// Facts the page states. Each one is checked against Nick's repositories (Thedougler/homelab-ops and the projects it
// deploys); keep it that way: no employer, date or figure goes here unless a source shows it.
export const person = {
  name: "Nick Davenock",
  role: "Platform and SRE engineer",
  github: "https://github.com/Thedougler",
  githubHandle: "Thedougler",
  showcase: "https://mylab.nickdavenock.pro/",
};

export type Project = {
  id: string;
  title: string;
  kind: string;
  summary: string;
  detail: string[];
  stack: string[];
  link?: { href: string; label: string };
  // Hidden projects are kept here, ready, but not shown until their facts are confirmed.
  hidden?: boolean;
};

export const projects: Project[] = [
  {
    id: "snr",
    title: "A fix for Kubernetes node self-healing",
    kind: "Upstream contribution, in review",
    summary:
      "My cluster rebooted a node a second time right after it had recovered. I traced why through the operator's source and proposed the fix upstream.",
    detail: [
      "Medik8s Self Node Remediation resets a frozen node so its pods and volumes move elsewhere. In v5.8.0 a recovered control-plane node could be reset again, because its peers still saw a remediation that was only waiting to be cleaned up.",
      "I matched the cluster's logs to the exact lines in the operator, the Linux watchdog driver and the reboot path, wrote it up, and opened medik8s/self-node-remediation#408. My cluster runs the patched build while the maintainers review it.",
    ],
    stack: ["Go", "Kubernetes operators", "Linux watchdogs", "Root-cause analysis"],
    link: { href: "https://github.com/medik8s/self-node-remediation/pull/408", label: "Pull request #408" },
  },
  {
    id: "avtt",
    title: "avtt, a virtual tabletop that agents can drive",
    kind: "Open-source project",
    summary:
      "A self-hostable virtual tabletop for tabletop role-playing games, built so the game master's own AI agent can set up the world from a conversation.",
    detail: [
      "Campaign content lives as plain Markdown files, and agents work through a command-line interface with a small, extensible core. The player view is meant to run smoothly on a low-power mini PC driving two 4K screens.",
      "Its server runs on my cluster from the image its own pipeline builds, with a GPU time slice for headless rendering.",
    ],
    stack: ["TypeScript", "WebGL", "CLI design", "Self-hosting"],
  },
  {
    id: "showcase",
    title: "A public window into the homelab",
    kind: "Live dashboard",
    summary:
      "A read-only Grafana dashboard that shows the cluster's health to anyone, without exposing anything else.",
    detail: [
      "It reaches the internet through a Cloudflare Tunnel, so no port is open at home. Two separate path allowlists, one at Cloudflare's edge and one in the cluster, keep the rest of Grafana private, and a policy check limits the dashboard to an approved set of metrics.",
    ],
    stack: ["Grafana", "Prometheus", "Cloudflare Tunnel", "OpenTofu", "Rego policy"],
    link: { href: "https://mylab.nickdavenock.pro/", label: "Open the live dashboard" },
  },
  {
    id: "catpcha",
    title: "CATPCHA, a honeypot for AI agents",
    kind: "Security experiment",
    summary:
      "A cat-ranking puzzle guarding an encrypted note, built to measure how much effort an automated client spends trying to get in.",
    detail: [
      "It is a small Go service with no state and no outbound network access, which sleeps until someone visits and wakes on demand.",
    ],
    stack: ["Go", "KEDA scale-to-zero", "Network policy"],
  },
  {
    id: "luci-theme-forma",
    title: "luci-theme-forma",
    kind: "Open-source project, just started",
    summary: "A fast, minimal, beautiful theme for LuCI, the web interface of OpenWrt routers and devices.",
    detail: ["It is at the very start: the repository is public and the work is under way."],
    stack: ["OpenWrt", "LuCI"],
    link: { href: "https://github.com/Thedougler/luci-theme-forma", label: "Repository on GitHub" },
  },
];

export const capabilities = [
  {
    title: "Kubernetes and GitOps",
    body: "A four-node K3s cluster where Git is the only way in: Flux applies a deploy branch that moves forward only after CI passes.",
  },
  {
    title: "Infrastructure as code",
    body: "Cloudflare, GitHub settings, the tailnet and ZFS storage are managed with OpenTofu and gated by Rego policy before any apply.",
  },
  {
    title: "Observability and alerting",
    body: "Prometheus, Loki, Tempo and Grafana, with alert routing tuned so my phone only buzzes for what needs me.",
  },
  {
    title: "CI/CD on my own hardware",
    body: "Self-hosted runners for Linux, Windows and macOS, a shared rootless BuildKit, and image automation that ships only tested builds.",
  },
  {
    title: "Reliability",
    body: "Hardware watchdogs and remediation operators that recover frozen nodes on their own, backups sent off-site, and recovery runbooks.",
  },
  {
    title: "Learning fast",
    body: "I taught myself all of this, reading source code when the docs ran out. Hand me a stack I have not used and I will be productive in it quickly.",
  },
];

// Delivery and request path of this very page, shown in the architecture explorer.
export const requestPath = [
  {
    id: "edge",
    name: "Cloudflare edge",
    body: "Your browser connects to the Cloudflare data centre nearest you. The home network's address is never published.",
  },
  {
    id: "tunnel",
    name: "Cloudflare Tunnel",
    body: "Two cloudflared pods inside the cluster hold an outbound connection open, so no port is forwarded at home. Their only allowed destination is the cluster's gateway.",
  },
  {
    id: "gateway",
    name: "Traefik gateway",
    body: "A Kubernetes Gateway API route for this hostname, with a per-visitor rate limit on the contact form, sends the request to the site's pods.",
  },
  {
    id: "pod",
    name: "This site's pod",
    body: "A small Go server holding this page in memory, compressed ahead of time. It runs as a non-root user on a read-only filesystem, with network access only where it needs it.",
  },
];

export const deliveryPath = [
  { id: "push", name: "git push", body: "A change lands on the main branch of this site's repository." },
  { id: "runner", name: "Self-hosted runner", body: "A one-job runner pod starts on the cluster for the build, then disappears." },
  { id: "buildkit", name: "BuildKit", body: "The shared rootless BuildKit builds the image and runs its smoke test. A failing test stops the run before anything is published." },
  { id: "registry", name: "Registry", body: "The tested image is pushed with an immutable release tag." },
  { id: "flux", name: "Flux", body: "Image automation notices the new tag and opens a pull request that pins its digest. CI checks it, and once it merges Flux rolls it out." },
];
