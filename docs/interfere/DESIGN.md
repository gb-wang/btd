---
name: interfere-design-system
description: A dense, neutral, hairline-precise product UI system. Near-monochrome surfaces built from alpha grays, one blue accent, Inter at 13 to 15px, 0.5px edges, and short ease-out motion.
source: https://design.interfere.com/
captured: 2026-11-08
status: third-party reference, not the btd design system (see docs/DESIGN.md)
scale:
  spacing-base: 4px
  control-heights: [20, 24, 28, 32, 40]
  hairline: 0.5px
colors:
  light:
    shell: "oklch(97.3% 0 0)"
    page: "#ffffff"
    container: "#ffffff"
    standout: "#202020"
    primary-foreground: "#000000df"
    secondary-foreground: "#0000009b"
    tertiary-foreground: "#00000072"
    border-default: "#0000000f"
    brand-solid: "#0090ff"
    positive-solid: "#30a46c"
    warning-solid: "#f76b15"
    danger-solid: "#e54d2e"
  dark:
    shell: "#000000"
    page: "oklch(15% 0 0)"
    container: "#111111"
    standout: "#222222"
    primary-foreground: "#ffffffed"
    secondary-foreground: "#ffffffaf"
    tertiary-foreground: "#ffffff64"
    border-default: "#ffffff12"
    brand-solid: "#0090ff"
    positive-solid: "#30a46c"
    warning-solid: "#f76b15"
    danger-solid: "#e54d2e"
typography:
  sans: "Inter Variable, ss03"
  mono: "Berkeley Mono"
  serif-accent: "Heldane Text"
  pixel-accent: "Departure Mono"
  body: "15px / 24px"
  ui: "13px / 20px, weight 500"
rounded: { xs: 2, sm: 4, md: 6, lg: 8, xl: 10, 2xl: 12, 3xl: 16, 4xl: 20, 5xl: 24, full: pill }
---

# Interfere Design System

A reference record of the system published at <https://design.interfere.com/>, written so an agent or designer can reproduce its look and behaviour without reopening the site.

## How to read this document

The site is a component gallery with almost no prose. It publishes no written principles, voice guide, logo rules or accessibility statement. Everything here comes from the shipped CSS, the rendered pages and the JavaScript bundles.

- **Measured** values are exact and come from the CSS or component variant definitions. This covers all tokens, sizes and recipes.
- **Inferred** statements are my reading of those values. Section 1 is entirely inferred, and other inferences are labelled where they occur.
- Open states of overlays were read from source strings rather than seen rendered.

Interfere's fonts, wordmark and icons are its own or licensed. Berkeley Mono and Heldane Text are commercial typefaces. Treat this as a study of the system, and do not ship those assets from this document.

## 1. Character (inferred)

**A precise instrument with almost no decoration.** The product appears to be a developer tool for investigating errors and sessions. The sample strings are things like "Investigating the root cause · 1m 34s" and the code samples import `@interfere/react/provider`. The UI behaves like a well-made instrument panel.

1. **Neutral first.** Surfaces, text and borders are pure gray with zero chroma. Blue appears only for focus, selection, primary emphasis and checked states.
2. **The default action is ink, not blue.** The `primary` button is near-black in light mode and near-white in dark mode. `brand` is a separate, rarer variant.
3. **Hairlines over boxes.** The characteristic edge is 0.5px. Depth comes from a stack of nearly invisible shadows, not from heavy borders or strong drops.
4. **Transparency is the material.** Fills, text and borders are mostly alpha values, so they adapt to whatever surface they sit on.
5. **Small and dense.** UI text is 13px at weight 500. The default button is 28px tall. Documentation page titles are only 20px.
6. **Fast and quiet motion.** Most transitions are 75 to 200ms ease-out. Nothing bounces. The expressive animation is reserved for status glyphs and the logo.
7. **Personality lives in the accents.** A serif for moments of editorial voice, a pixel mono for a rare terminal note, and stepped status animations. All are used sparingly.
8. **Finish in the edge cases.** Optical icon padding, concentric keyboard hints, cutout avatar stacks, enlarged touch targets, anti-zoom inputs and eased scroll fades.

## 2. Colour

### 2.1 Architecture

Three layers, each referencing only the one below:

1. **Primitive ramps.** Radix Colors gray, blue, green, orange and tomato, 12 solid and 12 alpha steps per ramp and theme, plus black and white alpha.
2. **Semantic tokens.** `--color-*` names by role. Components only use this layer, with rare exceptions.
3. **Component variables.** `--button-bg`, `--code-background`, `--divider-size` and so on, scoped to a component.

The theme switches with a `.dark` class (System, Light and Dark are offered). Printing forces light. On wide-gamut displays each ramp is replaced by `color(display-p3 …)` equivalents.

### 2.2 Step grammar

The same steps carry the same meaning in every hue. Use this to extend the system.

