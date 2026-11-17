# Agents: rakazo in btd

The Agents tab is the owner's self-hosted [rakazo](https://github.com/elie222/rakazo)
(Apache-2.0) at `https://a.hax429.me`, framed inside btd and drawn in btd's Geist skin.
Rakazo stays the whole product: bots, chats, groups, routines, memory, computers, pages and
sign-in. btd adds only the skin and the frame. Written November 14, 2026, against rakazo
v0.10.0.

Without rakazo set up, the tab says how to set it up. Settings › Agents holds rakazo's own
settings as tabs, plus an Instance tab with the address, the build and the release the skin was
last checked against (see "Settings in btd"). The earlier Hermes connection
was removed on November 14, 2026.

## What the owner wants

These are the owner's requirements, from November 14, 2026. Everything else in this document
serves them.

1. **The Agents tab is rakazo.** btd shows rakazo's own web UI as a tab, reused rather than
   rewritten.
2. **It looks like btd.** The UI uses Geist and btd's styles, so it matches the rest of btd.
3. **It talks to the owner's instance.** The instance is self-hosted at `https://a.hax429.me`.
4. **It survives updates.** The owner updates the instance about every two weeks. btd must
   stay compatible with each new rakazo release and keep its skin without rework.
5. **It feels like part of btd.** Today that means a tab in btd's navigation, btd's skin, and
   reopening at the last route. The owner has not yet said what deeper integration should
   mean, for example links between rakazo and btd's work items or calendar.

### Requests from before the switch to rakazo

Before choosing rakazo, the owner asked for four things on the Hermes page. The table records
where each stands in rakazo v0.10.0, since rakazo now supplies the chat UI.

| Request | In rakazo v0.10.0 | Still missing |
| --- | --- | --- |
| **Per-bot accent colour.** Messages the owner sends take the bot's colour; the bot's replies stay as they are, for readability. | Done by rakazo. Your bubbles take the bot's colour (`chatUserBubbleColors`), darkened until white text has enough contrast. Bot replies stay neutral. The skin's `--chat-user` applies only where a bot has no colour, such as groups and image avatars. | Not yet checked in the skinned UI with a real bot. |
| **Thumbnails for files.** | Partly. Images show inline. PDF, video and text files are cards that open a preview. | Thumbnails on file cards, for example a PDF's first page. |
| **Thumbnails for links.** | No. Links in web chats are plain links, with no preview card. | A preview card with the page's title, site and image. |
| **A "Space" like Claude's artifacts.** It collects every file and website all bots produce, and filters them. | Partly, as the Artifacts page. It covers files from every bot, filtered by bot, "made by bots", search and date, in a grid or list with previews. | Websites the bots link to or build; a filter by file type. Rakazo already uses "space" for a workspace, so this feature needs another name in btd. |

**Open decision.** The missing parts are changes to rakazo's own UI. btd could add them
through the front, but that would break requirement 4: they would depend on rakazo's
internals and could fail at any update. Two paths keep compatibility. One is to contribute
them upstream to rakazo. The other is to build them as a btd view over rakazo's API, which
also changes between releases. The owner has not chosen between them.

## Why the front exists

btd does not rebuild rakazo's web app. It serves the instance's own build through a small
front (`server/src/rakazo/front.ts`), so the client always matches the instance's API. When
the instance updates, the tab updates with it, and no btd release is needed to stay
compatible.

The front exists for four reasons:

1. **The frame.** Rakazo sends `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'none'`.
   The front drops the first and replaces only the `frame-ancestors` directive, naming btd's
   origins. The rest of the instance's policy passes unchanged.
2. **The skin** (requirement 2). The front links `/btd-skin/theme.css` and `/btd-skin/skin.js` into the app
   shell. It recognises the shell by its `<script src="/theme.js">` line, so a bot's shared
   page or a computer screen is never touched.
