/**
 * Card 25 item 2: HTML mail on btd's dark background, by remapping colors the way Outlook and
 * Apple Mail do (never a whole page invert). Light backgrounds and borders go dark, dark text goes
 * light, mid tone and brand colors keep their hue and move only as far as text contrast needs.
 */
export type RGB = [number, number, number];
export type Role = 'bg' | 'text' | 'border';
/** btd's --bg-canvas (geist background 100) and --txt-primary (geist gray 1000). */
export const BG: RGB = [10, 10, 10];
export const TEXT: RGB = [237, 237, 237];

type HSL = [number, number, number];
function toHsl([r, g, b]: RGB): HSL {
  const R = r / 255, G = g / 255, B = b / 255, max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}
function toRgb([h, s, l]: HSL): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255)) as RGB;
}
export const hue = (c: RGB) => toHsl(c)[0];
const chroma = (c: RGB) => (Math.max(...c) - Math.min(...c)) / 255;
const BG_L = BG[0] / 255, TEXT_L = TEXT[0] / 255;

/** The dark version of one color. Pure. */
export function darkColor(rgb: RGB, role: Role): RGB {
  const [h, s0, l] = toHsl(rgb);
  const s = chroma(rgb) < 0.08 ? 0 : s0;
  if (role === 'text') {
    if (l >= 0.55) return rgb;
    return !s && l === 0 ? TEXT : toRgb([h, s, TEXT_L - l * 0.5]);
  }
  if (l <= 0.6) return rgb;
  if (role === 'bg') return !s && l === 1 ? BG : toRgb([h, s, BG_L + (1 - l) * 0.9]);
  return toRgb([h, s, 0.16 + (1 - l) * 0.5]);
}

const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export function contrast(a: RGB, b: RGB) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

/** Moves text, then if needed its background, along lightness (hue kept) until they reach `min` contrast; white on a brand color keeps white. */
export function fitContrast(fg: RGB, bg: RGB, min = 4.5): { fg: RGB; bg: RGB } {
  if (contrast(fg, bg) >= min) return { fg, bg };
  // Text moves further to the side it is already on (light text lighter, dark text darker); then the background the other way.
  const up = luminance(fg) >= luminance(bg);
  let [fh, fs, fl] = toHsl(fg), [bh, bs, bl] = toHsl(bg);
  let f = fg, b = bg;
  for (let i = 0; i < 50 && contrast(f, b) < min && (up ? fl < 1 : fl > 0); i++) { fl = Math.min(1, Math.max(0, fl + (up ? 0.02 : -0.02))); f = toRgb([fh, fs, fl]); }
  for (let i = 0; i < 50 && contrast(f, b) < min && (up ? bl > 0 : bl < 1); i++) { bl = Math.min(1, Math.max(0, bl + (up ? -0.01 : 0.01))); b = toRgb([bh, bs, bl]); }
  return { fg: f, bg: b };
}
/** A text color on its background, both mapped dark, then fitted for contrast. */
export const darkPair = (fg: RGB, bg: RGB, min = 4.5) => fitContrast(darkColor(fg, 'text'), darkColor(bg, 'bg'), min);

/** rgb(), rgba() and #hex; transparent (alpha 0) is null. */
export function parseColor(v: string): RGB | null {
  const s = v.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (hex) { const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB; }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (!m) return null;
  if (m[4] != null && Number.parseFloat(m[4]) === 0) return null;
  return [m[1], m[2], m[3]].map((x) => Math.round(Number(x))) as RGB;
}
export const css = ([r, g, b]: RGB) => `rgb(${r}, ${g}, ${b})`;
