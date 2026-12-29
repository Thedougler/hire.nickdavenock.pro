// The page's own copy: who I am, my skills, what I bring, my case studies, and the two
// paths this site draws. Each statement is
// checked against Nick's repositories (Thedougler/homelab-ops at origin/main), the public thread it links or his own
// words; no employer, date or figure goes here unless a source shows it. Live figures and a project's current state are
// not copied here: they are queried (/api/live, /api/github). The language models read this copy too (pagePassages in
// src/scripts/ask/search.ts).
export const person = {
  name: "Nick Davenock",
  role: "Systems and infrastructure engineer",
  alsoWelcome: "Platform and SRE roles are welcome too", // Nick's words (PRODUCT.md), for the lookup
  // What a recruiter filters by. Nick approved each of these for the page (PRODUCT.md).
  place: "Vancouver Island, BC",
  clock: "the same time as Seattle in summer, one hour ahead in winter",
  arrangements: "Remote, hybrid or on-site, and open to relocating",
  availability: "Full time, with two weeks' notice",
  // Nick's approved wording. The first sentence is also the search description and the link preview.
  summary: [
    "I set up and look after the servers a business runs on, so they stay up, backed up and secure.",
    "When something breaks, I find out why and fix it for good.",
    "And I'll explain it in plain English.",
  ],
  github: "https://github.com/Thedougler",
  showcase: "https://mylab.nickdavenock.pro/",
};

// What sysadmin postings ask for, in the order they ask for it (PRODUCT.md). Each is running in homelab-ops, and links to
// where a stranger can see it.
export const skills = [
  {
    name: "Documentation",
    tools: "Decision records, runbooks and public READMEs",
    url: "https://github.com/Thedougler/hire.nickdavenock.pro#readme",
  },
  { name: "Monitoring", tools: "Prometheus, Loki, Tempo and Grafana", url: person.showcase },
  { name: "Security", tools: "Kyverno, Rego and network policies", url: "#homelab" },
  { name: "Backups", tools: "Longhorn, restic and PostgreSQL", url: person.showcase },
  { name: "Networking", tools: "Cloudflare Tunnel, Traefik and DNS", url: "#request" },
  { name: "Linux and scripting", tools: "Debian, Ansible, Python and Bash", url: person.github },
  {
    name: "Kubernetes and CI/CD",
    tools: "K3s, Flux, OpenTofu and GitHub Actions",
    url: "https://github.com/Thedougler/.github/blob/main/.github/workflows/project-ci.yml",
  },
];

// How I work: the claim first, then where it shows. Each proof is on this page or in my repositories.
export const about = {
  lede: "I'm self-taught: I learned by running my lab the way a team runs production.",
  traits: [
    {
      title: "I measure before I brag.",
      body: "This page's server answers in microseconds, and I check with Lighthouse that its first load stays under 350 kB.",
    },
    {
      title: "I take the better idea.",
      body: "When a maintainer preferred another fix, I chose their approach over mine and wrote up the change, repository by repository.",
    },
    {
      title: "I try new things early, behind a switch.",
      body: "Each AI stage that changes code starts switched off. I turn it on one project at a time, once it has proved itself.",
    },
    {
      title: "I automate in proportion.",
      body: "My script will power-cycle a frozen server through its smart plug, but only after proving the machine will boot back up.",
    },
  ],
};

// What I bring, outcome first; the body is the proof, built and running in my lab.
export const capabilities = [
  {
    title: "Shipping is routine",
    body: "Four bare-metal machines run Kubernetes (K3s), with a Raspberry Pi beside them. Git is the only way in, and Flux deploys only what passed its checks.",
  },
  {
    title: "Bad releases undo themselves",
    body: "Flagger tries each eligible app's update on live traffic first, and rolls it back if it fails.",
  },
  {
    title: "Unsafe changes are refused",
    body: "Cloudflare, GitHub, the tailnet and ZFS are OpenTofu. Rego and Kyverno policies block what breaks the rules.",
  },
  {
    title: "Every alert is worth waking for",
    body: "Critical alerts reach my phone at once. Warnings wait for one digest.",
  },
  {
    title: "Machines fail and the service carries on",
    body: "A watchdog resets a frozen machine. One that's down for three minutes is fenced while its workloads move.",
  },
  {
    title: "AI agents do real work, safely",
    body: "Agents file tickets, write most changes and open pull requests. I decide what gets built, set the checks that judge it, and own what ships.",
  },
];

