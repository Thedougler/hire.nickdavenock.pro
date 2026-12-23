// The contact form. Without JavaScript it posts as a normal form and the server answers with a page; with it, the
// form validates in place and posts JSON, so a visitor never leaves the page.
export type ContactInput = { name: string; email: string; message: string; website: string; started: number };
export type Problem = { field: "name" | "email" | "message"; message: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    // aria-disabled, not disabled: disabling the focused button would drop a keyboard user's place in the page.
    if (button.getAttribute("aria-disabled") === "true") return;
    const data = new FormData(form);
    const input: ContactInput = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      message: String(data.get("message") ?? ""),
      website: String(data.get("website") ?? ""),
      started: Number(started.value),
    };
    form.querySelectorAll("[aria-invalid]").forEach((el) => el.removeAttribute("aria-invalid"));
    const problems = validate(input);
    if (problems.length) {
      for (const p of problems) form.querySelector(`[name="${p.field}"]`)?.setAttribute("aria-invalid", "true");
      say(problems.map((p) => p.message).join(" "), "error");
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
        say("Message sent. It was accepted for delivery to me, and I'll reply to the address you gave.", "ok");
      } else {
        say(body.message ?? "Your message didn't send. Please try again in a few minutes.", "error");
      }
    } catch {
      say("The message didn't send because the connection dropped. Check your connection and try again.", "error");
    } finally {
      button.removeAttribute("aria-disabled");
    }
  });
}
