// The page's own copy: who I am, my three stories, what I can do, how I work and the questions employers ask first. Each
// statement is checked against Nick's repositories (Thedougler/homelab-ops at origin/main), the public thread it links or
// his own words; no employer, date or figure goes here unless a source shows it. The live figure is not copied here: it is
// queried (/api/live).
export const person = {
  name: "Nick Davenock",
  role: "Systems and infrastructure engineer",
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

// What I can do, in the words of issue #29. Nick approved the opening and the four benefits. Each benefit and skill is
// running in homelab-ops. Sources for the benefits: docs/services/node-remediation.md, Flagger's canaries,
// Alertmanager's routes, and the Rego and Kyverno policies. The skills are in the order sysadmin postings ask for them
// (PRODUCT.md): a sentence for an employer, then the tools a recruiter searches for.
export const ability = {
  lede: "At home I run a small version of what a company runs. You'd trust a mechanic whose own car runs well. Here's mine, running right now.",
  benefits: [
    "If one machine dies, the others take over its work.",
    "Where an app supports it, updates are tried on a few visitors first. If one fails, the old version comes back by itself.",
    "Urgent problems reach my phone at once. The rest waits for one summary.",
    "Risky changes are blocked before they can do damage.",
  ],
  skills: [
    {
      name: "Documentation",
      body: "I write instructions that someone else can follow.",
      tools: "Decision records, runbooks, READMEs",
    },
    {
      name: "Monitoring",
      body: "My systems tell me when something goes wrong.",
      tools: "Prometheus, Loki, Tempo, Grafana",
    },
    {
      name: "Security",
      body: "I limit who and what can reach each system.",
      tools: "Kyverno, Rego, network policies",
    },
    {
      name: "Backups",
      body: "I make sure lost files can be restored.",
      tools: "Longhorn, restic, PostgreSQL",
    },
    {
      name: "Networking",
      body: "I connect systems to each other and to the internet safely.",
      tools: "Cloudflare Tunnel, Traefik, DNS",
    },
    {
      name: "Linux and scripting",
      body: "I automate repetitive jobs, so they're done the same way each time.",
      tools: "Debian, Ansible, Python, Bash",
    },
    {
      name: "Running and updating apps",
      body: "I keep apps running while they're updated.",
      tools: "Kubernetes (K3s), CI/CD, Flux, OpenTofu, Forgejo Actions",
    },
  ],
};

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

// What an employer asks first. Nick approved the facts (PRODUCT.md) and these words (issue #27).
export const quickAnswers = [
  {
    question: "When can you start?",
    answer: "Two weeks after an offer. I'm looking for full-time work.",
  },
  {
    question: "Would you relocate?",
    answer: "Yes. I can also work remotely, hybrid or on-site from Vancouver Island, BC.",
  },
  {
    question: "What experience do you have?",
    answer:
      "I've spent most of my working life in tech sales, customer service and troubleshooting, at stores including The Source, Best Buy and Staples. At home I run my own servers, including the ones that send you this page. Around 2012, I worked in the IT department at Vancouver Island University, rolling out new, more efficient workstations across campus.",
  },
  {
    question: "How do you use AI?",
    answer: "For work I can check. Anything that can't be undone waits for me.",
  },
];

type Link = { text: string; url: string };
type How = {
  problem: string;
  constraint: string;
  decision: string;
  tradeOff: string;
  verification: string;
  steps?: { title: string; body: string }[]; // what was found, answered and proposed, kept apart
};
export type Story = {
  id: string;
  title: string;
  result: string; // with the title, the whole story for a reader who isn't technical
  links?: Link[]; // where a stranger can check it
  how?: How; // for an engineer: it unfolds under the links
};

// Three stories an employer who isn't technical can retell, in the words of issue #28. Every link is public. No story says
// whether a pull request is open or merged, because that changes. Sources: the pull request's own thread; homelab-ops'
// ADR 0013, docs/services/factory.md and docs/services/node-remediation.md. The university story has only Nick's word,
// so it claims nothing more than PRODUCT.md records: no job title, exact date or number of computers.
export const stories: Story[] = [
  {
    id: "double-reboot",
    title: "A healthy server kept restarting. I found out why.",
    result:
      "The fault was in software other people use too. I reported it, its author confirmed it, and my own servers now run my fix.",
    links: [
      { text: "My pull request", url: "https://github.com/medik8s/self-node-remediation/pull/408" },
      {
        text: "The maintainer's reply",
        url: "https://github.com/medik8s/self-node-remediation/pull/408#issuecomment-7698281793",
      },
    ],
    how: {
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
  },
  {
    id: "factory",
    title: "I built a system where AI does routine work and I keep control.",
    result:
      "AI writes small software changes and tests them. Fixed rules decide what goes live, and anything risky waits for me.",
    links: [{ text: "The fix it delivered", url: "https://github.com/Thedougler/skills/commit/2745115" }],
    how: {
      problem:
        "I run more than a dozen projects alone. Every change still needs tests, a review and a safe way to production.",
      constraint:
        "An agent can be wrong and sound sure, so none may hold my login or have the last word on its own work.",
      decision:
        "Each stage goes to the smallest model that does it reliably. Anything with fixed rules is a script, and costs nothing to run again.",
      tradeOff:
        "GitHub maintains a ready-made version, but its documentation didn't confirm that it works with my own runners. Mine does, and keeping it running is my job.",
      verification:
        "The fix it delivered is public, tests included. The factory's scripts have tests of their own, and an alert tells me when its runs keep failing.",
    },
  },
  {
    id: "campus",
    title: "I helped replace computers across a university campus.",
    result:
      "Around 2012, I worked in the IT department at Vancouver Island University, rolling out new, more efficient workstations.",
  },
];

// What unfolds under a story's links.
export const howFacts = (h: How): [label: string, body: string][] => [
  ["Problem", h.problem],
  ["Constraint", h.constraint],
  ["Decision", h.decision],
  ["Trade-off", h.tradeOff],
  ["Verification", h.verification],
];
