// The Mac viewer's only chrome (browser.rs). The window has no title bar: the page runs edge to
// edge under the traffic lights, and a small floating bar at the top holds Back, the page's title,
// Reload and Open in Browser. The bar shows while the pointer is near the top of the window and
// for a moment after a page opens, then fades away. Dragging the bar (or the window's top edge)
// moves the window and a double click zooms it, through Tauri's drag region: the viewer's
// capability (capabilities/viewer.json) allows those two commands and nothing else. It lives in
// a shadow root, so the page's styles never reach it.
(() => {
  if (window.top !== window || document.querySelector("btd-viewer-chrome")) return;
  const SHOW_NEAR = 72;
  const host = document.createElement("btd-viewer-chrome");
  host.setAttribute("data-tauri-drag-region", "deep");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>
    :host { all: initial; position: fixed; inset: 0 0 auto 0; height: 0; z-index: 2147483647; }
    .edge { position: fixed; inset: 0 0 auto 0; height: 10px; }
    .bar {
      position: fixed; top: 9px; left: 50%; display: flex; align-items: center; gap: 2px;
      height: 32px; max-width: min(560px, calc(100vw - 180px)); padding: 0 4px; box-sizing: border-box;
      transform: translate(-50%, -6px); opacity: 0; pointer-events: none;
      transition: opacity 160ms cubic-bezier(.23,1,.32,1), transform 160ms cubic-bezier(.23,1,.32,1);
      border-radius: 999px; color: #ededed; background: rgba(24, 24, 24, .72);
      border: 1px solid rgba(255, 255, 255, .09);
      box-shadow: 0 8px 24px rgba(0, 0, 0, .28), 0 1px 2px rgba(0, 0, 0, .2);
      -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6);
      font: 500 12.5px/1 "Geist", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
      -webkit-user-select: none; user-select: none; cursor: default;
    }
    .bar.on { opacity: 1; transform: translate(-50%, 0); pointer-events: auto; }
    .title { flex: 1 1 auto; min-width: 0; padding: 0 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: #a1a1a1; }
    button {
      all: unset; flex: none; display: grid; place-items: center; width: 24px; height: 24px;
      border-radius: 999px; color: #ededed; transition: background-color 120ms ease-out, transform 120ms ease-out;
    }
    button:hover { background: rgba(255, 255, 255, .1); }
    button:active { transform: scale(.94); }
    button:disabled { opacity: .35; background: none; }
    button:focus-visible { outline: 2px solid #52a8ff; outline-offset: 1px; }
    svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    @media (prefers-reduced-motion: reduce) { .bar { transition: opacity 120ms linear; transform: translate(-50%, 0); } }
  </style>
  <div class="edge"></div>
  <div class="bar" role="toolbar" aria-label="Page">
    <button class="back" aria-label="Back" title="Back"><svg viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg></button>
    <span class="title"></span>
    <button class="reload" aria-label="Reload" title="Reload"><svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.8v2.7h-2.7"/></svg></button>
    <button class="open" aria-label="Open in Browser" title="Open in Browser"><svg viewBox="0 0 16 16"><path d="M9.5 3H13v3.5M13 3 7.5 8.5M11.5 9.5V13H3V4.5h3.5"/></svg></button>
  </div>`;
  const bar = shadow.querySelector(".bar");
  const title = shadow.querySelector(".title");
  const back = shadow.querySelector(".back");
  let hold = 0, inside = false;
  const set = (on) => {
    if (on) {
      title.textContent = document.title || location.host;
      back.disabled = history.length < 2;
    }
    bar.classList.toggle("on", on);
  };
  const flash = () => { set(true); clearTimeout(hold); hold = setTimeout(() => { if (!inside) set(false); }, 2200); };
  back.addEventListener("click", () => history.back());
  shadow.querySelector(".reload").addEventListener("click", () => location.reload());
  shadow.querySelector(".open").addEventListener("click", () => {
    location.href = "btd-shell://external?url=" + encodeURIComponent(location.href);
  });
  bar.addEventListener("pointerenter", () => { inside = true; });
  bar.addEventListener("pointerleave", () => { inside = false; });
  addEventListener("pointermove", (e) => {
    const near = e.clientY < SHOW_NEAR;
    if (near !== bar.classList.contains("on") && (near || !inside)) { clearTimeout(hold); set(near); }
  }, { passive: true });
  document.addEventListener("pointerleave", () => { if (!inside) set(false); });
  addEventListener("pageshow", flash);
  const mount = () => { document.documentElement.appendChild(host); flash(); };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", mount, { once: true }); else mount();
})();