3. **The sign-in.** A framed app keeps its cookie only when it is same-site with btd. The
   front runs at `agents.gbwang.me`, under btd's domain, and forwards every request to the
   instance as if it came from the instance's own origin. It rewrites Origin, Referer,
   redirects and cookie domains, so rakazo's CSRF and origin checks still pass.
4. **Absolute paths.** Rakazo's paths (`/api`, `/rpc`, `/novnc`) are absolute and overlap
   btd's own `/api`. So the front listens on its own port, never under a path of btd's.

WebSockets, used by computer screens and live updates, are bridged with the cookie and the
instance's origin. Server-sent events stream straight through.

## The skin

`server/src/rakazo/skin/theme.css` sets only rakazo's public theme surface. That is its
semantic colour tokens, `--font-sans`, `--font-mono` and `--radius`, the same surface rakazo's
own `RAKAZO_THEME` writes. It uses no component selectors, so upstream changes to rakazo's
components keep the skin.

- **Colours.** btd's Geist dark steps in `html[data-theme="dark"]`, with a Geist light mapping
  for a viewer who switches rakazo to light.
- **Type.** Geist and Geist Mono, served by the front from btd's build
  (`web/dist/vendor/geist`) or from `node_modules` in development.
- **Radius.** 8px, which gives rakazo's scale 4px to 16px.
- **A list column.** `--sidebar` is Background 1 with a Gray 400 edge, as Calendar's day list:
  the frame sits in btd's workspace under btd's header, and rakazo's chat list reads as the
  page's list column beside btd's sidebar, which keeps the shape the owner gave it
  (DESIGN.md, One frame). It is a token, so it needs no hook.
- **Start in dark.** `skin.js` sets rakazo's appearance to dark the first time, as btd runs.
  It also posts the route and title to btd. The title names the open chat in btd's header. The tab stores only the route, and only from its
  own frame and origin, so the tab reopens where it was.

## Settings in btd

On November 14, 2026 the owner found rakazo's settings modal, drawn over the chat with its own
nav, too fragmented. They asked for rakazo's settings to live in btd › Settings instead, and
accepted that this needs a few of rakazo's hooks beyond its theme tokens.

- **Tabs.** Settings › Agents shows rakazo's settings sections as btd tabs (General, Models,
  Approvals, Vault, Memory, Voice, Usage, Organization in v0.10.0), followed by **Instance**.
  The frame reports rakazo's live nav, in rakazo's language. A section that a release adds, or
  one this deployment turns on, such as Wallet or Labs, appears without a btd change. Until the
  first report, btd shows v0.10.0's list. Without a reachable instance, only Instance shows.
- **One frame.** btd frames `/app?settings=<section>` from the front, in a frame named
  `btd-rakazo-settings` (`web/src/ui/settings/RakazoSettings.tsx`). For that frame only,
  `skin.js` links `/btd-skin/embed.css`. The stylesheet makes rakazo's settings dialog fill the
  frame and hides its nav, its scroll arrows and its close button. A btd tab opens its section
  by clicking rakazo's hidden nav button, so the page does not reload.
- **Rakazo's own ways in.** The gear, the menus and links to `?settings=` inside the Agents tab
  open btd › Settings › Agents at that section. The tab reopens at the same route without
  settings. A link from settings into rakazo itself, such as a bot's chat or Integrations,
  opens the Agents tab there. Escape closes rakazo's dialog, and btd opens it again.
- **Hooks.** `embed.css` and `skin.js` rely on `data-testid="user-settings"`,
  `settings-nav`, `settings-nav-<id>` and `settings-header`, on the `dialog-close` slot and on
  `?settings=<section>`. The skin check reports when a release drops one. Until the hook is
  fixed, the frame shows rakazo's own dialog, which still works.

## On a phone

