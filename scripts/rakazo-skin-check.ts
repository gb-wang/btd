/**
 * Checks btd's rakazo skin against a rakazo release, for the update every few weeks
 * (docs/RAKAZO.md). It reads the release's token list, its app shell and its theme bootstrap,
 * and the instance's live app shell, and reports anything the skin or the front relies on that
 * moved. With --pin it records the release as verified in server/src/rakazo/upstream.json.
 *
 *   bun scripts/rakazo-skin-check.ts --ref v0.11.0 --instance https://a.hax429.me [--pin]
 *   bun scripts/rakazo-skin-check.ts --repo ../rakazo          # a local checkout instead of GitHub
 *
 * Only public files are read: rakazo's repository and the instance's sign-in page and build id.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dir, '..');
const pinFile = resolve(root, 'server/src/rakazo/upstream.json');
const pin = JSON.parse(await readFile(pinFile, 'utf8')) as { repository: string; version: string; commit: string; build: string; verified: string; note: string };
const { values } = parseArgs({ options: { ref: { type: 'string' }, repo: { type: 'string' }, instance: { type: 'string' }, pin: { type: 'boolean' } } });
const ref = values.ref ?? pin.commit;

async function upstreamFile(path: string): Promise<string> {
  if (values.repo) {
    const show = Bun.spawnSync(['git', '-C', values.repo, 'show', `${ref}:${path}`], { stderr: 'pipe' });
    if (show.exitCode === 0) return show.stdout.toString();
    return readFile(resolve(values.repo, path), 'utf8');
  }
  const response = await fetch(`https://raw.githubusercontent.com/elie222/rakazo/${encodeURIComponent(ref)}/${path}`);
  if (!response.ok) throw new Error(`${path} at ${ref}: GitHub answered ${response.status}`);
  return response.text();
}

const names = (css: string, selector: RegExp) => {
  const found = new Set<string>();
  for (const block of css.split('}')) if (selector.test(block)) for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:/g)) found.add(m[1]!);
  return found;
};
const problems: string[] = [], notes: string[] = [];

// 1. Tokens: every colour token upstream defines should be skinned in both themes, and the skin should name no token upstream dropped.
const tokens = names(await upstreamFile('packages/ui-tokens/src/tokens.css'), /data-theme="dark"|:root/);
tokens.delete('--radius'); tokens.delete('--color-scheme');
const skin = await readFile(resolve(root, 'server/src/rakazo/skin/theme.css'), 'utf8');
for (const theme of ['dark', 'light']) {
  const skinned = names(skin, new RegExp(`html\\[data-theme="${theme}"\\]`));
  for (const token of skinned) if (!tokens.has(token)) problems.push(`The skin sets ${token} (${theme}), which ${ref} no longer defines.`);
  const left = [...tokens].filter((t) => !skinned.has(t) && !t.startsWith('--page-') && t !== '--favicon-plate');
  if (left.length) notes.push(`Not skinned in ${theme}, so rakazo's own value shows: ${left.join(', ')}`);
}
// 2. The anchors the front and the skin script rely on.
const shell = await upstreamFile('apps/web/index.html');
if (!/<script src="\/theme\.js"><\/script>/.test(shell)) problems.push('The app shell no longer loads /theme.js the way front.ts looks for it, so the skin would not be linked.');
const bootstrap = await upstreamFile('apps/web/public/theme.js');
if (!bootstrap.includes('rakazo.uiAppearance')) problems.push('theme.js no longer reads rakazo.uiAppearance, so skin.js cannot start rakazo in dark.');
const styles = await upstreamFile('packages/ui-web/src/styles.css');
if (!/--radius-sm:\s*calc\(var\(--radius\)/.test(styles)) notes.push('The radius scale is no longer derived from --radius; check the skin\'s --radius.');
if (!/--font-sans/.test(styles)) notes.push('--font-sans is no longer in ui-web\'s styles; check that Geist still applies.');
// 3. The hooks embed.css and skin.js use to show rakazo's settings inside btd › Settings › Agents.
const settings = await upstreamFile('apps/web/src/pages/SettingsOverlay.tsx');
const overlay = await upstreamFile('apps/web/src/pages/shell-overlay.ts');
const dialog = await upstreamFile('packages/ui-web/src/components/ui/dialog.tsx');
for (const id of ['user-settings', 'settings-nav', 'settings-header']) {
  if (!settings.includes(`data-testid="${id}"`)) problems.push(`SettingsOverlay.tsx no longer marks data-testid="${id}"; embed.css would show rakazo's own settings dialog in btd › Settings.`);
}
if (!settings.includes('data-testid={`settings-nav-${item.id}`}')) problems.push('The settings nav buttons lost their settings-nav-<id> test ids; btd could not list or open sections.');
if (!settings.includes('<DialogClose')) notes.push('The settings dialog no longer uses DialogClose; check that embed.css still hides its close button.');
if (!dialog.includes('data-slot="dialog-close"')) problems.push('The dialog close button lost data-slot="dialog-close"; embed.css could not hide it.');
if (!/params\.get\("settings"\)/.test(overlay)) problems.push('Settings no longer open from ?settings=<section>; btd\'s settings frame and the Agents tab redirect rely on it.');
// 4. The hooks skin.js's right-click menu uses to copy a message (docs/RAKAZO.md, "Right-click in the frame").
const transcript = await upstreamFile('apps/web/src/pages/shell/transcript.tsx');
const messageView = await upstreamFile('apps/web/src/pages/shell/message-view.tsx');
if (!transcript.includes('data-message-id={message.id}')) notes.push('Messages no longer carry data-message-id; the frame\'s right-click menu loses Copy Message.');
for (const id of ['message-bot-bubble', 'message-user-bubble']) {
  if (!messageView.includes(`data-testid="${id}"`)) notes.push(`message-view.tsx no longer marks data-testid="${id}"; Copy Message would copy the whole row, actions included.`);
}
// 4a. The message actions the menu reaches through rakazo's hover row, and the composer a drop attaches to.
const hover = await upstreamFile('apps/web/src/pages/shell/message-hover-actions.tsx');
const metadata = await upstreamFile('apps/web/src/components/MessageHoverMetadata.tsx');
const composer = await upstreamFile('apps/web/src/pages/shell/composer.tsx');
if (!hover.includes('data-testid="message-hover-actions"')) notes.push('message-hover-actions.tsx lost data-testid="message-hover-actions"; the right-click menu loses React, Reply and Mark as Unread.');
if (!metadata.includes('data-testid="message-hover-rail"')) notes.push('MessageHoverMetadata.tsx lost data-testid="message-hover-rail"; with a mouse, rakazo\'s hover row shows again beside the menu.');
if (!/<PopoverTrigger[\s\S]*aria-label=\{t`Reply`\}[\s\S]*<DropdownMenuTrigger/.test(hover)) notes.push('The hover row is no longer [React], Reply, More in that order; check rakazoActions() in skin.js.');
if (!/Mark as unread[\s\S]*<Trans>Copy<\/Trans>/.test(hover)) notes.push('More no longer lists Reply, Mark as unread, Copy; check markUnread() in skin.js.');
if (!composer.includes('data-testid="composer-bar"') || !composer.includes('type="file"')) notes.push('The composer lost data-testid="composer-bar" or its file field; files dropped on a chat no longer attach.');
// 4b. On a phone, rakazo pads #root by the safe-area insets; skin.js drops that padding in btd's frame (docs/RAKAZO.md, "On a phone").
const appStyles = await upstreamFile('apps/web/src/styles.css');
if (!/#root\s*\{[^}]*safe-area-inset/.test(appStyles)) notes.push('apps/web/src/styles.css no longer pads #root by the safe-area insets; if the padding moved, the framed Agents tab shows status-bar gaps on a phone again.');
// 5. The instance, when named: it serves the app shell the front skins, and which build.
let build: string | null = null;
if (values.instance) {
  const page = await fetch(new URL('/', values.instance), { headers: { accept: 'text/html' } });
  if (!/<script src="\/theme\.js"><\/script>/.test(await page.text())) problems.push(`${values.instance} serves an app shell the front would not skin.`);
  const id = (await (await fetch(new URL('/build-id', values.instance))).text()).trim();
  build = /^\d{14}$/.test(id) ? id : null;
  notes.push(`${values.instance} runs web build ${build ?? 'unknown'}; the skin was last verified with ${pin.version} (${pin.build}).`);
}

console.log(`rakazo ${ref} against btd's skin`);
for (const note of notes) console.log(`  note: ${note}`);
for (const problem of problems) console.log(`  PROBLEM: ${problem}`);
if (problems.length) { console.log('Fix the skin (server/src/rakazo/skin) or the front before pinning.'); process.exit(1); }
console.log('  The skin and the front fit this release.');
if (values.pin) {
  if (!values.ref || !values.instance || !build) { console.log('--pin needs --ref (the release tag) and --instance (to read its build).'); process.exit(1); }
  const commit = values.repo ? Bun.spawnSync(['git', '-C', values.repo, 'rev-parse', `${ref}^{commit}`]).stdout.toString().trim() : await (async () => {
    const response = await fetch(`https://api.github.com/repos/elie222/rakazo/commits/${encodeURIComponent(ref)}`, { headers: { accept: 'application/vnd.github.sha' } });
    return response.ok ? (await response.text()).trim() : '';
  })();
  if (!/^[0-9a-f]{40}$/.test(commit)) { console.log(`Could not resolve ${ref} to a commit.`); process.exit(1); }
  const next = { ...pin, version: values.ref, commit, build, verified: new Date().toISOString().slice(0, 10) };
  await writeFile(pinFile, JSON.stringify(next, null, 2) + '\n');
  console.log(`  Pinned ${values.ref} (${commit.slice(0, 12)}, build ${build}) in server/src/rakazo/upstream.json.`);
}