| Role | Step | Light | Dark |
|---|---|---|---|
| Solid fill | `solid` | 9 | 9 |
| Solid hover | `solid-hover` | 10 | 10 |
| Solid active | `solid-active` | 11 | 11 |
| Solid disabled (brand) | `solid-disabled` | a8 | a8 |
| Tinted fill | `subtle` | a3 (danger a2) | a3 (danger a2) |
| Tinted hover | `subtle-hover` | a4 (danger a3) | a4 (danger a3) |
| Tinted active | `subtle-active` | danger a5 | a5 |
| Coloured text on a surface | `foreground` | a10 | a10 |
| Text on a tinted fill | `on-subtle-foreground` | a9 (warning a11) | a11 |
| Text on a solid fill | `on-solid-foreground` | white for brand, otherwise step 1 of the hue | white |
| Border | `border-default` | a6 | a6 |
| Quiet border | `border-subtle` | a5 (danger a4) | a5 (danger a4) |
| Focus border | `brand-border-focus` | blue a8 | blue a9 |

Semantic hues: brand is blue, positive is green, warning is orange, danger is tomato. The `enterprise` badge also uses Radix purple (`--purple-a3` fill, `--purple-a11` text).

### 2.3 Surfaces

Layer order from back to front is shell, page or container, then cards and components. Shell is the app background behind everything. The light shell is darker than its container, and the dark shell is pure black.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-shell` | `oklch(97.3% 0 0)` | `#000` | App chrome, behind the content |
| `--color-page` | `#fff` | `oklch(15% 0 0)` | Page and toast background |
| `--color-container` | `#fff` | `#111` (gray-1) | Main content panel |
| `--color-container-recessed` | `#fcfcfc` (gray-1) | `#111` (gray-1) | Bento tiles and quiet panels |
| `--color-card` | `#00000006` (gray-a2) | `#ffffff09` (gray-a2) | Card tint, table footer |
| `--color-sunken` | `#0000000d` (black-a1) | `#0006` (black-a6) | Wells cut into a surface |
| `--color-modal` | `oklch(100% 0 0)` | `oklch(25.2% 0 0)` | Dialogs. Lifts visibly in dark mode |
| `--color-standout` | `#202020` (gray-12) | `#222` (gray-3) | Tooltips and annotation tags. Dark in both themes |

### 2.4 Component fills

| Token | Light | Dark |
|---|---|---|
| `--color-component` | `#0000000f` | `#ffffff12` |
| `--color-component-hover` | `#00000017` | `#ffffff1b` |
| `--color-component-active` | `#0000001f` | `#fff2` |
| `--color-component-on-sunken` | `#fff` | `#2a2a2a` (gray-4). Also the popup surface |
| `--color-component-on-inverted` | `#ffffff1a` | `#0000001a` |
| `--color-component-on-container-subtle` | `#fff` | `#ffffff09` |
| `--color-component-on-container-subtle-hover` | `#fff` | `#ffffff12` |
| `--color-component-on-container-strong` | `#fff` | `#ffffff12` |
| `--color-component-on-container-strong-hover` | `#f9f9f9` | `#ffffff1b` |
| `--color-transparent` | `#0000` | `#0000` |
| `--color-transparent-hover` | `#0000000f` | `#ffffff1b` |
| `--color-transparent-active` | `#0000000f` | `#ffffff12` |
| `--color-disabled` | `#0000000f` (gray-a3) | `#ffffff09` (gray-a2) |

In light mode, controls placed on a container are white and get their edge from `shadow-default`. In dark mode the same token becomes a translucent lift.

### 2.5 Text

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-primary-foreground` | `#000000df` | `#ffffffed` | Titles, values, active items |
| `--color-secondary-foreground` | `#0000009b` | `#ffffffaf` | Labels, inactive nav, descriptions |
| `--color-secondary-foreground-solid` | `#646464` | `#b4b4b4` | Secondary text where alpha would stack |
| `--color-tertiary-foreground` | `#00000072` | `#ffffff64` | Placeholders, group labels, quiet icons |
| `--color-disabled-foreground` | `#0004` | `#fff5` | Disabled text, breadcrumb separators |
| `--color-paragraph-foreground` | not defined | `#fffc` | Long-form text, dark mode only |
| `--color-on-inverted-foreground` | `#fff` | `#000` | Text on the primary button |
| `--color-on-standout-primary-foreground` | `#fff` | `#ffffffed` | Text on tooltips |
| `--color-on-standout-secondary-foreground` | `#ffffff80` | `#ffffff80` | Muted text on tooltips |

The inverted fill is `--color-inverted-solid`: black-a12 in light (hover a10, active a9) and white-a12 in dark (hover a10, active a9).

### 2.6 Borders

| Token | Light | Dark |
|---|---|---|
| `--color-border-subtle` | `#00000006` | `#ffffff09` |
| `--color-border-default` | `#0000000f` | `#ffffff12` |
| `--color-border-strong` | `#00000026` | `#ffffff2c` |
| `--color-border-strong-solid` | `#d9d9d9` | `#3a3a3a` |
| `--color-border-inverted` | `#000` | `#fff` |
| `--color-border-on-standout` | `#ffffff1a` | `#ffffff0d` |

