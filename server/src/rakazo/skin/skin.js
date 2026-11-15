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
// instead of the browser's: on a message, React, Reply, Mark as Unread, Copy Message and Download
// as Markdown; Copy for selected text, Open and Copy for a link or image, the edit commands in a
// field (docs/DESIGN.md#context-menus). It is drawn with rakazo's theme tokens. With a mouse,
// rakazo's hover buttons beside a message are hidden, since the menu holds them; React, Reply and
// Mark as Unread still go through those buttons, so rakazo does the work (docs/RAKAZO.md,
// "Right-click in the frame").
// Files dropped anywhere on a chat attach to its composer, as a drop on the composer itself does.
// Inside btd's frame, rakazo's browser notifications go to btd, which posts them as system
// notifications in its Mac and iOS apps (docs/RAKAZO.md, "Notifications").
(() => {
  try {
    const key = "rakazo.uiAppearance";
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "dark");
  } catch {}
  if (window.parent === window) return;
  framedInsets();
  notifications(window.name !== "btd-rakazo-settings");
  if (window.name === "btd-rakazo-settings") embed();
  contextMenu();
  fileDrop();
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

  // Rakazo raises its alerts with the web's Notification API, which the shells' web views lack and
  // a frame may not be allowed. This stand-in is always granted and posts each one to btd instead;
  // btd sends a click back, and rakazo's own onclick opens the chat. The settings frame runs a
  // second copy of rakazo, so there it stays quiet and only the Agents frame notifies.
  function notifications(forward) {
    const shown = new Map();
    let count = 0;
    const btd = (location.ancestorOrigins && location.ancestorOrigins[0]) || "*";
    // Its own listener list: a plain EventTarget's dispatch would call onclick in some engines and not in others.
    class BtdNotification {
      static get permission() { return "granted"; }
      static requestPermission(callback) { if (typeof callback === "function") callback("granted"); return Promise.resolve("granted"); }
      constructor(title, options = {}) {
        this.listeners = { click: new Set(), close: new Set(), show: new Set(), error: new Set() };
        this.title = String(title);
        this.body = options.body == null ? "" : String(options.body);
        this.tag = options.tag == null ? "" : String(options.tag);
        this.data = options.data;
        this.onclick = this.onclose = this.onshow = this.onerror = null;
        this.id = ++count + "-" + Date.now();
        if (!forward) return;
        shown.set(this.id, this);
        if (shown.size > 50) shown.delete(shown.keys().next().value);
        window.parent.postMessage({ source: "btd-rakazo", notification: { id: this.id, title: this.title, body: this.body, tag: this.tag } }, btd);
      }
      addEventListener(type, listener) { this.listeners[type]?.add(listener); }
      removeEventListener(type, listener) { this.listeners[type]?.delete(listener); }
      fire(type) {
        const event = new Event(type);
        const handler = this["on" + type];
        if (typeof handler === "function") handler.call(this, event);
        for (const listener of this.listeners[type] ?? []) typeof listener === "function" ? listener.call(this, event) : listener.handleEvent?.(event);
      }
      close() {
        if (shown.delete(this.id)) this.fire("close");
      }
    }
    try { Object.defineProperty(window, "Notification", { value: BtdNotification, configurable: true, writable: true }); } catch {}
    addEventListener("message", (event) => {
      const data = event.data;
      if (event.source !== window.parent || !data || data.source !== "btd" || typeof data.notificationClick !== "string") return;
      const notification = shown.get(data.notificationClick);
      if (notification) notification.fire("click");
    });
  }

  function framedInsets() {
    const style = document.createElement("style");
    style.textContent = "#root{padding:0!important}" +
      // A mouse reaches a message's actions by right-click; touch keeps rakazo's row under the bubble.
      "@media (hover:hover) and (pointer:fine){[data-testid=message-hover-rail]:has([data-testid=message-hover-actions]){visibility:hidden!important;pointer-events:none!important}}" +
      // While the menu works rakazo's own popovers, they open unseen.
      "html[data-btd-quiet] :is([role=dialog],[role=menu]):not([data-btd-menu]){opacity:0!important}" +
      "html[data-btd-dropping]::after{content:attr(data-btd-dropping);position:fixed;inset:8px;z-index:2147483646;display:grid;place-items:center;" +
      "border:1.5px dashed var(--ring);border-radius:16px;background:color-mix(in oklab,var(--background) 80%,transparent);color:var(--foreground);" +
      "font:500 14px/20px var(--font-sans);pointer-events:none}";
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
    const REACTIONS = ["👍", "👎", "❤️", "😂", "🎉", "😮"];

    // Rakazo's hover row: [React], Reply, More. Found by order, since its labels are translated.
    function rakazoActions(message) {
      const row = message.querySelector('[data-testid="message-hover-actions"]');
      const buttons = row ? [...row.querySelectorAll(":scope > button")] : [];
      if (buttons.length < 2) return null;
      return { react: buttons.length > 2 ? buttons[0] : null, reply: buttons[buttons.length - 2], more: buttons[buttons.length - 1] };
    }
    const quiet = (on) => { if (on) document.documentElement.dataset.btdQuiet = ""; else delete document.documentElement.dataset.btdQuiet; };
    const waitFor = (find, ms = 600) => new Promise((resolve) => {
      const start = performance.now();
      const look = () => { const found = find(); if (found || performance.now() - start > ms) resolve(found || null); else requestAnimationFrame(look); };
      look();
    });
    async function react(trigger, emoji) {
      quiet(true);
      try {
        trigger.click();
        const pick = await waitFor(() => [...document.querySelectorAll('[role="dialog"] button[aria-label]')].find((b) => b.getAttribute("aria-label") === emoji));
        if (pick) pick.click(); else trigger.click();
      } finally { setTimeout(() => quiet(false), 50); }
    }
    // More holds Reply, [Mark as unread], Copy; the middle item is there only while it applies.
    async function markUnread(trigger) {
      quiet(true);
      try {
        trigger.click();
        const items = await waitFor(() => { const found = document.querySelectorAll('[role="menu"]:not([data-btd-menu]) [role="menuitem"]'); return found.length ? [...found] : null; });
        if (items && items.length === 3) items[1].click();
        else if (items) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      } finally { setTimeout(() => quiet(false), 50); }
    }

    function messageMarkdown(message) {
      const bubbles = [...message.querySelectorAll('[data-testid="message-bot-bubble"], [data-testid="message-user-bubble"]')];
      return (bubbles.length ? bubbles : [message]).map((b) => toMarkdown(b).trim()).filter(Boolean).join("\n\n");
    }
    // Rakazo draws a message from Markdown; this writes the drawn message back as Markdown.
    // Buttons, icons and hidden labels (copy buttons, a code block's language bar) are left out.
    function toMarkdown(root) {
      const skip = (el) => el.matches("button, svg, script, style, [aria-hidden='true'], [hidden], .sr-only, .rk-sr-only, [role='status'], [role='toolbar']");
      const inline = (node) => {
        if (node.nodeType === 3) return node.textContent.replace(/\s+/g, " ");
        if (node.nodeType !== 1 || skip(node)) return "";
        const tag = node.tagName.toLowerCase();
        const inner = () => [...node.childNodes].map(inline).join("");
        if (tag === "br") return "  \n";
        if (tag === "strong" || tag === "b") { const t = inner(); return t.trim() ? `**${t.trim()}**` : t; }
        if (tag === "em" || tag === "i") { const t = inner(); return t.trim() ? `*${t.trim()}*` : t; }
        if (tag === "del" || tag === "s") return `~~${inner()}~~`;
        if (tag === "code") { const t = node.textContent; const fence = t.includes("`") ? "``" : "`"; return `${fence}${t}${fence}`; }
        if (tag === "a") { const t = inner().trim(); const href = node.getAttribute("href") || ""; return href && t !== href ? `[${t || href}](${href})` : t || href; }
        if (tag === "img") { const src = node.getAttribute("src") || ""; const alt = node.getAttribute("alt") || ""; return src.startsWith("data:") ? (alt ? `*${alt}*` : "") : `![${alt}](${src})`; }
        if (blockTags.has(tag)) return "\n" + block(node).trim() + "\n";
        return inner();
      };
      const blockTags = new Set(["p", "div", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "hr", "table", "figure", "details", "summary"]);
      const list = (node, ordered, depth) => {
        let n = Number(node.getAttribute("start") || 1);
        return [...node.children].filter((li) => li.tagName === "LI").map((li) => {
          const marker = ordered ? `${n++}. ` : "- ";
          const box = li.querySelector(":scope > input[type=checkbox], :scope > p > input[type=checkbox]");
          const check = box ? (box.checked ? "[x] " : "[ ] ") : "";
          const parts = [];
          let text = "";
          for (const child of li.childNodes) {
            if (child.nodeType === 1 && (child.tagName === "UL" || child.tagName === "OL")) {
              if (text.trim()) parts.push(text.trim()); text = "";
              parts.push(list(child, child.tagName === "OL", depth + 1));
            } else if (!(child.nodeType === 1 && child.matches("input[type=checkbox]"))) text += child.nodeType === 1 && child.tagName === "P" ? inline(child).trim() + "\n" : inline(child);
          }
          if (text.trim()) parts.push(text.trim());
          const pad = "  ".repeat(depth);
          const [first = "", ...rest] = parts;
          return pad + marker + check + first.replace(/\n/g, "\n" + pad + "  ") + rest.map((r) => "\n" + (r.startsWith(pad + "  ") ? r : r.replace(/^/gm, pad + "  "))).join("");
        }).join("\n");
      };
      const table = (node) => {
        // Cells by their text: a sortable head keeps its label inside a button.
        const rows = [...node.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => (c.textContent || "").trim().replace(/\s+/g, " ").replace(/\|/g, "\\|")));
        if (!rows.length) return "";
        const width = Math.max(...rows.map((r) => r.length));
        const line = (r) => "| " + Array.from({ length: width }, (_, i) => r[i] || "").join(" | ") + " |";
        return [line(rows[0]), "| " + Array(width).fill("---").join(" | ") + " |", ...rows.slice(1).map(line)].join("\n");
      };
      const block = (node) => {
        const out = [];
        let run = "";
        const flush = () => { if (run.trim()) out.push(run.trim().replace(/[ \t]+\n/g, (m) => m.endsWith("  \n") ? m : "\n").replace(/[ \t]{2,}/g, " ")); run = ""; };
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) { run += inline(child); continue; }
          if (skip(child)) continue;
          const tag = child.tagName.toLowerCase();
          if (!blockTags.has(tag)) { run += inline(child); continue; }
          flush();
          if (/^h[1-6]$/.test(tag)) out.push("#".repeat(Number(tag[1])) + " " + inline(child).trim());
          else if (tag === "p" || tag === "summary") out.push(inline(child).trim());
          else if (tag === "ul" || tag === "ol") out.push(list(child, tag === "ol", 0));
          else if (tag === "pre") {
            const code = child.querySelector("code") || child;
            const lang = ((code.className || "").match(/language-([\w+#-]+)/) || [])[1] || "";
            const text = code.textContent.replace(/\n$/, "");
            const fence = text.includes("```") ? "````" : "```";
            out.push(fence + lang + "\n" + text + "\n" + fence);
          } else if (tag === "blockquote") out.push(block(child).trim().replace(/^/gm, "> "));
          else if (tag === "hr") out.push("---");
          else if (tag === "table") out.push(table(child));
          // Rakazo draws a table as a card with its own head and footer: only the table counts.
          else if (child.matches("[class*='table']") && child.querySelector("table")) out.push(table(child.querySelector("table")));
          else out.push(block(child).trim());
        }
        flush();
        return out.filter(Boolean).join("\n\n");
      };
      return block(root).replace(/\n{3,}/g, "\n\n");
    }
    function messageFileName(message) {
      const time = message.querySelector("time[datetime]");
      const at = new Date(time ? time.getAttribute("datetime") : Date.now());
      const when = isNaN(at) ? new Date() : at;
      const pad = (n) => String(n).padStart(2, "0");
      const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}.${pad(when.getMinutes())}`;
      const chat = (document.title || "").split(/\s[·|–—-]\s/)[0].replace(/[\/\\:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
      return `${chat || "Message"} ${stamp}.md`;
    }
    // A Blob link with a name: btd's Mac app saves it to the downloads folder without asking.
    function download(text, name) {
      const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/markdown;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url; a.download = name; a.style.display = "none";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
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
        const actions = rakazoActions(message);
        const markdown = messageMarkdown(message);
        if (actions && actions.react) list.unshift({ reactions: REACTIONS, run: (emoji) => react(actions.react, emoji) }, null);
        if (actions) list.push(null, { label: "Reply", run: () => actions.reply.click() });
        if (actions && actions.more) list.push({ label: "Mark as Unread", run: () => markUnread(actions.more) });
        if (markdown) list.push(null,
          { label: "Copy Message", run: () => copy(markdown) },
          { label: "Download as Markdown", run: () => download(markdown, messageFileName(message)) });
      }
      if (!list.length) list.push({ label: "Back", disabled: history.length < 2, run: () => history.back() }, { label: "Reload Agents", keys: keys("R"), run: () => location.reload() });
      return list;
    }

    function show(x, y, entries) {
      close();
      popup = document.createElement("div");
      popup.setAttribute("role", "menu");
      popup.dataset.btdMenu = "";
      popup.style.cssText = "position:fixed;z-index:2147483647;min-width:204px;max-width:320px;padding:4px;border-radius:12px;" +
        "background:var(--popover);color:var(--popover-foreground);border:1px solid var(--border);font:13px/18px var(--font-sans);" +
        "box-shadow:0 0 0 1px #ffffff10,0 4px 8px -4px #0000000a,0 16px 24px -8px #0000000f;outline:none";
      const items = [];
      let last = null;
      for (const entry of entries) {
        if (!entry) { if (last && (last.label || last.reactions)) { const hr = document.createElement("div"); hr.setAttribute("role", "separator"); hr.style.cssText = "height:1px;margin:4px 0;background:var(--border)"; popup.appendChild(hr); } last = entry; continue; }
        last = entry;
        if (entry.reactions) {
          const strip = document.createElement("div");
          strip.setAttribute("role", "group"); strip.setAttribute("aria-label", "React");
          strip.style.cssText = "display:flex;justify-content:space-between;gap:2px;padding:2px";
          for (const emoji of entry.reactions) {
            const b = document.createElement("div");
            b.setAttribute("role", "menuitem"); b.setAttribute("aria-label", emoji); b.tabIndex = -1; b.textContent = emoji;
            b.style.cssText = "display:grid;place-items:center;width:32px;height:32px;border-radius:8px;font-size:18px;line-height:1;cursor:default;outline:none";
            const choose = () => { close(); Promise.resolve(entry.run(emoji)).catch(() => {}); };
            b.addEventListener("click", choose);
            b.addEventListener("pointerenter", () => b.focus());
            b.addEventListener("focus", () => { b.style.background = "var(--accent)"; });
            b.addEventListener("blur", () => { b.style.background = ""; });
            b.choose = choose;
            strip.appendChild(b);
            items.push(b);
          }
          popup.appendChild(strip);
          continue;
        }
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
        if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && at >= 0 && live[at].parentElement.getAttribute("role") === "group") { e.preventDefault(); const n = live.length; live[(at + (e.key === "ArrowRight" ? 1 : -1) + n) % n].focus(); }
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = live.length; if (n) live[((at < 0 ? (e.key === "ArrowDown" ? -1 : 0) : at) + (e.key === "ArrowDown" ? 1 : -1) + n) % n].focus(); }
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

  // Rakazo takes a drop only on its composer. A drop anywhere else on a chat gives the files to the
  // composer's own file field, as its paperclip does, so they attach the same way.
  function fileDrop() {
    const files = (event) => !!event.dataTransfer && [...(event.dataTransfer.types || [])].includes("Files");
    const field = () => { const input = document.querySelector('[data-testid="composer-bar"] input[type="file"]'); return input && !input.disabled ? input : null; };
    let depth = 0;
    const done = () => { depth = 0; delete document.documentElement.dataset.btdDropping; };
    addEventListener("dragenter", (event) => {
      if (!files(event) || !field()) return;
      depth += 1;
      document.documentElement.dataset.btdDropping = "Drop to attach";
    });
    addEventListener("dragleave", (event) => { if (files(event) && (depth = Math.max(0, depth - 1)) === 0) done(); });
    addEventListener("dragend", done);
    addEventListener("dragover", (event) => {
      if (event.defaultPrevented || !files(event) || !field()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    });
    addEventListener("drop", (event) => {
      done();
      if (event.defaultPrevented || !files(event)) return;
      const input = field();
      event.preventDefault();
      const dropped = event.dataTransfer.files;
      if (!input || !dropped || !dropped.length) return;
      try { input.files = dropped; } catch {
        const copy = new DataTransfer();
        for (const file of dropped) copy.items.add(file);
        input.files = copy.files;
      }
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const composer = document.querySelector('[data-testid="composer-field"]');
      if (composer) composer.focus();
    });
  }
})();
