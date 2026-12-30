// The contact form. Without JavaScript it posts as a normal form and the server answers with a page; with it, the
// form validates in place and posts JSON, so a visitor never leaves the page.
import { email } from "../data/site";

export type ContactInput = { name: string; email: string; message: string; website: string; started: number };
export type Problem = { field: "name" | "email" | "message"; message: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// How every error about a message that wasn't sent ends. The server's own errors already do (server/contact.go).
const INSTEAD = `You can also email me at ${email}.`;

export function validate(input: ContactInput): Problem[] {
  const problems: Problem[] = [];
  if (input.name.trim().length < 1) problems.push({ field: "name", message: "Enter your name." });
  if (!EMAIL.test(input.email.trim()))
    problems.push({ field: "email", message: "Enter an email address I can reply to." });
  if (input.message.trim().length < 10)
    problems.push({ field: "message", message: "Write a message of at least 10 characters." });
  return problems;
}

export function initContact(form: HTMLFormElement): void {
  const status = form.querySelector<HTMLElement>("[data-status]")!;
  const started = form.querySelector<HTMLInputElement>("[data-started]")!;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  started.value = String(Date.now());

  const say = (text: string, kind: "ok" | "error" | "" = "") => {
    status.textContent = text;
    status.dataset.kind = kind;
  };
  const read = (): ContactInput => {
    const data = new FormData(form);
    return {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      message: String(data.get("message") ?? ""),
      website: String(data.get("website") ?? ""),
      started: Number(started.value),
    };
  };
  // Puts a field's problem under it, tied to it for a screen reader, or takes it away.
  const mark = (field: Problem["field"], message = "") => {
    const input = form.querySelector<HTMLElement>(`[name="${field}"]`)!;
    const line = form.querySelector<HTMLElement>(`[data-problem="${field}"]`)!;
    line.textContent = message;
    line.hidden = !message;
    if (message) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", line.id);
    } else {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  };

  // A field that was wrong stops saying so as soon as it is right.
  form.addEventListener("input", (event) => {
    const field = event.target as HTMLInputElement;
    if (field.getAttribute("aria-invalid") !== "true") return;
    if (!validate(read()).some((p) => p.field === field.name)) mark(field.name as Problem["field"]);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // aria-disabled, not disabled: disabling the focused button would drop a keyboard user's place in the page.
    if (button.getAttribute("aria-disabled") === "true") return;
    const input = read();
    const problems = validate(input);
    for (const field of ["name", "email", "message"] as const)
      mark(field, problems.find((p) => p.field === field)?.message);
    if (problems.length) {
      say("");
      form.querySelector<HTMLElement>(`[name="${problems[0].field}"]`)?.focus();
      return;
    }
    button.setAttribute("aria-disabled", "true");
    say("Sending…");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(input),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (res.ok) {
        form.reset();
        started.value = String(Date.now());
        say("Thanks, your message is on its way. I'll reply by email.", "ok");
      } else {
        say(body.message ?? `Your message didn't send. Please try again in a few minutes. ${INSTEAD}`, "error");
      }
    } catch {
      say(
        `The message didn't send because the connection dropped. Check your connection and try again. ${INSTEAD}`,
        "error",
      );
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}
