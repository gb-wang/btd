import { describe, expect, test } from 'bun:test';
import { BG, TEXT, contrast, darkColor, darkPair, hue, parseColor } from './darkColor';

describe('darkColor (card 25 item 2)', () => {
  test('white background becomes btd background, black text becomes btd text, mid grey text a light grey', () => {
    expect(darkColor([255, 255, 255], 'bg')).toEqual(BG);
    expect(darkColor([0, 0, 0], 'text')).toEqual(TEXT);
    const grey = darkColor([128, 128, 128], 'text');
    expect(grey[0]).toBe(grey[1]); expect(grey[1]).toBe(grey[2]);
    expect(grey[0]).toBeGreaterThan(150); expect(grey[0]).toBeLessThan(TEXT[0]);
  });

  test('light neutrals become dark greys, light borders stay visible, dark backgrounds stay', () => {
    const f5 = darkColor([245, 245, 245], 'bg');
    expect(f5[0]).toBeGreaterThan(BG[0]); expect(f5[0]).toBeLessThan(40);
    const border = darkColor([221, 221, 221], 'border');
    expect(border[0]).toBeGreaterThan(30); expect(border[0]).toBeLessThan(90);
    expect(darkColor([29, 53, 87], 'bg')).toEqual([29, 53, 87]);
    expect(darkColor([240, 240, 240], 'text')).toEqual([240, 240, 240]);
  });

  test('a saturated brand button keeps its hue', () => {
    const red: [number, number, number] = [230, 57, 70];
    expect(darkColor(red, 'bg')).toEqual(red);
    const pair = darkPair([255, 255, 255], red);
    expect(Math.abs(hue(pair.bg) - hue(red))).toBeLessThan(3);
    expect(contrast(pair.fg, pair.bg)).toBeGreaterThanOrEqual(4.5);
    expect(pair.fg).toEqual([255, 255, 255]);
    expect(Math.max(...pair.bg)).toBeGreaterThan(180);
    const link = darkColor([26, 13, 171], 'text');
    expect(Math.abs(hue(link) - hue([26, 13, 171]))).toBeLessThan(3);
    expect(contrast(link, BG)).toBeGreaterThanOrEqual(4.5);
  });

  test('every text and background pair of the newsletter fixture reaches 4.5:1 after mapping', () => {
    // From server/src/mail/fixtures.ts NEWSLETTER_HTML: default text on #f1faee, #fff on #e63946 (cta),
    // default link blue on #f1faee, #fff on #1d3557 (hero).
    const pairs: [string, string][] = [['rgb(0, 0, 0)', '#f1faee'], ['#fff', '#e63946'], ['rgb(0, 0, 238)', '#f1faee'], ['#fff', '#1d3557'], ['rgb(0, 0, 0)', 'rgb(255, 255, 255)']];
    for (const [fg, bg] of pairs) {
      const p = darkPair(parseColor(fg)!, parseColor(bg)!);
      expect(contrast(p.fg, p.bg)).toBeGreaterThanOrEqual(4.5);
    }
    const body = darkColor(parseColor('#f1faee')!, 'bg');
    expect(Math.max(...body)).toBeLessThan(40);
  });

  test('large text needs 3:1 and parseColor reads rgb, rgba and hex', () => {
    const p = darkPair([255, 255, 255], [230, 57, 70], 3);
    expect(p.bg).toEqual([230, 57, 70]);
    expect(parseColor('rgba(0, 0, 0, 0)')).toBeNull();
    expect(parseColor('transparent')).toBeNull();
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30]);
    expect(parseColor('#abc')).toEqual([170, 187, 204]);
  });
});
