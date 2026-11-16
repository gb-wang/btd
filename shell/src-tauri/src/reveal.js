// btd's viewer (browser.rs, InAppBrowser.swift): a page comes into focus as it loads. It starts
// blurred and dim, sharpens part way once the document is parsed, and is clear when everything
// has loaded, or after four seconds on a page that never finishes. With reduced motion it only
// fades in. It runs before the page's own scripts and sets inline styles on <html>, which it
// removes when it is done, so the page is left exactly as it was written.
(() => {
  if (window.top !== window) return;
  const root = document.documentElement;
  if (!root || root.hasAttribute("data-btd-reveal")) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EASE = "cubic-bezier(.23,1,.32,1)";
  // Blur radius and opacity at each stage: opening, parsed, loaded.
  const STAGES = [[calm ? 0 : 18, 0.35], [calm ? 0 : 7, 0.85], [0, 1]];
  let stage = -1, done = false, cap = 0;
  const set = (name, value) => root.style.setProperty(name, value, "important");
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(cap);
    for (const name of ["filter", "-webkit-filter", "opacity", "transition", "will-change"]) root.style.removeProperty(name);
    root.removeAttribute("data-btd-reveal");
  };
  const go = (next) => {
    if (done || next <= stage) return;
    stage = next;
    const [blur, opacity] = STAGES[next];
    if (!calm) set("filter", `blur(${blur}px)`);
    set("opacity", String(opacity));
    // The last stage ends the effect; a transition that never runs must not leave styles behind.
    if (next === 2) setTimeout(finish, 700);
  };
  root.setAttribute("data-btd-reveal", "");
  go(0);
  set("will-change", "filter, opacity");
  // The opening state has to be computed before a transition can start from it.
  void getComputedStyle(root).opacity;
  set("transition", `filter 520ms ${EASE}, opacity 320ms ${EASE}`);
  if (document.readyState !== "loading") go(document.readyState === "complete" ? 2 : 1);
  document.addEventListener("DOMContentLoaded", () => go(1), { once: true });
  addEventListener("load", () => go(2), { once: true });
  cap = setTimeout(() => go(2), 4000);
})();