Rakazo pads its `#root` by `env(safe-area-inset-*)`, so it keeps clear of the notch when it
runs alone. Inside btd's frame on an iPhone, WebKit gives the frame the same insets, so rakazo
left a second status-bar gap above its chat list and a Home-indicator gap above btd's tab bar.
btd's page already keeps clear of both. `skin.js` therefore sets `#root`'s padding to 0 in a
framed document, and only there. The owner asked for this on November 15, 2026. It is the one
layout hook outside settings, the right-click menu and file drops. The skin check notes when rakazo stops
padding `#root`.

## Opening fast

The tab should open at once. btd asks where rakazo is right after sign-in and keeps the answer for
the tab, so Agents draws its frame on a known address and warms the connection to the front. The
server answers from its last check of the instance's build and checks again behind it when that is
over a minute old. Once Agents has been open, or the pointer rests on its link in the sidebar, its
frame stays loaded while other pages show, so going back to Agents does not load rakazo again.

## Right-click in the frame

btd never shows the browser's context menu (DESIGN.md, Context menus), and the frame is another
origin, so `skin.js` handles right-clicks inside it. Rakazo's own menus (chats, bots) mark the
event handled and keep it. Any other right-click gets a small menu drawn with rakazo's theme tokens:
Copy for selected text, Open and Copy for a link or image, the edit commands in a field, else
Back and Reload. A message is found by `data-message-id` and its text by
`data-testid="message-bot-bubble"` or `message-user-bubble`.

On a message the menu holds what rakazo's hover row did, as the owner asked on November 15,
2026: a row of reactions, Reply, Mark as Unread, Copy Message and Download as Markdown. With a
mouse the hover row (`message-hover-rail` holding `message-hover-actions`) is hidden; touch keeps
it under the bubble. React, Reply and Mark as Unread click rakazo's own hidden buttons, found by
order (React, Reply, More), since their labels are translated, so rakazo still does the work;
its popovers open unseen meanwhile. Copy Message and Download as Markdown write the drawn
message back as Markdown, leaving out buttons and hidden labels. The file is named for the chat
and the message's time and saves as a download: in btd's Mac app straight to the folder in
Settings › General › Downloads (`~/Downloads` by default), without asking.

## Files dropped on a chat

Rakazo takes a dropped file only on its composer. `skin.js` takes a drop anywhere else in the
chat, shows "Drop to attach" while files are over it, and hands them to the composer's own file
field (`composer-bar`'s `input[type=file]`), so they attach as the paperclip's would; Enter sends
them. The Mac shell turns off Tauri's own drop handling so the page sees the drop.

The skin check notes when a release drops any hook these use; without them the menu still works
with fewer entries, and drops fall back to the composer alone.

## Notifications

The owner asked on November 15, 2026 for a system notification when rakazo sends a message, on
the Mac and the iPhone. Rakazo already raises its alerts (bot replies, failed or stopped runs,
messages in other chats) with the web's `Notification` API, and decides itself what is news: not
the chat you are reading, not your own messages, not a snoozed chat. The shells' web views have no
`Notification`, so inside the Agents frame `skin.js` stands in for it. The stand-in is always
granted and posts each notification to btd (`{ source: "btd-rakazo", notification }`). btd hands
it to the shell, which shows it through the system (`shell/src-tauri/src/notify.rs`). A click
opens btd at Agents and runs rakazo's own `onclick`, which opens the chat. In the settings frame
the stand-in stays quiet, so a notification never shows twice. In a plain browser btd shows it
with the browser's own API, if allowed.

Until November 17, 2026 none of this reached the Mac: the shell was signed as `btd_shell`, not
`me.gbwang.btd`, and macOS refuses notifications to such an app without asking, so btd never
appeared in System Settings › Notifications. See `scripts/sign-shell.sh`. Settings › General ›
Notifications now shows what the device allows.

Settings › General › Notifications can turn rakazo's notifications off on every device (`rakazo` in
`/api/v1/settings/notifications`); rakazo itself still decides what it raises.