// How I decide what a model may do, and what I do about where models go wrong. In Nick's words (2026-12-24), and as the
// software factory in homelab-ops works: merge_gate.py, releases.py and Flux call no model; a red run's tests must fail
// before another run writes the code (check-tests.sh); two fixes for one cause, then the work waits; a run takes one
// issue, with its context gathered by a script; the agent has no GitHub credential; a one-way door is a draft for Nick.
export const ai = {
  lede: "Nobody has the rulebook for AI at work yet, so I'm writing mine: what a model may do, and how its work gets checked.",
  split: [
    {
      title: "Code gets the jobs with one right answer",
      body: "Merging, releasing and deploying follow fixed rules. A script does them the same way every time, with no model to pay for.",
    },
    {
      title: "AI gets open-ended work that can be checked",
      body: "Agents investigate tickets, write changes and review them. Code has to pass its tests before it merges.",
    },
    {
      title: "I keep what can't be undone",
      body: "A change that could lose data or open something to the internet waits for me to read it.",
    },
  ],
  limits: [
    {
      title: "Models agree too easily.",
      body: "One agent writes the tests and another writes the code. A script first proves that each test fails without it.",
    },
    {
      title: "They don't know when to stop.",
      body: "After two tries at the same problem, the agent stops and the work waits for me.",
    },
    {
      title: "They wander off task.",
      body: "Each run gets one ticket. A script gathers what that ticket needs before the model starts.",
    },
    {
      title: "They can be talked into things.",
      body: "My unattended agents never hold a GitHub login. A script checks their work, then pushes it.",
    },
  ],
  offer: {
    title: "Thinking of automating something with AI?",
    body: "A chatbot will usually tell you it's a good idea. Describe the job to me, and I'll tell you if AI is the wrong tool for it, and what I'd use instead.",
    action: "Describe the job",
  },
};

type Link = { text: string; url: string };
export type CaseStudy = {
  id: string;
  title: string; // the outcome, so a recruiter can forward it
  result: string; // on the page at once, with the links; the rest unfolds
  links: Link[];
  problem: string;
  constraint: string;
  decision: string;
  tradeOff: string;
  verification: string;
  steps?: { title: string; body: string }[]; // what was found, answered and proposed, kept apart
};

