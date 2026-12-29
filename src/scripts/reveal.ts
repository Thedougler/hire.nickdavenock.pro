// Scroll reveal. Each block settles into place once, as it comes into view, on its own clock: a time-based transition
// stays smooth however the page is scrolled (a scroll-linked one steps with every wheel notch and can stop half-faded).
// Hooks: section headings and ledes, [data-reveal] and each child of [data-reveal-children]. Blocks already on screen are
// shown at once, so nothing flickers. A jump to a section shows everything first, so it never lands on an empty screen.
// With reduced motion, or without IntersectionObserver, nothing is hidden at all.
const TARGETS = "section > .wrap > h2, section > .wrap > .lede, [data-reveal], [data-reveal-children] > *";

export function initReveal(doc: Document = document): void {
  const win = doc.defaultView;
  if (!win || typeof IntersectionObserver !== "function" || win.matchMedia("(prefers-reduced-motion: reduce)").matches)
    return;

  let still = false; // the visitor has jumped, so nothing waits any more
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.setAttribute("data-shown", "reveal");
        io.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  const watch = (el: Element) => {
    if (el.hasAttribute("data-shown")) return;
    if (still || el.getBoundingClientRect().top < win.innerHeight) el.setAttribute("data-shown", "");
    else io.observe(el);
  };
  const showAll = () => {
    still = true;
    io.disconnect();
    doc.querySelectorAll(TARGETS).forEach(watch);
  };
  doc.addEventListener("click", (e) => {
    if ((e.target as Element).closest?.('a[href^="#"]')) showAll();
  });
  win.addEventListener("hashchange", showAll);

  doc.querySelectorAll(TARGETS).forEach(watch);
  // Only now may unshown blocks be hidden: everything on screen is already marked shown.
  doc.documentElement.setAttribute("data-motion", "");
}
