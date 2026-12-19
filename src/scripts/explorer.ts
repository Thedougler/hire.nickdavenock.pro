// The request-path explorer: an accessible tab list (arrow keys move between layers) whose packet walks the layers
// once the live trace arrives, labelling each with what the server actually saw.
import type { Trace } from "./trace";

export function initExplorer(root: HTMLElement): void {
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const panels = Array.from(root.querySelectorAll<HTMLElement>('[role="tabpanel"]'));
  const packet = root.querySelector<HTMLElement>(".packet");
  const replay = root.querySelector<HTMLButtonElement>("[data-replay]");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  const select = (index: number, focus = false) => {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panels[i].hidden = !on;
    });
    if (focus) tabs[index].focus();
  };

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(i));
    tab.addEventListener("keydown", (e) => {
      const keys: Record<string, number> = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 };
      if (!(e.key in keys)) return;
      e.preventDefault();
      select((keys[e.key] + tabs.length) % tabs.length, true);
    });
  });

  const walk = async () => {
    for (const [i, tab] of tabs.entries()) {
      tab.classList.add("lit");
      if (packet && !reduced.matches) {
        // Offsets are in the stack's own (untransformed) coordinates, so the packet follows the tilt with it.
        packet.style.transition = "transform 380ms cubic-bezier(0.3, 0.6, 0.2, 1), opacity 200ms";
        packet.style.opacity = "1";
        packet.style.transform = `translate(${tab.offsetLeft + tab.offsetWidth - 28}px, ${tab.offsetTop + tab.offsetHeight / 2 - 5}px) translateZ(60px)`;
      }
      await new Promise((r) => setTimeout(r, reduced.matches ? 0 : 420));
      if (i < tabs.length - 1) tab.classList.remove("lit");
    }
    if (packet) packet.style.opacity = "0";
    setTimeout(() => tabs.at(-1)?.classList.remove("lit"), 900);
  };

  const label = (id: string, text: string) => {
    const el = root.querySelector<HTMLElement>(`[data-live="${id}"]`);
    if (el) el.textContent = text;
  };

  document.addEventListener("trace", (e) => {
    const t = (e as CustomEvent<Trace>).detail;
    label("edge", t.edge ? `via ${t.edge}` : "skipped on the LAN");
    label("tunnel", t.edge ? "outbound only" : "not used");
    label("pod", t.pod);
    const io = new IntersectionObserver((entries) => {
      if (entries.some((x) => x.isIntersecting)) { io.disconnect(); void walk(); }
    }, { threshold: 0.5 });
    io.observe(root);
  });

  replay?.addEventListener("click", () => void walk());
}