In the shells the Agents frame loads when btd starts, not when the tab is first opened, so
messages notify from the start. On the iPhone a message notifies only while btd is open or just
backgrounded: iOS suspends the page soon after, and a notification while it is suspended would
need push from the server. The hook is rakazo's use of the global `Notification`; if a release
moves to a service worker's `showNotification`, the stand-in stops seeing them.

## The update every two weeks

This section serves requirement 4.

When the instance moves to a new rakazo release:

```sh
bun scripts/rakazo-skin-check.ts --ref v0.11.0 --instance https://a.hax429.me
bun scripts/rakazo-skin-check.ts --ref v0.11.0 --instance https://a.hax429.me --pin
```

The first command reports any token the skin sets that rakazo dropped, and any new token the
skin leaves at rakazo's value. It also reports whether the app shell or `theme.js` changed in
a way the front or `skin.js` relies on, and whether the settings hooks in "Settings in btd"
are still there. It exits non-zero on a problem.

The second command records the release in `server/src/rakazo/upstream.json`. Until you pin,
the tab shows a dismissible note that the instance runs a newer build than the skin was
checked against. Nothing breaks in the meantime: a token the skin misses shows rakazo's own
value.

## Configuration

Set it in btd › **Settings › Agents**. The only thing to enter is your rakazo address,
`https://a.hax429.me`. A change applies at once, with no restart.

| Setting | Meaning |
| --- | --- |
| **Rakazo address** | Your instance, the address you open rakazo at. Fallback: `RAKAZO_URL` in `config/server.env`. |
| **Shown at address** | Leave empty. This is not a rakazo address: it is where btd re-serves rakazo in its skin for the tab to frame. Empty means `agents.` under btd's domain (`https://agents.gbwang.me`) in production, and btd's host on the front's port in development. Set it only to use another name under btd's domain. Fallback: `RAKAZO_PUBLIC_URL`. |

Why the second address exists: a browser keeps a framed app signed in only when the frame
is the same site as the page around it. `a.hax429.me` inside `btd.gbwang.me` is another
site, so rakazo would always look signed out. `agents.gbwang.me` is the same site as btd,
because both are under `gbwang.me`. It is also a different origin, so rakazo's pages never
share btd's storage. nginx serves it on 443 beside btd, so no extra port opens; it needs one
DNS record and btd's certificate expanded to the name.

One setting stays in `config/server.env`, and you won't normally touch it:

| Variable | Meaning |
| --- | --- |
| `RAKAZO_PORT` | The loopback port the front listens on, which nginx forwards `agents.gbwang.me` to. Default `3031` in production, and the port after btd's in development. |

### Signing in to p.hax429.me