### 2.7 Primitive ramps (sRGB)

```css
/* Light */
--gray:    #fcfcfc #f9f9f9 #f0f0f0 #e8e8e8 #e0e0e0 #d9d9d9 #cecece #bbb    #8d8d8d #838383 #646464 #202020;
--gray-a:  #00000003 #00000006 #0000000f #00000017 #0000001f #00000026 #00000031 #0004 #00000072 #0000007c #0000009b #000000df;
--blue:    #fbfdff #f4faff #e6f4fe #d5efff #c2e5ff #acd8fc #8ec8f6 #5eb1ef #0090ff #0588f0 #0d74ce #113264;
--blue-a:  #0080ff04 #008cff0b #008ff519 #009eff2a #0093ff3d #0088f653 #0083eb71 #0084e6a1 #0090ff #0086f0fa #006dcbf2 #002359ee;
--green:   #fbfefc #f4fbf6 #e6f6eb #d6f1df #c4e8d1 #adddc0 #8eceaa #5bb98b #30a46c #2b9a66 #218358 #193b2d;
--green-a: #00c04004 #00a32f0b #00a43319 #00a83829 #019c393b #00963c52 #00914071 #00924ba4 #008f4acf #008647d4 #00713fde #002616e6;
--orange:  #fefcfb #fff7ed #ffefd6 #ffdfb5 #ffd19a #ffc182 #f5ae73 #ec9455 #f76b15 #ef5f00 #cc4e00 #582d1d;
--orange-a:#c0400004 #ff8e0012 #ff9c0029 #ff91014a #ff8b0065 #ff81007d #ed6c008c #e35f00aa #f65e00ea #ef5f00 #cc4e00 #431200e2;
--tomato:  #fffcfc #fff8f7 #feebe7 #ffdcd3 #ffcdc2 #fdbdaf #f5a898 #ec8e7b #e54d2e #dd4425 #d13415 #5c271f;
--tomato-a:#ff000003 #ff200008 #f52b0018 #ff35002c #ff2e003d #f92d0050 #e7280067 #db250084 #df2600d1 #d72400da #cd2200ea #460900e0;

/* Dark */
--gray:    #111 #191919 #222 #2a2a2a #313131 #3a3a3a #484848 #606060 #6e6e6e #7b7b7b #b4b4b4 #eee;
--gray-a:  #0000 #ffffff09 #ffffff12 #ffffff1b #fff2 #ffffff2c #ffffff3b #fff5 #ffffff64 #ffffff72 #ffffffaf #ffffffed;
--blue:    #0d1520 #111927 #0d2847 #003362 #004074 #104d87 #205d9e #2870bd #0090ff #3b9eff #70b8ff #c2e6ff;
--blue-a:  #004df211 #1166fb18 #0077ff3a #0075ff57 #0081fd6b #0f89fd7f #2a91fe98 #3094feb9 #0090ff #3b9eff #70b8ff #c2e6ff;
--green:   #0e1512 #121b17 #132d21 #113b29 #174933 #20573e #28684a #2f7c57 #30a46c #33b074 #3dd68c #b1f1cb;
--green-a: #00de4505 #29f99d0b #22ff991e #11ff992d #2bffa23c #44ffaa4b #50fdac5e #54ffad73 #44ffa49e #43fea4ab #46fea5d4 #bbffd7f0;
--orange:  #17120e #1e160f #331e0b #462100 #562800 #66350c #7e451d #a35829 #f76b15 #ff801f #ffa057 #ffe0c2;
--orange-a:#ec360007 #fe6d000e #fb6a0025 #ff590039 #ff61004a #fd75045c #ff832c75 #fe84389d #fe6d15f7 #ff801f #ffa057 #ffe0c2;
--tomato:  #181111 #1f1513 #391714 #4e1511 #5e1c16 #6e2920 #853a2d #ac4d39 #e54d2e #ec6142 #ff977d #fbd3cb;
--tomato-a:#f1121208 #ff55330f #ff35232b #fd201142 #fe332153 #ff4f3864 #fd644a7d #fe6d4ea7 #fe5431e4 #ff6847eb #ff977d #ffd6cefb;

/* Both themes, steps a1 to a12. Opacity 5 10 15 20 30 40 50 60 70 80 90 95 percent */
--black-a: #0000000d #0000001a #00000026 #0003 #0000004d #0006 #00000080 #0009 #000000b3 #000c #000000e6 #000000f2;
--white-a: #ffffff0d #ffffff1a #ffffff26 #fff3 #ffffff4d #fff6 #ffffff80 #fff9 #ffffffb3 #fffc #ffffffe6 #fffffff2;
```

Third-party brand colours are tokenised as `--color-provider-*` (for example Cloudflare `#f38020`, AWS `#f90`, Stripe `#513af3`, Supabase `#3ecf8e`, Datadog `#632ca6`, Linear `#222326` with tint `#5e6ad2`).

