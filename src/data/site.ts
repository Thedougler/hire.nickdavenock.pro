// The page's own copy: who I am, what I bring, and the two paths this site draws. Each statement is checked against
// Nick's repositories (Thedougler/homelab-ops at origin/main) or is his own words; no employer, date or figure goes
// here unless a source shows it. Figures and project facts are not copied here: they are queried (/api/live,
// /api/github). The language models read this copy too (pagePassages in src/scripts/ask/search.ts).
export const person = {
  name: "Nick Davenock",
  role: "Platform, SRE and software engineer",
  github: "https://github.com/Thedougler",
  showcase: "https://mylab.nickdavenock.pro/",
};

// How I work, in my own words: the claim first, then where it shows. Each proof is on this page or in my repositories.
export const about = {
  lede: "I'm an engineer, a researcher, an artist and a philosopher. Generative AI is where all four meet.",
  traits: [
    {
      title: "Right, or not done yet.",
      body: "Half measures and hacks bother me, and I can't sleep with something misconfigured on my mind. When a node in my cluster rebooted twice, I followed the bug into the operator's source and took the fix upstream.",
    },
    {
      title: "Fast, with the numbers to show it.",
      body: "I love squeezing every last ounce of horsepower out of hardware, and I measure before I brag. This page's server answers in microseconds, and CI fails any build whose first view grows past 350 kB.",
    },
    {
      title: "Resourceful.",
      body: "A lifetime of making do taught me to get the job done, and to get it done cheaply. GitHub's free plan has no required checks on private repositories, so I built the merge gate every one of my repositories now goes through.",
    },
    {
      title: "Calm in a crunch.",
      body: "A lifetime of adversity taught me to stay cool under pressure, and when it counts I lock in. My skills run wide with depth where it matters, and I keep my memory for judgement rather than for anything I can look up in a minute.",
    },
    {
      title: "I engineer with AI.",
      body: "I run my agents the way I'd run a team: they work from tickets, tests and policies judge their changes, and I own everything that ships. It's how one person keeps a production-grade platform moving.",
    },
    {
      title: "Automation is my hobby.",
      body: "I automate for fun, and I keep it proportional: an automation should cost no more than the risk it removes. Home Assistant runs my house on the same cluster as everything else, and my script will power-cycle a frozen server through its smart plug, but only after proving the machine will boot back up.",
    },
    {
      title: "Technology is my calling.",
      body: "I learn fast, adapt easily, and enjoy every new tool that solves an unusual problem. I spend most of every day thinking about how to solve problems with technology, and a particularly interesting one has cost me more than one night's sleep.",
    },
  ],
};

// What I bring, outcome first; the body is the proof, built and running in my lab.
export const capabilities = [
  {
    title: "Shipping is routine",
    body: "Four bare-metal nodes on K3s, and Git is the only way in. A software factory carries every active repository from ticket to production: single-use runners check each pull request, a merge gate lands it, and Flux deploys only what passed.",
  },
  {
    title: "Bad releases undo themselves",
    body: "Flagger tries each eligible app's update as a canary on live traffic and rolls it back on its own if it fails. A failed deploy reverts the update behind it and holds it.",
  },
  {
    title: "Unsafe changes are refused",
    body: "Cloudflare, GitHub, the tailnet and ZFS are OpenTofu. Rego and Kyverno policies refuse unsafe changes, and an end-to-end suite proves them on a throwaway cluster.",
  },
  {
    title: "Every alert is worth waking for",
    body: "Prometheus, Loki, Tempo and Grafana. Critical alerts reach my phone at once; warnings wait for one digest, so every buzz needs me.",
  },
  {
    title: "Machines fail and the service carries on",
    body: "A hardware watchdog resets a frozen node, and a node down for three minutes is fenced while its workloads move. When the fencing hit a bug, I traced it through the operator's source and took a fix upstream; the maintainer confirmed the bug.",
  },
  {
    title: "AI agents do real work, safely",
    body: "My agents file tickets, write the changes and open the pull requests, and I switch them on per repository from a Home Assistant dashboard. The same checks, policies and merge gate judge their work and mine.",
  },
];

// The path a request takes from the internet, drawn in the homelab section. Each body holds for any visit, so it also
// stands without a trace. The hops only a Cloudflare visit uses carry one more sentence for each kind of visit, and
// src/scripts/trace.ts puts the right one first once the trace is in ({edge} is the data centre's code).
type Hop = { id: string; name: string; body: string; visit?: { cloudflare: string; direct: string } };
export const requestPath: Hop[] = [
  {
    id: "edge",
    name: "Cloudflare edge",
    body: "Public visits enter here, so my home network's address is never published and no port is open at home.",
    visit: { cloudflare: "Your browser reached Cloudflare's {edge} data centre.", direct: "Not used on this visit." },
  },
  {
    id: "tunnel",
    name: "Cloudflare Tunnel",
    body: "Two cloudflared pods in the cluster dial out to Cloudflare and hold the connection open. Inside the cluster, the only place they can reach is the gateway.",
    visit: { cloudflare: "Your request came through this tunnel.", direct: "Not used on this visit." },
  },
  {
    id: "gateway",
    name: "Traefik gateway",
    body: "A Gateway API route sends the request to this site, with a per-visitor rate limit in front of the contact form.",
  },
  {
    id: "pod",
    name: "This site's pod",
    body: "A Go binary holding the whole site in memory, precompressed. Two replicas on different machines, non-root and read-only. Its outbound calls go only to the GitHub and Context7 APIs and the cluster's own services.",
  },
];

// The path every change to this site takes to production.
export const deliveryPath = [
  { id: "push", name: "git push", body: "Every pull request gets its own preview, and the factory's merge gate lands it once its checks pass." },
  { id: "runner", name: "Self-hosted runner", body: "A one-job runner pod starts on the cluster, runs the tests, and is thrown away." },
  { id: "buildkit", name: "BuildKit", body: "The cluster's shared BuildKit builds the image, smoke test first. If it fails, nothing ships." },
  { id: "registry", name: "Registry", body: "The image is pushed with an immutable tag, its SBOM and its build provenance." },
  { id: "flux", name: "Flux", body: "Flux opens a pull request pinning the new digest, then rolls it out with no pod unavailable." },
];
