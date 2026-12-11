import { expect, test, type Page } from '@playwright/test';

// Measures the mobile problems (GOAL.md checks 1 and 3). Tagged @audit: expected to fail until the fixes land.
const pages = ['calendar', 'items', 'dashboard', 'screentime', 'settings'] as const;
type Finding = { page: string; width: number; selector: string; detail: string };

async function signIn(page: Page) {
  await page.goto('/#tasks/views/board');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
}

async function open(page: Page, name: string) {
  await page.goto(`/#${name}`);
  // Some pages poll, so the network never goes idle: wait for the main region, then let layout settle.
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(800);
}

// Runs in the page: a short CSS path for a finding, and whether an element is actually shown.
const pageHelpers = `
  window.__describe = (el) => {
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) s += '#' + n.id;
      const cls = [...n.classList].filter((c) => c.startsWith('btd-')).slice(0, 2);
      if (cls.length) s += '.' + cls.join('.');
      parts.unshift(s);
    }
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 24);
    return parts.join(' > ') + (label ? ' "' + label + '"' : '');
  };
  window.__shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
  };
`;

// The two measurements, for the whole page or only inside one open overlay (root).
async function sideways(page: Page, root?: string) {
  return page.evaluate((root) => {
    const w = window as unknown as { __describe: (e: Element) => string; __shown: (e: Element) => boolean };
    const inner = window.innerWidth;
    const scope = root ? [...document.querySelectorAll(root)].flatMap((r) => [r, ...r.querySelectorAll('*')]) : [...document.querySelectorAll('body *')];
    const over = scope.filter((el) => w.__shown(el) && el.getBoundingClientRect().right > inner + 0.5)
      .map((el) => ({ selector: w.__describe(el), right: Math.round(el.getBoundingClientRect().right) }));
    return { scrollWidth: document.documentElement.scrollWidth, inner, over };
  }, root);
}

async function touch(page: Page, root?: string) {
  return page.evaluate((root) => {
    const w = window as unknown as { __describe: (e: Element) => string; __shown: (e: Element) => boolean };
    const out: { selector: string; detail: string }[] = [];
    const query = 'button, a[href], [role=button], input:not([type=hidden]), select, textarea';
    const scope = root ? [...document.querySelectorAll(root)].flatMap((r) => [...(r.matches(query) ? [r] : []), ...r.querySelectorAll(query)]) : [...document.querySelectorAll(query)];
    for (const el of scope) {
      if (!w.__shown(el)) continue;
      const r = el.getBoundingClientRect();
      // Rounded to 1/100 px: a cell at a fractional offset can measure 43.99998 from float error alone.
      if (Math.round(r.width * 100) < 4400 || Math.round(r.height * 100) < 4400) out.push({ selector: w.__describe(el), detail: `${Math.round(r.width)}x${Math.round(r.height)}` });
      if (el.matches('input, select, textarea')) {
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 16) out.push({ selector: w.__describe(el), detail: `font ${size}px` });
      }
    }
    return out;
  }, root);
}

function sidewaysFindings(name: string, width: number, result: Awaited<ReturnType<typeof sideways>>): Finding[] {
  const findings: Finding[] = [];
  if (result.scrollWidth > result.inner) findings.push({ page: name, width, selector: 'html', detail: `scrollWidth ${result.scrollWidth} > ${result.inner}` });
  for (const o of result.over.slice(0, 15)) findings.push({ page: name, width, selector: o.selector, detail: `right ${o.right} > ${result.inner}` });
  return findings;
}

