// Scroll reveal. Each block settles into place once, as it comes into view, on its own clock: a time-based transition
// stays smooth however the page is scrolled (a scroll-linked one steps with every wheel notch and can stop half-faded).
// Hooks: section headings and ledes, [data-reveal], each child of [data-reveal-children] (children added later, like
// the stats and projects, are watched too), and [data-draw], whose line draws itself. Blocks already on screen are shown
// at once, so nothing flickers; with reduced motion, or without IntersectionObserver, nothing is hidden at all.
const TARGETS = "section > .wrap > h2, section > .wrap > .lede, [data-reveal], [data-reveal-children] > *, [data-draw]";
const STAGGER_MS = 70;

export function initReveal(doc: Document = document): void {
  const win = doc.defaultView;
  if (!win || typeof IntersectionObserver !== "function" || win.matchMedia("(prefers-reduced-motion: reduce)").matches)
    return;

  // Blocks entering together settle one after another, in page order.
  const io = new IntersectionObserver(
    (entries) => {
      entries
        .filter((e) => e.isIntersecting)
        .forEach((e, i) => {
          (e.target as HTMLElement).style.animationDelay = `${i * STAGGER_MS}ms`;
          e.target.setAttribute("data-shown", "reveal");
          io.unobserve(e.target);
        });
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  const watch = (el: Element) => {
    if (el.hasAttribute("data-shown")) return;
    if (el.getBoundingClientRect().top < win.innerHeight) el.setAttribute("data-shown", "");
    else io.observe(el);
  };

  doc.querySelectorAll(TARGETS).forEach(watch);
  const added = new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n instanceof win.Element) watch(n);
  });
  doc.querySelectorAll("[data-reveal-children]").forEach((c) => added.observe(c, { childList: true }));
  // Only now may unshown blocks be hidden: everything on screen is already marked shown.
  doc.documentElement.setAttribute("data-motion", "");
}
