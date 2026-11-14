// btd's script for rakazo, loaded before rakazo's own theme bootstrap (server/src/rakazo/front.ts).
// It does two things: starts rakazo in dark, as btd runs, unless the viewer chose otherwise, and,
// when btd frames the app, tells btd the route and title so the tab reopens where it was.
(() => {
  try {
    const key = "rakazo.uiAppearance";
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "dark");
  } catch {}
  if (window.parent === window) return;
  let last = "";
  const report = () => {
    const path = location.pathname + location.search + location.hash;
    const message = { source: "btd-rakazo", path, title: document.title };
    const key = path + "\n" + document.title;
    if (key === last) return;
    last = key;
    // btd's page decides whether to listen; the route is not secret, but name no target origin it cannot know.
    window.parent.postMessage(message, "*");
  };
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      queueMicrotask(report);
      return result;
    };
  }
  addEventListener("popstate", report);
  addEventListener("hashchange", report);
  addEventListener("load", () => {
    report();
    const title = document.querySelector("title");
    if (title) new MutationObserver(report).observe(title, { childList: true, characterData: true, subtree: true });
  });
})();
