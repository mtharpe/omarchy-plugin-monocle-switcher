# Grid switcher: no scrolling, taller and narrower cards

2026-12-15 — approved approach: **B** (wrapping grid, stepped sizes). Worst case
in real use is ~15 windows in one monocle stack.

## Intent

Today the strip is one horizontal row of cards; each card is a 48px icon
**beside** a 180px title block, ≈258px wide. On a 1920px monitor the seventh
card starts scrolling, and the `Flickable` then slides the row to follow the
selection. Scrolling makes it hard to see what else is in the stack, which is
exactly the information the strip exists to give.

The user wants every card visible at once: cards become **taller and narrower**,
icon above the title, and they wrap into rows instead of sliding sideways.

## How the other desktops do it (current sources)

- **GNOME** (gnome-shell main, 2026-12-14): square tiles, icon above name, all
  the same size. Steps the icon 96→64→48→32→22 and sets tile width = tile
  height, taking the first size whose row fits the monitor
  (`js/ui/altTab.js:741-781`). Still too wide at 22px → horizontal scroll with
  chevrons. Never wraps.
- **COSMIC** (cosmic-launcher): a vertical launcher list, 600px wide, fixed
  504px viewport, scrolls vertically past eight items (`src/app.rs:1146-1153`).
- **KDE** (kwin master, default "Thumbnail Grid"): thumbnail with caption
  below. Columns from 90% of screen width; rows grow while the grid stays
  within 70% of screen height; then the popup is clipped
  (`thumbnail_grid/contents/ui/main.qml:39-70`). Cells never shrink.
- **KDE "Large Icons"**: icons only, no per-item title, wraps into rows, one
  shared caption for the selected window.

Only GNOME shrinks and only KDE wraps; nobody both wraps and keeps a readable
title per card. Steps are therefore combined with wrapping here.

## Approaches considered

- **A — GNOME squares, one row, stepped down.** Simple, but at 15+ windows the
  label column becomes too narrow to tell windows apart, which recent work
  (profile line, four-line titles) exists to fix. Rejected.
- **B — wrapping grid with stepped card sizes.** Icon above a multi-line title;
  cards flow into centred rows; if the rows exceed a height budget, step the
  title down (4 → 2 → 1 lines) and re-flow. Titles stay readable and nothing
  scrolls. **Chosen.**
- **C — fixed grid, clip past the budget** (KDE's default behaviour). Simpler by
  one step, but drops cards exactly in the case that motivates the change.

## Design

### Card

Vertical instead of horizontal:

```
┌──────────────┐
│      ▣       │   icon, centred, 48px
│  kitty       │   title, up to 4 lines, centred,
│  ~/src/…     │   elided past the last line
│              │
└──────────────┘
```

- Content width `Style.space(150)`; card width = content + `Style.space(40)`
  padding ≈ 190px (from ≈258px).
- Every card is the **same height**: the title area is sized for the maximum
  line count of the current step, with the text block vertically centred, so
  cards line up in a grid whatever their title length. (Both GNOME and KDE use
  homogeneous cells.)
- Text is centre-aligned under the centre-aligned icon, as GNOME and KDE both
  do. This is a call, easy to switch to left on seeing it.
- Selection colours, radius, border, padding scale, icon fallback letter and
  click-to-activate are unchanged.

### Keeps Omarchy's look (user constraint)

Only the card's **geometry** changes; it must read as the same theme-drawn
card it is today.

- Colours stay exactly `Commons.Color.background` / `foreground` / `accent` /
  `muted`; the selected card keeps the accent fill with background-coloured
  content, and the unselected card the background fill with a muted border.
  No new colours, gradients or shadows.
- Radius stays `Style.cornerRadius`, border `Style.space(1)`, padding
  `Style.space(20)`, title `Style.font.body` in `Style.font.family`, fallback
  letter `Style.font.heading` bold. Nothing is hardcoded in pixels, so a
  theme's spacing or font scale carries into the grid unchanged.
- The card is the same rectangle it is now, rotated: every visible element
  moves, nothing new appears.

### Grid

- Replace `Flickable` + `Row` with a centred block of `Column`-of-`Row`s, so a
  partial last row is centred under the rows above it (a plain `Grid` would
  left-align it).
- `availableWidth` = `surface.width - Style.space(48)` (as today);
  `availableHeight` = 70% of `surface.height`, matching KDE's budget.
- `columns = clamp(floor((availableWidth + gap) / (cardWidth + gap)), 1, count)`,
  `rows = ceil(count / columns)`.
- Selection steps through entries by index (left to right, top to bottom,
  wrapping both ways) as it does now; there is no scroll-following code and no
  `centerOn`.
- **Size steps**, in order, each tried only if the previous overflows
  `availableHeight`: title 4 lines → 3 lines → 2 lines → 1 line, with the icon
  shrinking 48 → 32 on the 2-line and 1-line steps. Every step that fits is
  used whole for the session.
- If even the last step overflows (more windows than any real stack), the grid
  is clipped to the height budget. This is the only degenerate case, and it
  never produces a scrollable surface.

### Expected sizes on this machine (1920×1080, both monitors)

- 4-line step: 190 + 12 gap → 9 columns. 9–18 windows is two rows
  (~380px), well inside the 756px budget. 15 windows → 2 rows, no stepping.
- On a 1366×768 laptop the same 15 windows still fits at the 4-line step:
  3 rows × 160 + 24 gap = 504px inside a 537px budget.

### Removed

`Flickable` (`scroller`), `centerOn()`, `onSelectedIndexChanged`, the scrolling
properties, and the `strip.width > 0` visibility test (becomes the grid block's
width). The input `mask` follows the new block, so clicks outside the cards
still pass through.

## Testing

The pure part — choosing the step and the column count — goes in `Switcher.js`
as `grid(count, availableWidth, availableHeight, gap, sizes)`, returning
`{ step, columns, rows }`; QML supplies the `sizes` array (each step's card
width, height and line count built from `Style` tokens). Cases in
`tests/switcher-test.js`: one row when everything fits, the exact column
boundary, 15 windows at the 4-line step landing in two rows, a short screen
choosing a lower step, an absurd count falling to the last step, and count 0/1
degenerating cleanly.

Visual check: open a monocle workspace with 15 windows and confirm one grid,
no horizontal movement, the selected card readable.

## Left to the builder

Exact pixel widths and the gap; whether the centre-aligned title reads well;
the precise height of a title line from `Style.font.body`.
