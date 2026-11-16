// btd's viewer (browser.rs, InAppBrowser.swift): a page wider than the window is scaled to fit,
// so it shows whole instead of scrolling sideways with its left edge cut off. It measures the
// page at its own size and sets CSS zoom on <html> only when content overflows the width; pages
// that fit, or that hide their own sideways overflow, are left alone. It never goes below 40%.
// It refits on resize and once fonts and images have loaded, never while the page animates.
(() => {
  if (window.top !== window) return;
  const root = document.documentElement;
  const MIN = 0.4;
  let timer = 0;
  const hidden = (el) => el && /hidden|clip/.test(getComputedStyle(el).overflowX);
  const fit = () => {
    if (!document.body || hidden(root) || hidden(document.body)) return;
    const x = scrollY / Math.max(1, root.scrollHeight);
    root.style.removeProperty("zoom");
    // Zoom widens the layout too, so centred content moves and may still overflow: measure again.
    let zoom = 1;
    for (let pass = 0; pass < 5 && zoom > MIN; pass++) {
      const view = root.clientWidth, wide = root.scrollWidth;
      if (wide <= view + 2) break;
      zoom = Math.max(MIN, zoom * view / wide - 0.005);
      root.style.setProperty("zoom", String(zoom));
    }
    if (zoom < 1) scrollTo(0, x * root.scrollHeight);
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(fit, 120); };
  const start = () => {
    fit();
    addEventListener("resize", later);
    addEventListener("load", fit, { once: true });
    if (document.fonts) document.fonts.ready.then(fit);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", start, { once: true }); else start();
})();
