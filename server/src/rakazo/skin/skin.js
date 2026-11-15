// btd's script for rakazo, loaded before rakazo's own theme bootstrap (server/src/rakazo/front.ts).
// It starts rakazo in dark, as btd runs, unless the viewer chose otherwise, and, when btd frames
// the app, tells btd the route and title so the tab reopens where it was.
// In btd › Settings › Agents the frame is named "btd-rakazo-settings": the script then links
// embed.css, which draws only the settings section, reports rakazo's settings nav so btd can show
// it as tabs, and opens the section btd asks for (docs/RAKAZO.md, "Settings in btd").
// Inside btd's frame the app drops its own safe-area padding: btd's page already keeps clear of
// the status bar and the Home indicator, so on a phone rakazo would leave the same gaps again
// (docs/RAKAZO.md, "On a phone").
// Inside btd's frame, a right-click that rakazo's own menus do not take gets btd's small menu
// instead of the browser's: Copy for a message or selected text, Open and Copy for a link or image,
// the edit commands in a field (docs/DESIGN.md#context-menus). It is drawn with rakazo's theme
// tokens and finds a message only by data-message-id and its bubble's test id.
(() => {
  try {
    const key = "rakazo.uiAppearance";
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "dark");
  } catch {}
  if (window.parent === window) return;
  framedInsets();
  if (window.name === "btd-rakazo-settings") embed();
  contextMenu();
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

  function framedInsets() {
    const style = document.createElement("style");
    style.textContent = "#root{padding:0!important}";
    document.head.appendChild(style);
  }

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

  function contextMenu() {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const keys = (k, shift) => (mac ? (shift ? "⇧" : "") + "⌘" + k : "Ctrl+" + (shift ? "Shift+" : "") + k);
    const copy = async (text) => {
      try { await navigator.clipboard.writeText(text); return; } catch {}
      const field = document.createElement("textarea");
      field.value = text; field.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(field); field.select();
      try { document.execCommand("copy"); } finally { field.remove(); }
    };
    const open = (url) => window.open(url, "_blank", "noopener");
    let popup = null;
    const close = () => { if (popup) { popup.remove(); popup = null; } };

    function entriesFor(target) {
      const field = target.closest("input, textarea, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']");
      if (field && !(field instanceof HTMLInputElement && !/^(text|search|url|email|tel|password|number|)$/.test(field.type))) {
        const plain = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
        const ro = plain && (field.readOnly || field.disabled);
        const selection = () => plain ? field.value.slice(field.selectionStart || 0, field.selectionEnd || 0) : String(document.getSelection() || "");
        const has = !!selection();
        const run = (name) => () => { field.focus(); document.execCommand(name); };
        return [
          { label: "Undo", keys: keys("Z"), disabled: ro, run: run("undo") },
          { label: "Redo", keys: keys("Z", true), disabled: ro, run: run("redo") },
          null,
          { label: "Cut", keys: keys("X"), disabled: ro || !has, run: async () => { await copy(selection()); field.focus(); document.execCommand("delete"); } },
          { label: "Copy", keys: keys("C"), disabled: !has, run: () => copy(selection()) },
          { label: "Paste", keys: keys("V"), disabled: ro || !(navigator.clipboard && navigator.clipboard.readText), run: async () => {
            const text = await navigator.clipboard.readText().catch(() => null);
            if (text != null) { field.focus(); document.execCommand("insertText", false, text); }
          } },
          null,
          { label: "Select All", keys: keys("A"), run: () => { field.focus(); if (plain) field.select(); else document.execCommand("selectAll"); } },
        ];
      }
      const list = [];
      const selected = String(document.getSelection() || "").trim() ? String(document.getSelection()) : "";
      if (selected) list.push({ label: "Copy", keys: keys("C"), run: () => copy(selected) });
      const link = target.closest("a[href]");
      if (link) list.push(null, { label: "Open Link", run: () => open(link.href) }, { label: "Copy Link Address", run: () => copy(link.href) });
      const image = target.closest("img[src]");
      if (image && !link) list.push(null, { label: "Open Image", run: () => open(image.src) }, { label: "Copy Image Address", run: () => copy(image.src) });
      const message = target.closest("[data-message-id]");
      if (message) {
        const bubble = message.querySelector('[data-testid="message-bot-bubble"], [data-testid="message-user-bubble"]') || message;
        const text = (bubble.innerText || "").trim();
        if (text && !selected) list.push(null, { label: "Copy Message", run: () => copy(text) });
      }
      if (!list.length) list.push({ label: "Back", disabled: history.length < 2, run: () => history.back() }, { label: "Reload Agents", keys: keys("R"), run: () => location.reload() });
      return list;
    }

    function show(x, y, entries) {
      close();
      popup = document.createElement("div");
      popup.setAttribute("role", "menu");
      popup.style.cssText = "position:fixed;z-index:2147483647;min-width:204px;max-width:320px;padding:4px;border-radius:12px;" +
        "background:var(--popover);color:var(--popover-foreground);border:1px solid var(--border);font:13px/18px var(--font-sans);" +
        "box-shadow:0 0 0 1px #ffffff10,0 4px 8px -4px #0000000a,0 16px 24px -8px #0000000f;outline:none";
      const items = [];
      let last = null;
      for (const entry of entries) {
        if (!entry) { if (last && last.label) { const hr = document.createElement("div"); hr.setAttribute("role", "separator"); hr.style.cssText = "height:1px;margin:4px 0;background:var(--border)"; popup.appendChild(hr); } last = entry; continue; }
        last = entry;
        const row = document.createElement("div");
        row.setAttribute("role", "menuitem"); row.tabIndex = -1;
        if (entry.disabled) row.setAttribute("aria-disabled", "true");
        row.style.cssText = "display:flex;align-items:center;gap:16px;height:32px;padding:0 8px;border-radius:6px;cursor:default;outline:none;" + (entry.disabled ? "opacity:.45" : "");
        const label = document.createElement("span"); label.textContent = entry.label; label.style.flex = "1"; row.appendChild(label);
        if (entry.keys) { const k = document.createElement("span"); k.textContent = entry.keys; k.style.cssText = "color:var(--muted-foreground);font-size:12px"; row.appendChild(k); }
        const choose = () => { if (entry.disabled) return; close(); Promise.resolve(entry.run()).catch(() => {}); };
        row.addEventListener("click", choose);
        row.addEventListener("pointerenter", () => row.focus());
        row.addEventListener("focus", () => { row.style.background = "var(--accent)"; });
        row.addEventListener("blur", () => { row.style.background = ""; });
        row.choose = choose;
        popup.appendChild(row);
        items.push(row);
      }
      while (popup.lastChild && popup.lastChild.getAttribute("role") === "separator") popup.lastChild.remove();
      document.body.appendChild(popup);
      const box = popup.getBoundingClientRect();
      popup.style.left = Math.max(8, Math.min(x, innerWidth - box.width - 8)) + "px";
      popup.style.top = (y + box.height + 8 > innerHeight ? Math.max(8, y - box.height) : y) + "px";
      popup.tabIndex = -1;
      popup.focus();
      popup.addEventListener("keydown", (e) => {
        const live = items.filter((r) => r.getAttribute("aria-disabled") !== "true");
        const at = live.indexOf(document.activeElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = live.length; if (n) live[((at < 0 ? (e.key === "ArrowDown" ? -1 : 0) : at) + (e.key === "ArrowDown" ? 1 : -1) + n) % n].focus(); }
        else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (at >= 0) live[at].choose(); }
        else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(); }
      });
    }

    // Bubbling, so rakazo's own menus (chats, bots) take the event first and mark it handled.
    addEventListener("contextmenu", (event) => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      event.preventDefault();
      if (popup && popup.contains(event.target)) return;
      let { clientX: x, clientY: y } = event;
      if (!x && !y) { const r = event.target.getBoundingClientRect(); x = r.left + 8; y = r.bottom; }
      show(x, y, entriesFor(event.target));
    });
    addEventListener("pointerdown", (e) => { if (popup && !popup.contains(e.target)) close(); }, true);
    addEventListener("scroll", close, true);
    addEventListener("blur", close);
    addEventListener("resize", close);
  }
})();
