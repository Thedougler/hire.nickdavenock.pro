import { test, expect } from "@playwright/test";
import { open } from "./fixtures";

// The section "What I can do", in the words issue #29 gives it. It is text in the page itself, so it reads the same with
// JavaScript off.

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("one section says what I can do: my lab, four benefits, then the skills with their tools", async ({ page }) => {
    await open(page);
    const section = page.getByRole("region", { name: "What I can do" });
    await expect(section.locator(".lede")).toHaveText(
      "At home I run a small version of what a company runs. You'd trust a mechanic whose own car runs well. Here's mine, running right now.",
    );
    await expect(section.getByRole("listitem")).toHaveText([
      "If one machine dies, the others take over its work.",
      "Where an app supports it, updates are tried on a few visitors first. If one fails, the old version comes back by itself.",
      "Urgent problems reach my phone at once. The rest waits for one summary.",
      "Risky changes are blocked before they can do damage.",
    ]);
    const skills = [
      ["Documentation", "I write instructions that someone else can follow.", "Decision records, runbooks, READMEs"],
      ["Monitoring", "My systems tell me when something goes wrong.", "Prometheus, Loki, Tempo, Grafana"],
      ["Security", "I limit who and what can reach each system.", "Kyverno, Rego, network policies"],
      ["Backups", "I make sure lost files can be restored.", "Longhorn, restic, PostgreSQL"],
      ["Networking", "I connect systems to each other and to the internet safely.", "Cloudflare Tunnel, Traefik, DNS"],
      [
        "Linux and scripting",
        "I automate repetitive jobs, so they're done the same way each time.",
        "Debian, Ansible, Python, Bash",
      ],
      [
        "Running and updating apps",
        "I keep apps running while they're updated.",
        "Kubernetes (K3s), CI/CD, Flux, OpenTofu, Forgejo Actions",
      ],
    ];
    await expect(section.getByRole("term")).toHaveText(skills.map(([name]) => name));
    const text = section.getByRole("definition");
    await expect(text).toHaveText(skills.flatMap(([, sentence, tools]) => [sentence, tools]));
    for (const line of await text.all()) await expect(line).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: /^(My lab|Skills)$/ })).toHaveCount(0);
  });

  test("its one link, after the skills, opens my public dashboard", async ({ page }) => {
    await open(page);
    const section = page.getByRole("region", { name: "What I can do" });
    await expect(section.getByRole("link")).toHaveText(["See it running on my public dashboard"]);
    await expect(section.getByRole("link")).toHaveAttribute("href", "https://mylab.nickdavenock.pro/");
    await expect(section.locator(".wrap > :last-child").getByRole("link")).toHaveCount(1);
  });
});