Text selection is `brand-solid` with `on-brand-solid-foreground`.

## 3. Typography

### 3.1 Families

| Family | Token | Weights shown | Role |
|---|---|---|---|
| Inter Variable | `--font-inter` | 400, 450, 500, 600 | All UI. Always with `font-feature-settings: "ss03"` |
| Berkeley Mono | `--font-berkeley-mono` | 400, 500, 600 | Code, IDs, technical values. Default mono |
| Heldane Text | `--font-heldane-text` | 400, 500, 700, with italics | Serif accent for editorial moments only |
| Departure Mono | `--font-departure-mono` | 400 | Pixel accent. Very rare |

The in-between weight is the system's signature: `font-semimedium` is **450**, used for avatars and menu items. Medium (500) is the working weight of the interface and far outnumbers regular in the shipped markup. Keyboard hints use Inter `ss02`. Inter's `ss03` provides rounded quotes and commas (from my knowledge of Inter, not stated on the site).

Global rendering: `font-synthesis: none`, `text-rendering: optimizeLegibility`, antialiased smoothing.

### 3.2 Font scale

Built on the 4px unit with deliberate +1px steps, which gives the odd sizes 11, 13 and 15.

| Token | 00 | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 | 11 | 12 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| px | 8 | 10 | 11 | 12 | 13 | 15 | 18 | 20 | 24 | 28 | 36 | 44 | 56 |

### 3.3 Text styles

| Class | Size / line | Tracking | Component |
|---|---|---|---|
| `text-heading-1` | 56 / 56 | -0.01em | `size={1}` |
| `text-heading-2` | 44 / 56 | -0.01em | `size={2}` |
| `text-heading-3` | 36 / 44 | -0.01em | `size={3}` |
| `text-heading-4` | 28 / 36 | -0.01em | `size={4}` |
| `text-heading-5` | 24 / 32 | -0.01em | `size={5}` |
| `text-heading-6` | 20 / 24 | -0.01em | `size={6}` |
| `text-body-lg` | 18 / 24 | | Text large |
| `text-body-base` | 15 / 24 | | Text base, the body default |
| `text-body-sm` | 13 / 20 | | Text small, the UI default |
| `text-caption-lg` | 12 / 16 | | Caption large, table headers |
| `text-caption-base` | 11 / 16 | | Caption base |
| `text-caption-sm` | 10 / 16 | | Caption small |
| `text-caption-xs` | 8 / 12 | | Caption extra small |
| `text-code-sm` | 13 / 20 | | Code `size="base"` |
| `text-code-xs` | 12 / 16 | | Code `size="sm"` and `"xs"` |

Component props:

- All type primitives take `weight`: `regular`, `semimedium`, `medium`, `semibold`, plus `truncate`.
- Caption takes `uppercase`, which adds `tracking-wider` (0.05em). Caption defaults to regular.
- Code takes colours `secondary`, `tertiary`, `brand` and `danger`.
- Tight line heights are set inline where needed, such as `text-body-sm/4` (13/16).

Conventions observed: documentation page titles are `heading-6` semibold with `text-pretty`. Mobile navigation bumps from 13px to 15px. Tables use `tabular-nums`.

### 3.4 Links

Inline links are underlined by default in a quiet colour:

- `text-decoration-color: border-strong`, moving to `secondary-foreground` on hover
- `text-underline-offset: 20%`, thickness `0.1em`, solid, `skip-ink: none`
- Opt out with `data-link-unstyled`, `data-button` or `data-heading` (headings underline only on hover)

## 4. Space, size and layout

**Unit:** `--spacing: 0.25rem` (4px), with half steps. The most used gaps are 2, 4, 6, 8, 12 and 16px, with 32px between page blocks.

**Control height scale** is shared across button, input, select, tabs and badge-like items:

| Size | xs | sm | md | lg | xl | 2xl |
|---|---|---|---|---|---|---|
| Height | 20 | 24 | 28 | 32 | 40 | 48 (tabs) |

**Breakpoints:** 40, 48, 64, 80 and 96rem. Components prefer container queries, such as `@container main (width>=48rem)`.

**Containers:** xs 320, sm 384, md 448, lg 512, xl 576, 2xl 672, 3xl 768.

**Blur:** 4, 8, 24, 40px. Backdrop blur is used only in edge fades, not as frosted panels.

**Z-index:** `z-overlay` and `z-popover` 50, `z-listbox` and `z-skip-link` 100.

### App shell (docs site)

- `html` and `body` are 100% height with `overflow: hidden`. Only `main` scrolls, with `scroll-smooth`.
- `body` is `container` on mobile and `shell` from 48rem up.
- Sidebar is 280px, hidden below 48rem.
- Nav item: 40px tall on mobile, 28px from 48rem, radius 6, padding-inline 8, active state `transparent-hover` with primary text. Group labels are 13px medium tertiary.
- Content column: max width 760px, padding-inline 24 (40 from 48rem), padding-block 40 (60 from 64rem), 32px between blocks and 16px within sections.
- A 0.5px divider separates the title from the content.