// Four projects, sysadmin work first. Every link is public. The copy never says whether a pull request is open or
// merged: /api/github does (Projects.astro). A pull request linked here or in `contributions` also needs its lookup in
// server/github.go. Sources: the pull request's own thread; homelab-ops' ADR 0013, docs/services/factory.md and
// docs/services/node-remediation.md; this repository.
export const caseStudies: CaseStudy[] = [
  {
    id: "double-reboot",
    title: "I found the bug that rebooted a healthy server",
    result:
      "It was in an open-source tool that resets broken machines, and its maintainer confirmed it. My cluster runs my first patch, and I've proposed the change they asked for.",
    links: [
      { text: "My pull request", url: "https://github.com/medik8s/self-node-remediation/pull/408" },
      {
        text: "The maintainer's reply",
        url: "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7698281793",
      },
      {
        text: "My proposal",
        url: "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7854513756",
      },
    ],
    problem:
      "A control-plane node in my cluster failed, was reset and came back healthy. Then the operator that resets broken nodes reset it again. It happened twice.",
    constraint:
      "A node that hasn't rebooted yet must still be reset, or two copies of its workloads could write to the same data.",
    decision:
      "I took the maintainer's approach over my own, and offered to split out the software fallback so each change can be judged alone.",
    tradeOff:
      "My first patch touched one repository but trusted two machines' clocks to agree. Comparing boot IDs needs no clocks, but takes changes in four.",
    verification:
      "Unit tests cover boots before, during and after the reset order. I left the full end-to-end suites to the project's CI, and said so.",
    steps: [
      {
        title: "Diagnosis",
        body: "Two defects. Other nodes call a node unhealthy while the order to reset it exists, even after it has rebooted. And the software fallback waits 30 seconds for the hardware watchdog, when mine was set to 60.",
      },
      {
        title: "Feedback",
        body: "The maintainer called the second reboot a real issue. They asked me to compare the node's boot ID instead, and to add a regression test.",
      },
      {
        title: "Proposed change",
        body: "Record the boot ID when the reset is ordered, compare it before resetting again, and keep today's behaviour where there is none.",
      },
    ],
  },
  {
    id: "factory",
    title: "I built a software factory that turns a ticket into a tested change",
    result:
      "AI agents write the tests, the code and the review. Scripts decide what ships. It wrote parts of this page, and the ticket I proved it on used about 70 cents of model time.",
    links: [
      { text: "The fix it delivered", url: "https://github.com/Thedougler/skills/commit/2745115" },
      {
        text: "How its agents write tests",
        url: "https://github.com/Thedougler/skills/tree/main/skills/red-phase",
      },
    ],
    problem:
      "I run more than a dozen projects alone. Every change still needs tests, a review and a safe way to production.",
    constraint:
      "An agent can be wrong and sound sure, so none may hold my GitHub login or have the last word on its own work.",
    decision:
      "Each stage goes to the smallest model that does it reliably. Anything with fixed rules is a script, and costs nothing to run again.",
    tradeOff:
      "GitHub maintains a ready-made version, but its documentation didn't confirm that it works with my own runners. Mine does, and keeping it running is my job.",
    verification:
      "The fix it delivered is public, tests included. The factory's scripts have tests of their own, and an alert tells me when its runs keep failing.",
  },
  {
    id: "merge-gate",
    title: "Only what passes its checks reaches production",
    result:
      "One merge gate covers all my active repositories. When a merged change breaks the main branch anyway, it stays off the cluster.",
    links: [
      {
        text: "The shared CI workflow",
        url: "https://github.com/Thedougler/.github/blob/main/.github/workflows/project-ci.yml",
      },
    ],
    problem:
      "Between 18 and 21 December 2026, 21 merged pull requests broke the main branch of my lab's repository. Deploying straight from it would have shipped them.",
    constraint:
      "GitHub's free plan has no required checks on private repositories, so nothing on GitHub's side stops a failing change from being merged.",
    decision:
      "I kept my own merge gate and put a second check behind it: main is tested again after every merge, and the cluster deploys only a commit that passed.",
    tradeOff:
      "GitHub Pro has required checks built in, for a new recurring cost. My own gate costs nothing extra, but testing and watching it is my job.",
    verification:
      "The gate has its own tests, and an alert tells me when it stops. It merges the exact commit it judged, so a later push can't slip in.",
  },
  {
    id: "this-site",
    title: "This site, with its source open to read",
    result:
      "You're reading it. The text and links work without JavaScript, and the figures are queried live instead of typed in.",
    links: [{ text: "This site's source", url: "https://github.com/Thedougler/hire.nickdavenock.pro" }],
    problem:
      "Claims about infrastructure are easy to make and hard to check. This page has to show live proof, and still make sense when the systems behind it are down.",
    constraint:
      "The first view has a budget of 350 kB, and no internal address or private repository's README may reach the page.",
    decision: "Astro builds the page ahead of time, and one Go binary serves it from memory.",
    tradeOff:
      "A queried figure is missing when its source is down. Missing is better than out of date, so the page hides what it can't fetch.",
    verification:
      "Unit tests, then browser tests against the real server at phone and desktop sizes. They cover accessibility, and GitHub or the cluster not answering.",
  },
];

// What unfolds under a case study's result.
export const caseStudyFacts = (c: CaseStudy): [label: string, body: string][] => [
  ["Problem", c.problem],
  ["Constraint", c.constraint],
  ["Decision", c.decision],
  ["Trade-off", c.tradeOff],
  ["Verification", c.verification],
];

// Smaller work on other people's projects, each named for what it is: only a pull request is code.
export const contributions = [
  {
    kind: "Code pull request",
    repo: "FairwindsOps/controller-utils",
    url: "https://github.com/FairwindsOps/controller-utils/pull/134",
    body: "A search for a workload's owner failed when the owner belonged to the whole cluster. My change ends the search there, and comes with a test.",
  },
  {
    kind: "Bug report with a suggested fix",
    repo: "ThePhaseless/Byparr",
    url: "https://github.com/ThePhaseless/Byparr/issues/467",
    body: "A documented cache setting hides the browser that ships in the image, so it downloads again and no longer fits. I measured it and suggested two ways out.",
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
    body: "Each pull request gets a preview, and the merge gate lands it once its checks pass.",
  },
  {
    id: "runner",
    name: "Self-hosted runner",
    body: "A runner starts on the cluster, runs the tests and is thrown away.",
  },
  {
    id: "buildkit",
    name: "BuildKit",
    body: "The image is built and smoke-tested. If that fails, nothing ships.",
  },
  {
    id: "registry",
    name: "Registry",
    body: "The image gets an immutable tag, an SBOM and build provenance.",
  },
  {
    id: "flux",
    name: "Flux",
    body: "Flux pins the new digest and rolls it out with no pod unavailable.",
  },
];
