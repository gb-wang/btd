// btd's script for rakazo, loaded before rakazo's own theme bootstrap (server/src/rakazo/front.ts).
// It starts rakazo in dark, as btd runs, unless the viewer chose otherwise, and, when btd frames
// the app, tells btd the route and title so the tab reopens where it was.
// In btd › Settings › Agents the frame is named "btd-rakazo-settings": the script then links
// embed.css, which draws only the settings section, reports rakazo's settings nav so btd can show
// it as tabs, and opens the section btd asks for (docs/RAKAZO.md, "Settings in btd").
(() => {
  try {
    const key = "rakazo.uiAppearance";
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "dark");
  } catch {}
  if (window.parent === window) return;
  if (window.name === "btd-rakazo-settings") embed();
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

  function embed() {
    document.documentElement.dataset.btdEmbed = "settings";
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/btd-skin/embed.css";
    document.head.appendChild(link);
    // The nav stays in the page, hidden; its buttons are how a section opens without a reload.
    let reported = "";
    const reportSections = () => {
      const buttons = document.querySelectorAll('[data-testid="settings-nav"] [data-testid^="settings-nav-"]');
      const sections = [...buttons].map((b) => ({ id: b.dataset.testid.slice("settings-nav-".length), label: (b.textContent || "").trim() }));
      const key = JSON.stringify(sections);
      if (!sections.length || key === reported) return;
      reported = key;
      window.parent.postMessage({ source: "btd-rakazo", sections }, "*");
    };
    let queued = false;
    addEventListener("load", () => {
      reportSections();
      new MutationObserver(() => {
        if (queued) return;
        queued = true;
        setTimeout(() => { queued = false; reportSections(); }, 100);
      }).observe(document.body, { childList: true, subtree: true });
    });
    addEventListener("message", (event) => {
      if (event.source !== window.parent || !event.data || event.data.source !== "btd") return;
      const id = event.data.settings;
      if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(id)) return;
      const button = document.querySelector(`[data-testid="settings-nav-${id}"]`);
      if (button) button.click();
      else location.replace(`/app?settings=${id}`);
    });
  }
})();