### Bento (intro page)

A grid with only 4px gaps and 4px outer padding, 5 columns by 7 rows at 80rem. Tiles are `container-recessed`, radius 16, `shadow-default`, minimum 200px tall, each holding one centred specimen. In dark mode tiles swap the shadow for a 0.5px `border-default`.

## 5. Shape and elevation

### 5.1 Radius

| Token | xs | sm | md | lg | xl | 2xl | 3xl | 4xl | 5xl | full |
|---|---|---|---|---|---|---|---|---|---|---|
| px | 2 | 4 | 6 | 8 | 10 | 12 | 16 | 20 | 24 | pill |

Radius scales with size: **controls** use 4 to 8, **popups and code cards** 10, **cards and dialogs** 12, **bento tiles and the command palette** 16, **drawers** 24. `md` is by far the most common. Nested corners use `rounded-[inherit]`.

### 5.2 Hairlines

0.5px is the default edge for table rows, inputs, kbd, avatars, card dividers and code headers. Thicker lines are deliberate: checkbox 1.5px, focus 1px, accordion dividers 1px. The divider scale is A 0.5, B 1 (default), C 1.2, D 1.5, E 2px.

### 5.3 Shadows

Shadows double as borders. Every level starts with a 0.5px ring.

```css
/* Inputs: --shadow-inner-1, drop-1, drop-2, drop-3 */
--s-default: 0 0 0 .5px var(--shadow-inner-1) inset,
             0 0 0 .5px var(--shadow-drop-1),
             0 1px 1px -1px var(--shadow-drop-2),
             0 1px 2px 0 var(--shadow-drop-3);

--s-border:  0 0 0 1px var(--shadow-border-color);

/* Light */
--s-large:   0 0 0 .5px var(--gray-a3), 0 2px 3px -2px var(--gray-a3),
             0 3px 12px -4px var(--black-a2), 0 4px 16px -8px var(--black-a1);
/* Dark */
--s-large:   0 0 0 1px var(--gray-a6), 0 2px 3px -2px var(--black-a3),
             0 3px 8px -2px var(--black-a6), 0 4px 12px -4px var(--black-a7);

--s-extra-large: 0 0 0 .5px var(--shadow-xl-inner-1) inset,
                 0 0 0 .5px var(--shadow-xl-drop-1),
                 0 8px 40px 0 var(--shadow-xl-drop-2),
                 0 12px 32px -16px var(--shadow-xl-drop-3);
```

| Variable | Light | Dark |
|---|---|---|
| `--shadow-inner-1` | `#0000` | `#ffffff12` |
| `--shadow-drop-1` | `#0000000f` | `#0000` |
| `--shadow-drop-2` | `#0000001a` | `#0000` |
| `--shadow-drop-3` | `#0000000d` | `#0000` |
| `--shadow-border-color` | `#00000012` | `#ffffff12` |
| `--shadow-xl-inner-1` | `#0000` | `#ffffff12` |
| `--shadow-xl-drop-1` | `#0000000f` | `#0000` |
| `--shadow-xl-drop-2` | `#0000000d` | `#0000000d` |
| `--shadow-xl-drop-3` | `#00000026` | `#00000026` |

**The key inversion:** light mode draws edges with outer dark rings. Dark mode drops those and uses an inset white rim, which reads as light catching the top of a surface.

Usage: `shadow-default` for inputs, secondary buttons, cards, dialogs. `shadow-extra-large` for menus, popovers and select lists. `shadow-border` for toasts.

## 6. Motion

| Duration | Use |
|---|---|
| 75ms | Select and combobox trigger colour |
| 100ms | Label colour |
| 150ms | Default. Button colour, input state |
| 200ms | Button transform, tab indicator, checkbox, overlays, accordion height |
| 300ms | Edge-fade opacity, icon-swap spring |
| 400ms | Toast stacking |

