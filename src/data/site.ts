// The page's own copy: who I am, what I bring, my case studies, and the two paths this site draws. Each statement is
// checked against Nick's repositories (Thedougler/homelab-ops at origin/main), the public thread it links or his own
// words; no employer, date or figure goes here unless a source shows it. Live figures and a project's current state are
// not copied here: they are queried (/api/live, /api/github). The language models read this copy too (pagePassages in
// src/scripts/ask/search.ts).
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
      body: "I love squeezing every last ounce of horsepower out of hardware, and I measure before I brag. This page's server answers in microseconds, and I check with Lighthouse that its first load stays under 350 kB.",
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

type Link = { text: string; url: string };
export type CaseStudy = {
  id: string;
  title: string;
  problem: string;
  constraint: string;
  decision: string;
  tradeOff: string;
  verification: string;
  result: string;
  steps?: { title: string; body: string; link: Link }[]; // what was found, answered and proposed, kept apart
  links?: Link[];
};

// Three projects, sysadmin work first. Every link is public. The copy never says whether a pull request is open or
// merged: /api/github does (Projects.astro). A pull request linked here or in `contributions` also needs its lookup in
// server/github.go. Sources: the pull request's own thread; homelab-ops' ADR 0013, docs/services/factory.md and
// docs/services/node-remediation.md; this repository.
export const caseStudies: CaseStudy[] = [
  {
    id: "double-reboot",
    title: "Why a recovered node rebooted twice",
    problem:
      "When a control-plane node in my cluster failed, it was reset and came back healthy. Then the operator that resets broken nodes reset it again. It happened twice.",
    constraint:
      "A node that hasn't rebooted yet must still be reset, because its workloads are about to start elsewhere and two copies could write to the same data. Switching the second reset off was never an option.",
    decision:
      "I took the maintainer's approach over my own, and offered to move the part about the software fallback into its own pull request, so each change can be judged alone.",
    tradeOff:
      "My first patch touched one repository but trusted two machines' clocks to agree. Comparing boot IDs needs no clocks, but takes changes in four.",
    verification:
      "Unit tests on the first patch cover boot times before, during and after the reset was ordered, and when the software fallback may fire. I left the full controller and end-to-end suites to the project's CI, and said so.",
    result:
      "The maintainer confirmed the bug. My own cluster runs the operator with my first patch; the boot ID rework and its regression test are proposals.",
    steps: [
      {
        title: "Diagnosis",
        body: "Two defects in the operator's source. Other nodes call a node unhealthy for as long as the order to reset it exists, even after it has rebooted. And the software fallback stops waiting for the hardware watchdog after 30 seconds, when mine was set to 60.",
        link: { text: "My pull request", url: "https://github.com/medik8s/self-node-remediation/pull/408" },
      },
      {
        title: "Feedback",
        body: "The maintainer called the second reboot a real issue and asked for a different approach: compare the node's boot ID, which also works when clocks differ. They asked for a regression test too.",
        link: {
          text: "The maintainer's reply",
          url: "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7698281793",
        },
      },
      {
        title: "Proposed change",
        body: "I agreed, and set out the rework repository by repository: record the boot ID when the reset is ordered, compare it before resetting again, and keep today's behaviour where there is none.",
        link: {
          text: "My boot ID proposal",
          url: "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7854513756",
        },
      },
    ],
  },
  {
    id: "merge-gate",
    title: "Only what passes its checks reaches production",
    problem:
      "Between 18 and 21 December 2026, 21 merged pull requests turned the main branch of my lab's repository red. Deploying straight from it would have shipped them.",
    constraint:
      "GitHub's free plan has no required checks on private repositories, so nothing on GitHub's side stops a failing change from being merged.",
    decision:
      "I kept my own merge gate, and put a second check behind it: main is tested again after every merge, and the cluster deploys only a commit that passed.",
    tradeOff:
      "GitHub Pro has required checks built in, for a new recurring cost. Running my own gate costs nothing extra, but testing and watching it is my job.",
    verification:
      "The gate has its own tests, and an alert tells me when it stops finishing its rounds. It merges the exact commit it judged, so a later push can't slip in unseen.",
    result:
      "One gate covers all my active repositories, and my projects share one CI workflow, which runs only the checks a change touches. A red main branch stays off the cluster.",
    links: [
      {
        text: "The shared CI workflow",
        url: "https://github.com/Thedougler/.github/blob/main/.github/workflows/project-ci.yml",
      },
    ],
  },
  {
    id: "this-site",
    title: "This site, with its source open to read",
    problem:
      "Claims about infrastructure are easy to make and hard to check. This page has to show live proof, and still make sense when the systems behind that proof are down.",
    constraint:
      "The first view has a budget of 350 kB, and no internal address or private repository's README may reach the page.",
    decision:
      "Astro builds the page ahead of time, and one Go binary serves it from memory. Figures are queried from my cluster and GitHub instead of being typed in.",
    tradeOff:
      "A queried figure is missing when its source is down, where a typed one would still show. Missing is better than out of date, so the page hides what it can't fetch.",
    verification:
      "Unit tests, then browser tests against the real server at phone and desktop sizes. They cover accessibility and what happens when GitHub or the cluster doesn't answer.",
    result:
      "The page you're reading: the text and links work without JavaScript, and the live parts fill in when their data arrives.",
    links: [{ text: "This site's source", url: "https://github.com/Thedougler/hire.nickdavenock.pro" }],
  },
];

export const caseStudyFacts = (c: CaseStudy): [label: string, body: string][] => [
  ["Problem", c.problem],
  ["Constraint", c.constraint],
  ["Decision", c.decision],
  ["Trade-off", c.tradeOff],
  ["Verification", c.verification],
  ["Result", c.result],
];

// Smaller work on other people's projects, each named for what it is: only a pull request is code.
export const contributions = [
  {
    kind: "Code pull request",
    repo: "FairwindsOps/controller-utils",
    url: "https://github.com/FairwindsOps/controller-utils/pull/134",
    body: "The search for what owns a workload failed when the owner belongs to the whole cluster, an error no permission could fix. My change ends the search there, comes with a test, and says how it fits beside another contributor's change to the same lines.",
  },
  {
    kind: "Bug report with a suggested fix",
    repo: "ThePhaseless/Byparr",
    url: "https://github.com/ThePhaseless/Byparr/issues/467",
    body: "The README's cache setting hides the browser that ships in the container image, so it downloads again and no longer fits. I measured it, explained why and suggested two ways out.",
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
  {
    id: "push",
    name: "git push",
    body: "Every pull request gets its own preview, and the factory's merge gate lands it once its checks pass.",
  },
  {
    id: "runner",
    name: "Self-hosted runner",
    body: "A one-job runner pod starts on the cluster, runs the tests, and is thrown away.",
  },
  {
    id: "buildkit",
    name: "BuildKit",
    body: "The cluster's shared BuildKit builds the image, smoke test first. If it fails, nothing ships.",
  },
  {
    id: "registry",
    name: "Registry",
    body: "The image is pushed with an immutable tag, its SBOM and its build provenance.",
  },
  {
    id: "flux",
    name: "Flux",
    body: "Flux opens a pull request pinning the new digest, then rolls it out with no pod unavailable.",
  },
];
