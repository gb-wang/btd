import { describe, expect, test } from 'bun:test';

// components.css and foundations.css are written narrow first: phones get the plain rules,
// and min-width queries add the wider layouts on top.
const read = async (name: string) => (await Bun.file(new URL(name, import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, '');
const conditions = (css: string) => [...css.matchAll(/@(media|container)\b([^{]*)\{/g)].map((m) => `@${m[1]}${m[2]}`.trim());

describe.each(['./components.css', './foundations.css'])('%s is narrow first', (name) => {
  test('no @media or @container condition uses max-width', async () => {
    expect(conditions(await read(name)).filter((c) => /max-width/.test(c))).toEqual([]);
  });
});

describe('narrow defaults that stop the page scrolling sideways', () => {
  test('settings tabs wrap by default', async () => {
    const css = await read('./components.css');
    const tabs = [...css.matchAll(/([^{}]*\.btd-settings-tabs[^{}]*)\{([^{}]*)\}/g)].map((m) => m[2]).join(';');
    expect(tabs).toMatch(/flex-wrap\s*:\s*wrap|overflow-x\s*:\s*auto/);
  });
});