| Easing | Curve | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(0, 0, .2, 1)` | The default for UI response |
| `--ease-in-out` | `cubic-bezier(.4, 0, .2, 1)` | Tab text colour, global default |
| `--ease-out-quad` | `cubic-bezier(.25, .46, .45, .94)` | Viewfinder steps |
| `--ease-out-cubic` | `cubic-bezier(.215, .61, .355, 1)` | Chart draw |
| `--ease-out-quint` | `cubic-bezier(.23, 1, .32, 1)` | Checkbox |
| `--ease-in-out-cubic` | `cubic-bezier(.645, .045, .355, 1)` | Viewfinder scan |

**Patterns**

- Press: `scale(.97)`. On buttons it is opt-in through `scales`.
- Popups enter and exit with `scale(.95)` and opacity 0 over 200ms, from `--transform-origin`, so they grow out of their trigger.
- Dialog scrims fade over 200ms. The command palette appears instantly (`motion: instant`).
- Tab indicators slide using `translate`, `width` and `height` driven by CSS variables.
- Icon swaps use a critically damped spring (`bounce: 0`, `duration: .3`) from `blur(4px)`, opacity 0, scale .25.
- Toast: `scale 150ms ease-out, transform 400ms, opacity 400ms, height 400ms, box-shadow 200ms`.
- Sidebar nav has no transition at all (`transition-none`). Navigation should feel immediate.

**Signature loops**

| Name | Timing | Effect |
|---|---|---|
| `status-positive` | 1.2s `step-end`, staggered -0.3s | Stepped opacity marching across a glyph |
| `status-negative` | 1.2s `step-end`, edge delayed -0.8s | Stepped warning pulse |
| `shimmer` | 3s linear | Background sweep for in-progress text |
| `ring-arc` | 0.8s | Spinner arc via `stroke-dashoffset` |
| `breathe` | | Opacity 1 to 0.55 |
| `pulse` | 2s | Skeletons, opacity to 0.5 |
| `logo-cascade`, `logo-shake` | shake 3.6s linear | Logo loading |
| `viewfinder-focus`, `viewfinder-scan` | 3s | Crosshair glyph that rotates and scans |
| `chart-draw` | 1s ease-out-cubic | `clip-path` reveal, left to right |

`step-end` timing gives status glyphs a discrete, pixel-display feel, in contrast to the smooth interface.

## 7. Iconography and brand

- Icons ship from `@interfere/icons`, organised by path such as `arrow/right` or `face-smile/stroke`. Fill is the default style, with stroke variants.
- Icon names (`top-right-on-square`, `building-office-2`, `identification`) follow Heroicons-style naming. That is an observation, and I did not confirm the source of the drawings.
- Icons are drawn on a 16px viewBox and sized by the parent through `--icon-size`.
- Wordmark: viewBox 414 by 72, displayed at 48px high, coloured with `primary-foreground`.
- Icon mark: viewBox 80 by 60, displayed at 96px high on the brand page.
- The site gives no clear-space, minimum-size or misuse rules.

A recurring motif on the intro page is a live-selection highlight: text in Heldane with a `brand-subtle` fill, 1px `brand-solid` carets on each side, and a small `standout` tag labelling it. It looks like a design tool's selection handle.

## 8. Components

Package paths are `@interfere/design-system/primitives/<name>`. Every part exposes a `data-slot` attribute for styling hooks, and state uses data attributes (`data-checked`, `data-popup-open`, `data-disabled`).

Observed stack: Tailwind v4, class-variance variants, Base UI patterns, Sonner (toast), Vaul (drawer), cmdk (command), Shiki (code), input-otp.

### Button

Defaults: `variant="primary"`, `size="md"`, `shape="rounded"`.

| Size | Height | Padding-inline | Gap | Icon | Kbd | Font | Radius |
|---|---|---|---|---|---|---|---|
| xs | 20 | 6 | 4 | 12 | 14 | 12/16 | 4 |
| sm | 24 | 8 | 4 | 14 (icon-only 16) | 16 | 13/20 | 6 |
| md | 28 | 10 | 6 | 16 | 16 | 13/20 | 6 |
| lg | 32 | 12 | 6 | 16 | 16 | 13/20 | 8 |
| xl | 40 | 14 | 8 | 20 | 20 | 13/20 | 8 (icon-only 10) |
| none | auto | 0 | 0 | 16 | 16 | | |

| Variant | Fill | Text | Hover |
|---|---|---|---|
| primary | `inverted-solid` | `on-inverted-foreground` | `inverted-solid-hover` |
| secondary | `component-on-container-strong` plus `shadow-default` | `primary-foreground` | `…-strong-hover` |
| tertiary | `component` | `secondary-foreground` | `component-hover` |
| brand | `brand-solid` | `on-brand-solid-foreground` | `brand-solid-hover` |
| danger | `danger-solid` | `on-danger-solid-foreground` | `danger-solid-hover` |
| danger-subtle | `danger-subtle` | `danger-foreground` | `danger-subtle-hover` |
| warning | `warning-solid` | `on-warning-solid-foreground` | `warning-solid-hover` |
| transparent | none | `secondary-foreground` | `transparent-hover`, text to primary |
| link, link-primary, link-danger | none, no padding | secondary, brand, danger | Text colour only |

- Text is 500 weight, cursor is `default` (not pointer), `user-select: none`, labels truncate.
- Other props: `icon` (`start`, `end`, `only`), `shape` (`rounded`, `pill`), `scales`, a pending state and disabled.
- Disabled: `disabled` fill, `disabled-foreground` text, `not-allowed` cursor.
- **Optical padding:** the side next to an icon loses `--icon-offset` (2 or 4px) so the icon looks centred in its space.
- **Concentric kbd:** with a trailing kbd, padding-end becomes `(height - kbd) / 2`.
- **Touch:** on coarse pointers a pseudo-element expands xs by 8, sm by 6 and md by 4px per side.

### Inputs (Input, Textarea, Select, Combobox)

| Size | Height | Font | Radius | Padding start / end |
|---|---|---|---|---|
| sm | 24 | 12/16 | 6 | 6 / 4 |
| md | 28 | 13/20 | 8 | 8 / 6 |
| lg (select default) | 32 | 13/20 | 8 | 10 / 8 |
| xl | 40 | 13/20 | 8 | 12 / 10 |

Textarea uses `field-sizing: content` with no manual resize: sm min 64 radius 6, md min 80 radius 8, lg min 96 radius 10, xl min 112 radius 12.

| State | Fill | Text and edge |
|---|---|---|
| default | `component-on-container-strong` plus `shadow-default` | Primary text, `secondary-foreground` caret, tertiary placeholder |
| hover | `…-strong-hover` | |
| focus or open | `component-on-container-subtle-hover` | 1px ring and 0.5px inset ring in `brand-border-focus` |
| invalid | `danger-subtle` | `on-danger-subtle-foreground`, `danger-border-subtle` ring, `--tomato-a8` placeholder |
| disabled | `disabled` | `disabled-foreground`, no pointer events |

Variants are `default`, `ghost` and `inline` (no chrome until hover or focus). Icons sit in a tertiary slot at `inset-s-2` or `inset-e-2`, with padding increased to 26, 28 or 30px.

**Anti-zoom:** on coarse pointers, inputs render at 16px with a compensating `scale` (`--input-scale: .8125` for 13px, `.75` for 12px) so iOS does not zoom on focus.

Select triggers animate in 75ms. Menus match anchor width and cap at `min(24rem, available height)`. Select also supports grouped options, descriptions and danger items.

### Selection controls

- **Checkbox:** 14px, radius 4, 1.5px border, 200ms ease-out-quint, press `.97`, a 16px invisible hit expansion. Unchecked, checked, indeterminate, disabled.
- **Radio:** 16px circle. Also card, row and tile "choice box" layouts.
- **Switch:** pill, 2px padding, thumb is `on-brand-solid-foreground`. Checked is `brand-solid`, unchecked `component`. The thumb moves by switching `justify-start` to `justify-end`. Focus outline is 2px with 2px offset. Thumb height is 12px at `sm` and 24px at `md`.
- **Label:** 13px medium secondary, primary when the peer is checked, 8px gap.
- **Input OTP:** square slots, 8px gap, radius 6. The active slot is `brand-subtle` with a focus ring and brand text. 4 or 6 digits, plus invalid.

### Badge

| Size | Height | Font | Padding | Radius |
|---|---|---|---|---|
| sm | 16 | 11/16 | 6 | 4 |
| md (default) | 20 | 12/16 | 6 | 4 |
| lg | 24 | 13/20 | 8 | 6 |
| xl | 28 | 13/20 | 8 | 8 |

Variants: `default` (`component`, secondary), `transparent`, `inverted`, `outline` (inset ring), `brand`, `danger`, `success`, `warning`, `enterprise`. Shape is `rounded` or `pill`.

### Kbd

Sizes 16, 20, 24 (11, 12, 13px text). Radius 4, 0.5px border, `component` fill, secondary text, Inter `ss02`, weight 500. Uppercase by default, or `fit` for lowercase word keys. Variants `inverted` and `disabled`. **Hidden on coarse pointers.**

### Avatar and group

Sizes xxs 12, xs 16, sm 20, md 24 (default), lg 28, xl 32, 2xl 40, 3xl 48, 4xl 80. Fill `component`, weight 450, 0.5px outline inset by 0.5px. Circle or square. `deactivated` is 75% opacity and grayscale.

Groups overlap by 6 to 16px depending on size and use a **CSS mask cutout** rather than a coloured ring, so they work on any surface. Masks flip for RTL languages.

### Card

Defaults: `surface="subtle"`, `radius="2xl"`, `elevated`. Surfaces are `subtle`, `strong`, `container`, `card`, `transparent`. Radii are lg, xl, 2xl, 3xl. `divided` draws 0.5px dividers inset 16px from the left edge.

### Tabs and segmented control

| Size | Height | Radius | Padding-inline | Underline gap |
|---|---|---|---|---|
| sm | 24 | 4 | 8 | 12 |
| md (default) | 28 | 6 | 10 | 16 |
| lg | 32 | 8 | 12 | 16 |
| xl | 40 | 8 | 16 | 20 |
| 2xl | 48 | 8 | 20 | 20 |

Variants `default` (`component` track), `separated` and `underline`. The sliding indicator is `component-on-container-strong` with a 1px `gray-6` border (`gray-7` in dark). Triggers are medium weight, secondary becoming primary. Sizes xl and up use 15px text. Segmented controls can carry keyboard hints per item (Day D, Week W, Month M).

### Overlays

| Component | Surface | Radius | Details |
|---|---|---|---|
| Dialog | `modal`, `shadow-default` | 12 | Centred, max 448px, padding 16 (top 12), gap 16. Scrim black-a6 (dark black-a8). Variants: footer, small and large title, no close, danger |
| Drawer | `container` | 24 on the attached edge | Top or bottom max 85vh. Sides 75% up to 480px, can float with 8px inset |
| Menu, Context Menu, Popover, Select list | `component-on-sunken`, `shadow-extra-large` | 10 (also 8 or 16) | Min width 128, offset 4 |
| Tooltip | `standout` | 8 | Padding 10 by 6, 12px medium, `text-balance`, offset 4. **Forced dark scope** in both themes |
| Command | popup surface | 16 | Top 20% of viewport, max 720px, appears instantly |
| Toast | `page`, `shadow-border` | 10 | Title 13/18 medium, description 13/16 secondary, 18px icon coloured by type, small buttons. Types: default, success, error, warning, info, loading, promise |

**Menu item:** minimum 28px, 13px at weight 450, radius 6, padding 6 and 8, gap 8, 16px icons in secondary. Highlight is `transparent-hover`, danger uses `--tomato-a3`, inset items pad to 34px. A 2px gap between items comes from an `::after` bridge that keeps hover continuous. Shortcut and trailing icons align with `margin-inline-start: auto`.

### Data and content

- **Table:** `tabular-nums`, 0.5px row lines. Header 36px, 12px medium secondary, padding 12 by 8. Cells 13px primary, padding 12 by 10. Footer uses `card` fill. `interactive` rows highlight with `transparent-hover`, and pseudo-elements cover the row lines so the hover reads as one band.
- **Code Card:** radius 10, `--code-background: container`, `--code-divider: gray-3`, 0.5px header. Filename header, line numbers, highlighted lines, scrolling body.
- **Code (inline):** Berkeley Mono at 12 or 13px with colour props.
- **Accordion:** minimum 32px, radius 10, padding 8, 13px medium, `border-subtle` between items, panel inset 36 and 40, height 200ms ease-out.
- **Breadcrumb:** 13px medium, items padding 8 by 4, radius 6, hover `transparent-hover`, separators in `disabled-foreground`, 16px tertiary icons.
- **Divider:** sizes A to E, `default`, `subtle`, `strong`, padding xs 2 to lg 8, horizontal or vertical.
- **Reaction:** 24px pill, 1px border, gap 4. Selected is `brand-solid` border and `brand-subtle` fill.
- **Skeleton:** `component` fill with `pulse`. Shapes block 6, card 10, circle, text 4.
- **Spinner and sized glyphs:** xs 12, sm 16, md 20, lg 24, xl 28, or `inherit` from `--icon-size`.
- **Scroll Area:** eased edge fades of 56px vertical and 28px horizontal, tinted by `--scroll-area-surround-color`, hidden when the viewport has focus. Horizontal carousels add 80px fades with 8px backdrop blur.

## 9. Accessibility and resilience

- **Focus:** global `:focus-visible` is a 1px `brand-border-focus` outline with -1px offset and 2px radius. Larger controls use 2px.
- **Skip link** to `#main`, revealed on focus. `main` is focusable.
- **Reduced motion:** a global rule collapses durations and iterations, and button transitions and status loops only exist under `no-preference`.
- **Increased contrast:** `prefers-contrast: more` promotes every foreground and border step, for example secondary text to a12 and default borders to a7.
- **Forced colours:** hidden outlines become real 2px outlines.
- **Touch:** hit areas expand by pseudo-element, keyboard hints disappear, hover styles are gated by `@media (hover: hover)`.
- **RTL:** logical properties throughout, with language-matched overrides for masks.
- **Contrast caveat (my own reading):** tertiary and disabled text are low contrast by design. Tertiary is about 45% black in light mode, so reserve it for non-essential text.

