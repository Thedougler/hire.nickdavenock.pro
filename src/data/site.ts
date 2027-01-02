// The page's own copy: who I am, my stories, what I can do, how I work and the questions employers ask first. Each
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

// The address employers can write to. The server's form errors give the same one (contactEmail in server/contact.go). It
// stands apart from `person` so that the contact form's script carries nothing else from this file.
export const email = "hire@nickdavenock.pro";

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

// How I work, in the words of issue #30. How he learned and the first point are Nick's own account of himself
// (2026-12-29), and PRODUCT.md says what they leave out. He approved the wording of the other two points, which are the
// first story below: its public thread shows both.
export const about = {
  lede: "I'm largely self-taught, out of curiosity and a love of open-source software: programs that anyone can use, study and improve. I learned most of what I know by running my own servers the way a company would.",
  points: [
    {
      title: "I explain things until they make sense.",
      body: "I've spent most of my working life in tech sales, customer service and troubleshooting, so I've had practice. Once, I was telling someone what it means when AI starts building new mathematical proofs on top of its own, and he went blank. So I tried again: the Industrial Revolution automated physical work, computers automated knowledge work, and this could automate research and discovery.",
    },
    {
      title: "I fix the cause, not the symptom.",
      body: "When a healthy server kept restarting, I traced it to the software responsible instead of just turning it back on.",
    },
    {
      title: "I take the better idea.",
      body: "When that software's author preferred a different fix, I used theirs instead of mine.",
    },
  ],
};

// How I use AI, in the words of issue #30, and as the software factory in homelab-ops works: merge_gate.py, releases.py
// and Flux call no model; a change has to pass its tests before it merges; a one-way door is a draft for Nick.
export const ai = {
  rules: [
    {
      title: "Jobs with one right answer go to ordinary code.",
      body: "It does them the same way every time.",
    },
    {
      title: "AI gets work I can check.",
      body: "Its work has to pass tests before it's used.",
    },
    {
      title: "I keep what can't be undone.",
      body: "Anything that could lose data or open a system to the internet waits for me.",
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

// What the résumé (scripts/resume.mjs) says beyond the page's own copy. Nick gave every fact in it, and issue #2 gives the
// wording of the jobs and the studies: he remembers no job title at the university, and no years for the shops. It stands
// apart so that a page that only links to the file carries none of it.
export const resume = {
  file: "/Nick-Davenock-resume.pdf",
  site: "https://hire.nickdavenock.pro/",
  work: [
    {
      title: "Tech sales, customer service and troubleshooting: The Source, Best Buy and Staples",
      body: "I've spent most of my working life in this kind of work, so I've had practice explaining technology to people who aren't technical, until it makes sense.",
    },
    {
      title: "IT department, Vancouver Island University, around 2012",
      body: "I helped roll out new, more efficient workstations across campus.",
    },
  ],
  projects: {
    lede: "These are my own, not jobs. I learned most of what I know by running my own servers the way a company would.",
    lab: {
      title: "My servers at home",
      body: "I run a small version of what a company runs. It also serves my website.",
    },
  },
  education:
    "Two years of a Bachelor of Computer Science, not completed. Passed the web development course by showing that I already knew the material.",
};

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
  onResume?: true; // the résumé tells it too: Nick approves each new version of that file
  compare?: { job: string; kinds: { name: string; body: string }[] }; // the same job, done by each kind of AI
  how?: How; // for an engineer: it unfolds under the links
};

// Stories an employer who isn't technical can retell: Workbench in Nick's words of 2027-01-02, the others of issue #28. Every
// link is public. No story says whether a pull request is open or merged, because that changes. Sources: the pull request's
// own thread; homelab-ops' ADR 0013, docs/services/factory.md and docs/services/node-remediation.md; Workbench's public
// README and tests (test/make.test.ts, test/records.test.ts), and docs/research/workbench-creation.md in pi-roam-plugins.
// There is no evidence that anyone else uses Workbench, so its story claims no users. The university story has only Nick's
// word, so it claims nothing more than PRODUCT.md records: no job title, exact date or number of computers.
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
    onResume: true,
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
    onResume: true,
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
  {
    id: "workbench",
    title: "I took the bot further. A worker brings its own tools for the job.",
    result:
      "Bots and agents are so 2026. A bot is a helper with no desk. A worker has a job, a workspace and its own tools, and it works alongside you. Tell it what you need, and it builds you the app for it, made exactly how you like it. Use it on your phone or your computer like any other app, or just talk to your worker. Need an audio studio, a gym tracker, a dinner planner or somewhere to write code? Just ask. I decided what Workbench does and set the checks. AI agents wrote most of the code.",
    links: [
      { text: "Workbench's source code", url: "https://github.com/Thedougler/workbench" },
      { text: "The package to install", url: "https://www.npmjs.com/package/@thedougler/workbench" },
    ],
    // Nick's definition (PRODUCT.md): a bot that also has a workspace and builds the app for the job. These are kinds of AI, with
    // no product names, because products do more than one of them. So no line says that only a worker can do something:
    // Grok Bot also builds pages and apps when asked (https://docs.grok.com/grok-bot/apps, read on 2027-01-02).
    compare: {
      job: "Say you want help with dinner.",
      kinds: [
        { name: "Chatbot", body: "It gives you a recipe. You do the rest." },
        { name: "Agent", body: "It plans this week's dinners, hands you the plan and stops." },
        { name: "Always-on bot", body: "It messages you a plan every week, and remembers that you hate mushrooms." },
        {
          name: "Worker",
          body: "It remembers that too, and builds you a dinner planner of your own. Open it on your phone, tap to swap Tuesday's meal, and tell your worker what to change about the app.",
        },
      ],
    },
    how: {
      problem:
        "A new worker needs a folder, instructions, a memory, a page and a first task. An agent that follows written steps does each one itself, so the results differ.",
      constraint:
        "Workbench is a plugin for Pi Roam, a web app for working with AI agents. Pi Roam can restart halfway through, and it doesn't repeat a write that was interrupted.",
      decision:
        "The agent chooses the name and writes the instructions. Code does the rest, in the same order each time. After a failure, the same request continues the same workspace.",
      tradeOff:
        "The worker changes shared lists without asking first, so you never wait to approve an edit. In return, every list needs a history, so that you can undo any change.",
      verification:
        "A test breaks the page, asks twice, repairs it and asks again. It passes only if there is one workspace and its worker started once. The tests are public, with the source.",
    },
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