p.hax429.me (the bots' published pages) is behind p-gate on the rakazo host, which accepts the
owner's rakazo password. btd vouches first, so pages opened from btd need no password: the gate
sends a visitor without its cookie to `agents.gbwang.me/_btd/p-pass` (server/src/rakazo/pass.ts).
If the browser holds a rakazo session on the front, which the Agents tab signs in on the Mac, on
iOS and on the web, the front answers with a one-time ticket valid for one minute; otherwise the
visitor goes back to the password form. The `BtdAgent/` user agent plays no part: anyone can send it.

| Variable | Meaning |
| --- | --- |
| `P_GATE_SITE` | The gated site, `https://p.hax429.me`. With the key unset, the front forwards the path to rakazo like any other. |
| `P_GATE_TICKET_KEY` | Shared with p-gate's `ticket_key` and nothing else; 32 characters or more. |
| `P_GATE_OWNER_EMAIL` | Optional: only this rakazo account gets a ticket. |

`GET /api/v1/agents/rakazo` (`agents:read`) tells the tab where the front is, whether the
instance answers and which build it runs. Settings › Agents shows the same, and warns if
the shown-at address is not the same site as btd.

## Pages in btd's viewer

Links to p.hax429.me open in btd's viewer: on the Mac a window with no title bar and a floating
bar (Back, title, Reload, Open in Browser) that shows near the top edge; on the iPhone a sheet
with a loading bar, and Try Again when a page fails. A page comes into focus as it loads
(`shell/src-tauri/src/reveal.js`): it starts blurred and dim, sharpens when the document is
parsed and is clear once everything has loaded, or after four seconds; with reduced motion it
only fades in. A page wider than the window is scaled to
fit (`shell/src-tauri/src/fit.js`), down to 40%, so it never opens scrolled sideways with its
left edge cut off. That is a fallback: a page built to fit reads at full size. The bots should
publish pages that

- start with `<meta name="viewport" content="width=device-width, initial-scale=1">`;
- set `*, *::before, *::after { box-sizing: border-box }` and `html, body { overflow-x: clip }`;
- give text a fluid width (`max-width: min(1100px, 100%)`, `padding-inline: clamp(16px, 4vw, 40px)`)
  and never a fixed `width` or `min-width` above 360px;
- build grids as `repeat(auto-fit, minmax(min(280px, 100%), 1fr))`, and give flex and grid
  children `min-width: 0`;
- let long words and code wrap (`overflow-wrap: anywhere`), keep `white-space: nowrap` for short
  labels, and put code blocks and wide tables in their own `overflow-x: auto` box;
- size media with `max-width: 100%; height: auto`;
- scroll a step into view with `scrollIntoView({ block: "nearest", inline: "nearest" })`, never
  `inline: "center"`, which scrolls the page sideways;
- are checked at 390px and 1280px wide before they are published.

## Production

1. In Cloudflare › DNS, add `agents.gbwang.me`, proxied, pointing where `btd.gbwang.me`
   points.
2. Expand btd's certificate to the new name. The certificate paths stay the same:

   ```sh
   sudo certbot certonly --webroot -w /var/www/html --cert-name btd.gbwang.me \
     -d btd.gbwang.me -d agents.gbwang.me
   ```

3. Install `scripts/deploy/rakazo-front.conf` beside `nginx.conf` and reload nginx. It
   serves `agents.gbwang.me` on 443 and forwards to the front on 3031. If the host already
   defines a `$connection_upgrade` map, drop the one at the end of the file. No firewall
   change is needed.
4. Deploy btd, then in btd › Settings › Agents enter `https://a.hax429.me`.
5. Open Agents and sign in to rakazo inside the tab once.

## Limits

- **Passkeys.** Rakazo's passkeys are bound to the instance's host (`passkeyRpId`), so they do
  not work through the front. Password sign-in does, and the instance has it on.
- **Social sign-in.** Social sign-in redirects back to the instance's own host and would sign
  in there, not in the tab. The instance has none configured today.
- **Theme.** btd runs dark only. If the viewer switches rakazo to light, rakazo uses the Geist
  light mapping inside the frame.
- **Mac shell.** The Tauri shell opens other origins in the browser when its windows
  navigate. Whether that guard also catches the frame has not been checked; if it does, the
  shell must allow the front's origin.
- **Local development.** Use `127.0.0.1` for both btd and the front, so they are same-site.
  Safari may refuse rakazo's `Secure` cookies over plain http; use Chrome locally.

## Verified on November 14, 2026

Against `https://a.hax429.me` from a local btd, using public, read-only requests:

- The app shell was skinned, with `skin.js` before `theme.js`.
- `frame-ancestors` named btd, with no `X-Frame-Options`.
- Assets, `/build-id` (20261111172034, v0.10.0) and `/api/auth/capabilities` passed through.
- The status route reported the instance as reachable.
- A page on a btd origin framed the sign-in page in Geist.

Signing in through the front, sending a chat, a computer screen over the bridged WebSocket,
and the bot-coloured bubbles were not tried against the real instance. The synthetic tests cover the origin
rewrite and the WebSocket bridge.
