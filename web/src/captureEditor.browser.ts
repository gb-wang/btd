/** Standalone synthetic DOM checks, not a production entry point.
 * PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs bun web/src/captureEditor.browser.ts
 * Uses an installed Chromium/Chrome and a temporary loopback fixture only.
 */
import { strict as assert } from 'node:assert';

const playwrightPath = process.env.PLAYWRIGHT_MODULE;
if (!playwrightPath) throw new Error('Set PLAYWRIGHT_MODULE to an already installed Playwright module (no install required).');
const { chromium } = await import(playwrightPath);
const fixture = `
import { captureBox } from './web/src/views/dashboard.ts';
import { captureText } from './web/src/captureEditor.ts';
import { parseCapture } from './shared/lib/btdCapture.ts';
const calls = [];
const store = { current: { session: {}, tasks: [{ portableId: 'parent', title: 'Existing today !!' }] },
 toast: (...args) => { window.toast = args; }, createTask: async body => { calls.push(body); if (window.defer) await new Promise(resolve => { window.resolveRequest = resolve; }); return !window.fail; } };
window.calls = calls; window.fail = false;
function render() { const box = captureBox(store); document.querySelector('main').replaceChildren(box); }
window.render = render; window.value = () => captureText(document.querySelector('[role=textbox]'));
window.draft = () => parseCapture(window.value());
render();
`;
const build = await Bun.build({ entrypoints: ['capture-fixture'], target: 'browser', plugins: [{ name: 'synthetic-capture', setup(build) {
  build.onResolve({ filter: /^capture-fixture$/ }, () => ({ path: 'capture-fixture', namespace: 'fixture' }));
  build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture, loader: 'ts', resolveDir: process.cwd() }));
} }] });
if (!build.success) throw new Error(build.logs.join('\n'));
const js = await build.outputs[0].text();
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
  if (new URL(req.url).pathname === '/style.css') return new Response(Bun.file('web/src/styles.css'), { headers: { 'Content-Type': 'text/css' } });
  if (new URL(req.url).pathname === '/fixture.js') return new Response(js, { headers: { 'Content-Type': 'text/javascript' } });
  return new Response('<!doctype html><link rel="stylesheet" href="/style.css"><main></main><button id="outside">Outside</button><script type="module" src="/fixture.js"></script>', { headers: { 'Content-Type': 'text/html' } });
} });
// The fixture route never forwards to an API or uses real storage.
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.port}`);
  const input = page.getByRole('textbox', { name: 'Add a task' });
  const token = page.locator('[data-capture-source]');
  const value = () => page.evaluate(() => (window as any).value());
  const clear = async () => { await input.focus(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace'); };
  const failures: string[] = [];
  const regression = async (name: string, test: () => Promise<void>) => {
    try { await test(); } catch (error) { failures.push(`${name}: ${error}`); }
    await page.evaluate(() => { (window as any).fail = false; (window as any).calls.length = 0; });
    await clear();
  };
  await page.clock.install({ time: new Date('2026-06-15T12:00:00') });
  const draft = () => page.evaluate(() => (window as any).draft());
  await regression('blur boundary then typing', async () => {
    await input.focus(); await page.keyboard.type('Read today'); await page.locator('#outside').click();
    await input.focus(); await page.keyboard.press('End'); await page.keyboard.type('more');
    assert.equal((await draft()).title, 'Read more'); assert.equal((await draft()).due, '2026-06-15');
  });
  await regression('deleted leading and trailing separators', async () => {
    await page.keyboard.type('Read today ');
    await token.evaluate((node: HTMLElement) => {
      const r = document.createRange(); r.setStartBefore(node); r.collapse(true);
      const s = getSelection()!; s.removeAllRanges(); s.addRange(r);
    });
    await page.keyboard.press('Backspace');
    assert.equal((await draft()).title, 'Read'); assert.equal((await draft()).due, '2026-06-15');
    await page.keyboard.press('End'); await page.keyboard.press('Backspace'); await page.keyboard.type('!!!');
    await page.locator('#outside').click();
    assert.equal((await draft()).due, '2026-06-15'); assert.equal((await draft()).importance, 3);
  });
  await regression('real doubleclick canonical copy and replacement', async () => {
    await page.keyboard.type('Read today ');
    await token.dblclick();
    const copied = await input.evaluate((node: HTMLElement) => {
      const data = new DataTransfer(); node.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain');
    });
    assert.equal(copied.trim(), 'due:2026-06-15');
    await input.evaluate((node: HTMLElement) => {
      const data = new DataTransfer(); data.setData('text/plain', 'tomorrow');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.locator('#outside').click();
    assert.equal((await draft()).due, '2026-06-16');
    assert.equal((await value()).includes('2026-06-15'), false);
  });
  await regression('doubleclick cut and native replacement stay atomic', async () => {
    await page.keyboard.type('Read today '); await token.dblclick();
    const cut = await input.evaluate((node: HTMLElement) => {
      const data = new DataTransfer(); node.dispatchEvent(new ClipboardEvent('cut', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain');
    });
    assert.equal(cut.trim(), 'due:2026-06-15'); assert.equal(await token.count(), 0);
    await page.keyboard.press('ControlOrMeta+z'); assert.equal(await token.count(), 1);
    await token.dblclick(); await page.keyboard.type('tomorrow'); await page.locator('#outside').click();
    assert.equal((await draft()).due, '2026-06-16');
    assert.equal((await value()).includes('2026-06-15'), false);
  });
  await regression('Enter freezes failed relative date across midnight', async () => {
    await page.evaluate(() => { (window as any).fail = true; });
    await page.keyboard.type('Read today'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).calls.length === 1);
    await page.clock.setSystemTime(new Date('2026-06-16T12:00:00'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).calls.length === 2);
    const calls = await page.evaluate(() => (window as any).calls);
    assert.deepEqual(calls[0], calls[1]);
    assert.match(await value(), /due:2026-06-15/);
  });
  await regression('pending success preserves newer draft', async () => {
    await page.evaluate(() => { (window as any).defer = true; });
    await page.keyboard.type('First task'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!(window as any).resolveRequest);
    await clear(); await page.keyboard.type('Newer task');
    await page.evaluate(() => { (window as any).defer = false; (window as any).resolveRequest(); });
    await page.waitForFunction(() => !(document.querySelector('button[type=submit]') as HTMLButtonElement).disabled);
    assert.equal(await value(), 'Newer task');
  });
  await regression('selected arrow survives submit canonicalization', async () => {
    await page.keyboard.type('Read -> Existing');
    await page.getByRole('button', { name: 'Existing today !!', exact: true }).click();
    // A raw completed expression can still exist at the commit boundary (e.g. IME).
    await input.evaluate((node: HTMLElement) => { node.textContent = 'Read today -> Existing today !!'; });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any).calls.length === 1);
    const body = await page.evaluate(() => (window as any).calls[0]);
    assert.deepEqual(body.parentIds, ['parent']); assert.equal(body.title, 'Read');
  });
  await page.clock.setSystemTime(new Date('2026-06-15T12:00:00'));
  assert.deepEqual(failures, [], 'review blocker regressions');
  assert.equal(await page.locator('.btd-capture-preview').textContent(), 'Backlog', 'empty capture has stage-only preview');
  await input.focus();
  await page.keyboard.type('Review section 25 !!');
  assert.equal(await token.count(), 0, 'partial expression remains literal');
  await page.keyboard.type(' today ');
  assert.equal(await token.count(), 2);
  assert.equal(await page.locator('.btd-capture-preview').textContent(), 'Backlog', 'metadata is inline, not repeated below');
  if (process.env.CAPTURE_SCREENSHOT) { await page.waitForTimeout(250); await page.screenshot({ path: process.env.CAPTURE_SCREENSHOT }); }
  assert.match(await value(), /^Review section 25\s+!!\s+due:\d{4}-\d{2}-\d{2}\s+$/);
  await page.keyboard.press('ControlOrMeta+z');
  assert.match(await value(), /today /, 'undo conversion restores typed expression');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await token.count(), 2);
  await page.keyboard.press('Backspace'); // separator
  await page.keyboard.press('Backspace'); // whole due block
  assert.equal(await token.count(), 1);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await token.count(), 2, 'undo atomic deletion');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await token.count(), 1);
  await page.keyboard.type('tomorrow');
  await page.locator('#outside').click();
  assert.equal(await token.count(), 2, 'blur completes expression');
  // Copy the canonical source, not decorative block text.
  await input.focus(); await page.keyboard.press('ControlOrMeta+a');
  const copied = await input.evaluate((node: HTMLElement) => {
    const data = new DataTransfer(); node.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain');
  });
  assert.match(copied, /due:\d{4}-\d{2}-\d{2}/);
  await clear();
  await input.evaluate((node: HTMLElement) => {
    const data = new DataTransfer(); data.setData('text/html', '<img src=x onerror=alert(1)>'); data.setData('text/plain', '<b>safe</b>');
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(await value(), '<b>safe</b>');
  assert.equal(await input.locator('b,img').count(), 0);
  await clear();
  await input.evaluate((node: HTMLElement) => node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await page.keyboard.type('IME today ');
  assert.equal(await token.count(), 0, 'composition does not convert');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => (window as any).calls.length), 0, 'composition Enter does not submit');
  await input.evaluate((node: HTMLElement) => node.closest('form')!.requestSubmit());
  assert.equal(await page.evaluate(() => (window as any).calls.length), 0, 'form submission also guards composition');
  await input.evaluate((node: HTMLElement) => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await page.keyboard.type(' ');
  assert.equal(await token.count(), 1);
  // Preserve a middle caret across the parent's reuse/reparent cycle.
  await clear(); await page.keyboard.type('ABCDE');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  await page.evaluate(() => (window as any).render());
  await page.keyboard.type('x');
  assert.equal(await value(), 'ABCxDE');
  // Delete forward when immediately before a block.
  await clear(); await page.keyboard.type('Read today ');
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  assert.equal(await token.count(), 0);
  // Retry preserves draft and arrow choice, and uses parseCapture's source.
  await clear(); await page.keyboard.type('Review !! today -> Existing');
  await page.getByRole('button', { name: 'Existing today !!', exact: true }).click();
  await page.evaluate(() => { (window as any).fail = true; });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  assert.notEqual(await value(), '');
  await page.evaluate(() => { (window as any).fail = false; (window as any).render(); });
  await input.focus(); await page.keyboard.press('ControlOrMeta+Enter');
  await page.waitForFunction(() => (window as any).calls.length === 2);
  const calls = await page.evaluate(() => (window as any).calls);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[1].title, 'Review');
  assert.equal(calls[1].importance, 2);
  assert.deepEqual(calls[1].parentIds, ['parent']);
  assert.equal(await value(), '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await input.focus(); await page.keyboard.type('Reduced today ');
  assert.equal(await token.evaluateAll((nodes: HTMLElement[]) => nodes.every(n => getComputedStyle(n).animationName === 'none')), true);
  assert.deepEqual(errors, []);
  console.log('PASS browser capture: semantic boundaries, doubleclick copy/cut/paste/replacement, midnight retry, pending edits, stage-only preview, conversion, undo/redo, atomic deletion, blur, IME, caret, arrow, keyboard submit, reduced motion');
} finally { await browser.close(); server.stop(true); }