## 10. Applying the system

**Do**

- Reach for gray and alpha first, and add colour only when it carries meaning.
- Use `primary` (ink) for the main action and keep `brand` for special emphasis.
- Use 13px medium for controls and 15px regular for reading.
- Give edges 0.5px, and on dark surfaces use an inset white rim rather than a drop shadow.
- Keep motion at 200ms or less with ease-out, and animate only `transform`, `opacity` and colours.
- Scale radius, padding and icon together with control height.
- Use transparent fills so components work on any surface.

**Don't**

- Don't use saturated backgrounds, gradients or decorative colour.
- Don't use a pointer cursor on buttons.
- Don't add spring bounce or long entrances to everyday UI.
- Don't use Heldane or Departure Mono for interface labels.
- Don't hard-code hex values in components. Use semantic tokens.
- Don't rely on tertiary text for information users must read.

## 11. Coverage and gaps

All 43 published pages were read: Introduction, Brand, Colors, Radius, Shadows, the 5 typography pages and all 33 primitives.

The site does not publish written guidance on principles, voice, content, logo usage or accessibility. Those subjects above are derived or marked as inferred. A few details were not recoverable: the `--color-paragraph-foreground` light value, the exact `breathe` and `logo-cascade` timings, and each primitive's pending-state visuals.

One quirk to avoid when reimplementing: the transparent button references `--color-bg-transparent`, which the stylesheet does not define. Use `--color-transparent`.
