import { describe, expect, test } from 'bun:test';

// mobile.css is written narrow first: phones get the plain rules, wider screens add to them.
const css = (await Bun.file(new URL('./mobile.css', import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, '');

/** Top-level blocks: the media query (or null) and the rules inside it. */
function blocks(text: string) {
  const out: { media: string | null; body: string }[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (depth && j < text.length) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
    const body = text.slice(open + 1, j - 1);
    if (head.startsWith('@media')) out.push({ media: head, body });
    else if (!head.startsWith('@')) out.push({ media: null, body: `${head} {${body}}` });
    i = j;
  }
  return out;
}
const rulesOf = (body: string, selector: RegExp) => [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.split(',').some((s) => selector.test(s.trim()))).map(([, , decl]) => decl);

describe('mobile.css is narrow first', () => {
  const all = blocks(css);

  test('no media query uses max-width', () => {
    expect(all.filter((b) => b.media && /max-width/.test(b.media)).map((b) => b.media)).toEqual([]);
    expect(all.some((b) => b.media && /min-width/.test(b.media))).toBe(true);
  });

  test('page actions wrap by default instead of scrolling sideways', () => {
    const plain = all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, /^\.btd-page-actions$/));
    expect(plain.length).toBeGreaterThan(0);
    expect(plain.join(';')).not.toMatch(/overflow-x\s*:\s*auto/);
    expect(plain.join(';')).toMatch(/flex-wrap\s*:\s*wrap/);
  });

  // Narrow first for fields: 16px everywhere except a wide screen with a mouse, so every phone gets it
  // whatever its pointer. (Only that negated query keeps each field's own size on desktop.)
  test('16px fields apply on every narrow screen, not only on coarse pointers', () => {
    const coarse = all.filter((b) => b.media && /pointer\s*:\s*coarse/.test(b.media)).map((b) => b.body).join('');
    expect(coarse).not.toMatch(/font-size\s*:\s*16px/);
    const narrow = (m: string | null) => m === null || /^@media not all and \(min-width: 768px\) and \(pointer: fine\)$/.test(m);
    const fields = all.filter((b) => narrow(b.media)).flatMap((b) => rulesOf(b.body, /^(input|select|textarea|\.btd-field)$/));
    expect(fields.join(';')).toMatch(/font-size\s*:\s*16px/);
  });

  test('mini month days are at least 44px tall by default', () => {
    const plain = all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, /\.btd-geist-calendar td > button$/));
    const height = Number(plain.join(';').match(/(?:^|;|\s)height\s*:\s*(\d+)px/)?.[1]);
    expect(height).toBeGreaterThanOrEqual(44);
  });
  // Card 6: every control the touch audit measures is at least 44px on a phone, compact again from 1024px.
  const controls = /^(\.btd-button|\.btd-property-button|\.btd-segments button|\.btd-tabs button)$/;
  const px = (decl: string, prop: string) => Number(decl.match(new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*(\\d+)px`))?.[1]);

  test('buttons, property buttons, segments and tabs are at least 44px tall by default', () => {
    for (const sel of ['.btd-button', '.btd-property-button', '.btd-segments button', '.btd-tabs button']) {
      const plain = all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, new RegExp(`^${sel.replace('.', '\\.')}$`)));
      expect({ sel, minHeight: Math.max(0, ...plain.map((d) => px(d, 'min-height') || 0)) }).toEqual({ sel, minHeight: 44 });
    }
  });

  test('inputs and selects get 16px text by default', () => {
    const narrow = (m: string | null) => m === null || /^@media not all and \(min-width: 768px\) and \(pointer: fine\)$/.test(m);
    for (const sel of ['input', 'select']) {
      const decl = all.filter((b) => narrow(b.media)).flatMap((b) => rulesOf(b.body, new RegExp(`^${sel}$`))).join(';');
      expect(decl).toMatch(/font-size\s*:\s*16px/);
    }
  });

  test('the compact sizes come back only inside a min-width 1024px query', () => {
    const restoring = all.filter((b) => rulesOf(b.body, controls).some((d) => /min-height\s*:\s*(revert-layer|0|auto|(?:[0-3]?\d|4[0-3])px)/.test(d)));
    expect(restoring.length).toBeGreaterThan(0);
    expect(restoring.map((b) => b.media).filter((m) => m !== '@media (min-width: 1024px)')).toEqual([]);
  });
  // Card 8: the board stacks its columns below 768px, and overlay controls are 44px on a phone.
  test('the board stacks its columns by default and lays them side by side from 768px', () => {
    const board = /^\.btd-motion-scope:has\(> section\[aria-label\]\)$/;
    expect(all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, board)).join(';')).toMatch(/flex-direction\s*:\s*column/);
    expect(all.filter((b) => b.media === '@media (min-width: 768px)').flatMap((b) => rulesOf(b.body, board)).join(';')).toMatch(/flex-direction\s*:\s*revert-layer/);
  });

  test('overlay controls are at least 44px tall by default and compact again from 1024px', () => {
    const overlay = /^(\.btd-inspector :is\(button, textarea, input\)|\.btd-calendar-presets button|\[role="menu"\] input|\[role="dialog"\] form button:not\(\.btd-button, \.btd-checkbox\))$/;
    const plain = all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, overlay));
    expect(plain.length).toBeGreaterThan(0);
    for (const d of plain) expect(px(d, 'min-height')).toBeGreaterThanOrEqual(44);
    const wide = all.filter((b) => b.media === '@media (min-width: 1024px)').flatMap((b) => rulesOf(b.body, overlay));
    expect(wide.length).toBe(plain.length);
    const day = /^\.btd-date-picker \.btd-geist-calendar$/;
    expect(all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, day)).join(';')).toMatch(/--calendar-day\s*:\s*44px/);
    expect(all.filter((b) => b.media === '@media (min-width: 1024px)').flatMap((b) => rulesOf(b.body, day)).join(';')).toMatch(/--calendar-day\s*:\s*36px/);
  });

  test('the checkbox is a 44px target by default and the 16px box again only from 1024px', () => {
    const box = /^\.btd-checkbox$/;
    const plain = all.filter((b) => b.media === null).flatMap((b) => rulesOf(b.body, box)).join(';');
    expect(px(plain, 'min-width')).toBeGreaterThanOrEqual(44);
    expect(px(plain, 'min-height')).toBeGreaterThanOrEqual(44);
    // From 1024px the button is the 16px box from components.css again.
    const wide = all.filter((b) => b.media === '@media (min-width: 1024px)').flatMap((b) => rulesOf(b.body, box)).join(';');
    expect(wide).toMatch(/min-width\s*:\s*revert-layer/);
    expect(wide).toMatch(/min-height\s*:\s*revert-layer/);
    expect(all.filter((b) => b.media && b.media !== '@media (min-width: 1024px)').flatMap((b) => rulesOf(b.body, box))).toEqual([]);
  });
  test('the phone list hides empty groups, idle add rows and unset props, wraps titles, and restores all of it from 768px', () => {
    const sels = [
      /^\.btd-item-list > section:not\(:has\(\.btd-item-list-row, \.btd-item-draft, \[aria-expanded="false"\]\)\)$/,
      /^\.btd-item-list \.btd-item-draft-trigger$/,
      /^:is\(\.btd-item-list-row, \.btd-item-card\) \.btd-prop\[data-empty\]$/,
    ];
    // These selectors hold commas inside :has() and :is(), so match the whole selector instead of splitting it.
    const whole = (body: string, sel: RegExp) => [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, s]) => sel.test(s!.trim())).map(([, , d]) => d);
    const plainOf = (sel: RegExp) => all.filter((b) => b.media === null).flatMap((b) => whole(b.body, sel)).join(';');
    const wideOf = (sel: RegExp) => all.filter((b) => b.media === '@media (min-width: 768px)').flatMap((b) => whole(b.body, sel)).join(';');
    for (const sel of sels) {
      expect(plainOf(sel)).toMatch(/display\s*:\s*none/);
      expect(wideOf(sel)).toMatch(/display\s*:\s*(revert-layer|flex)/);
    }
    // components.css gives the add row display: flex, so its restore repeats that value.
    expect(wideOf(sels[1]!)).toMatch(/display\s*:\s*flex/);
    const title = /^\.btd-item-list-row > div:first-child > span:last-child$/;
    expect(plainOf(title)).toMatch(/-webkit-line-clamp\s*:\s*2/);
    expect(plainOf(title)).toMatch(/white-space\s*:\s*normal/);
    expect(wideOf(title)).toMatch(/-webkit-line-clamp\s*:\s*revert-layer/);
    expect(wideOf(title)).toMatch(/white-space\s*:\s*revert-layer/);
  });
});
