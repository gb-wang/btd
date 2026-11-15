// btd's viewer (browser.rs, InAppBrowser.swift): a Markdown file shows as a page instead of raw
// text. It runs in every document the viewer loads and acts only on one served as text/markdown,
// or as plain text with a .md name. Everything is escaped; links keep only http(s), mailto and
// relative addresses.
(() => {
  const md = /\.(md|markdown)$/i.test(location.pathname);
  const run = () => {
    const type = (document.contentType || "").toLowerCase();
    if (!(type === "text/markdown" || type === "text/x-markdown" || (md && type === "text/plain"))) return;
    const source = (document.body && (document.body.innerText || document.body.textContent)) || "";
    document.documentElement.innerHTML = "<head><meta name=viewport content='width=device-width,initial-scale=1'><title></title><style>" + STYLE + "</style></head><body><article></article></body>";
    document.title = (source.match(/^#\s+(.+)$/m) || [, decodeURIComponent(location.pathname.split("/").pop() || "")])[1].trim();
    document.querySelector("article").innerHTML = render(source);
  };

  const STYLE = ":root{color-scheme:light dark;--fg:#171717;--muted:#666;--line:#e5e5e5;--code:#f5f5f5;--link:#0062d1}" +
    "@media (prefers-color-scheme:dark){:root{--fg:#ededed;--muted:#a1a1a1;--line:#2e2e2e;--code:#1a1a1a;--link:#52a8ff}}" +
    "body{margin:0;background:Canvas;color:var(--fg);font:16px/1.65 -apple-system,BlinkMacSystemFont,'Geist',system-ui,sans-serif}" +
    "article{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1,h2,h3,h4{line-height:1.25;margin:1.6em 0 .6em}h1{font-size:2em;margin-top:0}" +
    "h2{font-size:1.45em;border-bottom:1px solid var(--line);padding-bottom:.3em}a{color:var(--link)}code{font:.9em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);padding:.15em .35em;border-radius:4px}" +
    "pre{background:var(--code);padding:14px 16px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}blockquote{margin:0;padding:0 1em;color:var(--muted);border-left:3px solid var(--line)}" +
    "table{border-collapse:collapse;display:block;overflow:auto}th,td{border:1px solid var(--line);padding:6px 12px;text-align:left}hr{border:0;border-top:1px solid var(--line);margin:2em 0}img{max-width:100%}li+li{margin-top:.25em}";

  function escape(text) { return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
  function safeUrl(url) { return /^(https?:|mailto:|\/|\.|#)/i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : "#"; }
  function inline(text) {
    const codes = [];
    let out = escape(text).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => `<img alt="${alt}" src="${safeUrl(url)}">`)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${safeUrl(url)}">${label}</a>`)
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, url) => `${pre}<a href="${url}">${url}</a>`)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>").replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, "$1<em>$2</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>");
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  }
  function render(source) {
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    const html = [];
    let i = 0;
    const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (/^\s*$/.test(line)) { i++; continue; }
      if ((m = line.match(/^(\s*)(```|~~~)\s*([\w+-]*)/))) {
        const fence = m[2], body = [];
        for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) body.push(lines[i]);
        i++;
        html.push(`<pre><code>${escape(body.join("\n"))}</code></pre>`);
        continue;
      }
      if ((m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) { html.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push("<hr>"); i++; continue; }
      if (/^\s*>/.test(line)) {
        const body = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ""));
        html.push(`<blockquote>${render(body.join("\n"))}</blockquote>`);
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        const head = cells(line);
        const rows = [];
        for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
        html.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
        continue;
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d/.test(line);
        const items = [];
        for (; i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length)); i++) {
          const item = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (item && item[1].length < 2) {
            if (/\d/.test(item[2]) !== ordered) break; // A list of the other kind starts here.
            items.push([item[3]]);
          } else items[items.length - 1].push(lines[i].trim());
        }
        const li = (parts) => {
          const [first, ...rest] = parts;
          const task = first.match(/^\[([ xX])\]\s+(.*)$/);
          const head = task ? `<input type=checkbox disabled${task[1] === " " ? "" : " checked"}> ${inline(task[2])}` : inline(first);
          return `<li>${head}${rest.length ? render(rest.join("\n")) : ""}</li>`;
        };
        html.push(`<${ordered ? "ol" : "ul"}>${items.map(li).join("")}</${ordered ? "ol" : "ul"}>`);
        continue;
      }
      const para = [];
      for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|\s*>|\s*([-*+]|\d+[.)])\s+)/.test(lines[i]); i++) para.push(lines[i].trim());
      if (!para.length) { para.push(line.trim()); i++; }
      html.push(`<p>${para.map(inline).join(" ")}</p>`);
    }
    return html.join("\n");
  }
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", run, { once: true }); else run();
})();