// Overlays on the items page at phone widths (GOAL.md round 4): each opens from a tap, or from a
// contextmenu event for the item menu (the real long press is tested in longpress.e2e.ts).
const firstRow = (page: Page) => page.locator('.btd-item-list-row').first();
const overlays: { name: string; root: string; open: (page: Page) => Promise<unknown> }[] = [
  { name: 'item details', root: 'aside.btd-inspector', open: (page) => firstRow(page).getByText('Synthetic hold target').click() },
  { name: 'Jump menu', root: '[role=dialog][aria-label="Jump or save a note"]', open: (page) => page.getByRole('button', { name: /Jump/ }).click() },
  { name: 'new work item', root: '[role=dialog][aria-label="Create work item"]', open: (page) => page.getByRole('button', { name: 'Add work item' }).click() },
  { name: 'filter', root: '[role=listbox][aria-label^="Filter"]', open: (page) => page.getByRole('button', { name: 'Filter', exact: true }).click() },
  { name: 'display', root: '[role=menu]', open: (page) => page.getByRole('button', { name: 'Display', exact: true }).click() },
  { name: 'state picker', root: '[role=menu]', open: (page) => firstRow(page).getByRole('button', { name: /^State:/ }).click() },
  // Phones hide a row's empty date props (card 10), so the picker opens from the details panel.
  { name: 'due date picker', root: '[role=dialog]', open: async (page) => {
    await firstRow(page).getByText('Synthetic hold target').click();
    await page.locator('aside.btd-inspector').getByRole('button', { name: 'Due date' }).click();
  } },
  { name: 'item menu', root: '[role=menu][aria-label="Context menu"]', open: async (page) => {
    const box = (await firstRow(page).boundingBox())!;
    await firstRow(page).dispatchEvent('contextmenu', { bubbles: true, button: 2, clientX: box.x + 40, clientY: box.y + box.height / 2 });
  } },
];

test.describe('@audit mobile layout', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(!info.project.name.startsWith('mobile-'), 'audit runs on phone widths only');
    await page.addInitScript(pageHelpers);
    await signIn(page);
  });

  for (const name of pages) {
    test(`@audit no sideways scroll on ${name}`, async ({ page }, info) => {
      await open(page, name);
      const width = page.viewportSize()!.width;
      const findings = sidewaysFindings(name, width, await sideways(page));
      await info.attach('findings', { body: JSON.stringify(findings), contentType: 'application/json' });
      expect(findings, findings.map((f) => `${f.selector}: ${f.detail}`).join('\n')).toEqual([]);
    });

    test(`@audit touch targets on ${name}`, async ({ page }, info) => {
      await open(page, name);
      const width = page.viewportSize()!.width;
      const raw = await touch(page);
      const findings: Finding[] = raw.map((f) => ({ page: name, width, ...f }));
      await info.attach('findings', { body: JSON.stringify(findings), contentType: 'application/json' });
      expect(findings, findings.map((f) => `${f.selector}: ${f.detail}`).join('\n')).toEqual([]);
    });
  }

  for (const overlay of overlays) {
    test(`@audit ${overlay.name} overlay fits and has touch-sized controls`, async ({ page }, info) => {
      await open(page, 'tasks/views/board');
      await overlay.open(page);
      await expect(page.locator(overlay.root).first()).toBeVisible();
      await page.waitForTimeout(400);
      const width = page.viewportSize()!.width;
      const name = `items ${overlay.name}`;
      const findings = [...sidewaysFindings(name, width, await sideways(page, overlay.root)), ...(await touch(page, overlay.root)).map((f) => ({ page: name, width, ...f }))];
      await info.attach('findings', { body: JSON.stringify(findings), contentType: 'application/json' });
      expect(findings, findings.map((f) => `${f.selector}: ${f.detail}`).join('\n')).toEqual([]);
    });
  }

  test('@audit board columns stack and fit the screen', async ({ page }) => {
    await open(page, 'tasks/views/board');
    // Phones pick the layout in the Display menu (card 11).
    await page.getByRole('button', { name: 'Display', exact: true }).click();
    await page.getByRole('menu').getByText('Board', { exact: true }).click();
    const columns = page.locator('.btd-motion-scope > section[aria-label]');
    await expect(columns.first()).toBeVisible();
    const boxes = (await columns.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) as DOMRect[];
    const inner = await page.evaluate(() => window.innerWidth);
    expect(boxes.length).toBeGreaterThan(1);
    for (const [i, box] of boxes.entries()) {
      expect(box.right, `column ${i} right edge`).toBeLessThanOrEqual(inner + 0.5);
      if (i > 0) expect(box.top, `column ${i} sits below column ${i - 1}`).toBeGreaterThanOrEqual(boxes[i - 1].bottom - 0.5);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(inner);
  });
});
