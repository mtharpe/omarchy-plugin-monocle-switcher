# Grid Switcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the horizontally scrolling strip of wide cards with a centred, wrapping grid of taller, narrower cards that never scrolls.

**Architecture:** A pure `Switcher.grid()` in `Switcher.js` picks the card-size step and the column/row count from the window count, the available space and a list of step sizes; node tests cover it. `SwitcherPanel.qml` builds that step list from `Style` tokens and a `FontMetrics` line height, lays the entries out as a `Column` of centred `Row`s, and drops the `Flickable` and its scroll-following code.

**Tech Stack:** QML (Quickshell inside `omarchy-shell`), ES5 `.pragma library` JavaScript, node `assert` tests.

**Spec:** `docs/superpowers/specs/2026-12-15-grid-switcher-design.md`

## Global Constraints

- `Switcher.js` stays ES5, pure, no QML imports (file header comment, lines 1-7).
- All sizes in QML go through `Style.space(px)` / `Style.font.*`; colours through `Commons.Color`. No raw pixel literals outside `Style.space()`.
- Card content width `Style.space(150)`, horizontal and vertical padding `Style.space(20)` each side (card ≈ 190px wide at scale 1).
- Gap between cards, both axes: `Style.space(12)` (unchanged).
- `availableWidth = surface.width - Style.space(48)` (unchanged); `availableHeight = Math.floor(surface.height * 0.7)`.
- Steps, in order: `{lines: 4, icon: 48}`, `{lines: 3, icon: 48}`, `{lines: 2, icon: 32}`, `{lines: 1, icon: 32}` (icon in `Style.space()` units).
- Every card in a session has the same width and height (homogeneous cells).
- Icon centred above the title; title centre-aligned, `Text.Wrap`, `maximumLineCount` = the step's lines, `Text.ElideRight`, `Text.PlainText`.
- Never a scrollable surface. Overflow past the last step clips at the height budget.
- Unchanged behaviour: selection/accent colours, border, radius, fallback letter, click-to-activate, input mask limited to the cards, no keyboard focus, MRU order, stepping by index with wrap.
- **Omarchy look (user constraint):** only the card's geometry changes. Colours stay `Commons.Color.background` / `foreground` / `accent` / `muted` (selected = accent fill with background content, unselected = background fill with a muted border), radius `Style.cornerRadius`, border `Style.space(1)`, title `Style.font.body`, fallback letter `Style.font.heading` bold. No new colours, gradients or shadows.
- Run tests with `node tests/switcher-test.js`; it must print `switcher-test: ok`.

## Review Focus

1. **Windows opening or closing while the grid is up** — `rows`/`columns` change mid-session; the highlighted card must remain the one at `root.selectedIndex`, with no stale highlight in a row that re-flowed. (Task 2, Step 6 check b.)
2. **Theme font size or spacing scale other than default** — the step heights must come from `FontMetrics` and `Style.space()`, so a larger font yields taller cards and possibly a lower step, never clipped titles inside a card. (Task 2, Step 6 check d.)
3. **A title with no spaces** (a long URL or path) — must wrap within the card width and elide on its last line, never widen the card. (Task 2, Step 6 check c.)
4. **Clicks outside the grid** — must still pass through to the windows below; the input mask must follow the new grid item, not the deleted `scroller`. (Task 2, Step 6 check e.)
5. **A partial last row** — must be centred under the full rows, and rows are balanced (10 windows → 5 + 5, not 9 + 1). Pinned in Task 1 tests; visual in Task 2, Step 6 check a.

---

### Task 0: Land the uncommitted profile-line removal on its own

The working tree already holds an uncommitted change (not part of this plan) that removes the Chrome profile line from `README.md`, `Switcher.js`, `SwitcherPanel.qml`, `docs/design.md` and `tests/switcher-test.js`. Every later task edits those same files, so it must not get swept into a grid commit.

- [ ] **Step 1: Confirm with the user** that the pending profile-line removal should be committed as-is. If they say no, stop and ask how to proceed.

- [ ] **Step 2: Verify tests pass on it**

Run: `node tests/switcher-test.js`
Expected: `switcher-test: ok`

- [ ] **Step 3: Commit it alone**

```bash
git add README.md Switcher.js SwitcherPanel.qml docs/design.md tests/switcher-test.js
git commit -m "refactor: drop the Chrome profile line; cards show titles only"
```

- [ ] **Step 4: Commit the spec and this plan**

```bash
git add docs/superpowers/specs/2026-12-15-grid-switcher-design.md docs/superpowers/plans/2026-12-15-grid-switcher.md
git commit -m "docs: grid switcher design and plan"
```

---

### Task 1: `Switcher.grid()` — step and column choice

**Files:**
- Modify: `Switcher.js` (append after `clamp`, before `remember`)
- Test: `tests/switcher-test.js` (new section before the final `console.log`)

**Interfaces:**
- Produces: `grid(count, availableWidth, availableHeight, gap, sizes)` →
  `{ step: int, columns: int, rows: int }`.
  `sizes` is an array of `{ width: number, height: number }`, best step first.
  Exposed to QML as `Switcher.grid(...)`.

Algorithm (the tests below pin it; this is the one part they don't fully determine):

```
n = count, coerced: non-finite or < 1 → return { step: 0, columns: 0, rows: 0 }
for i in 0..sizes.length-1:
  maxColumns = floor((availableWidth + gap) / (sizes[i].width + gap)), at least 1, at most n
  rows       = ceil(n / maxColumns)
  columns    = ceil(n / rows)                // balance the rows
  height     = rows * sizes[i].height + (rows - 1) * gap
  if height <= availableHeight or i is the last step: return { step: i, columns, rows }
```

Balancing (`columns = ceil(n / rows)`) is the builder's call from the spec's "partial last row centred": it keeps the row count the width allows but spreads cards evenly.

- [ ] **Step 1: Write the failing tests**

```js
// --- grid: card-size step and balanced rows, never scrolling ---------------

const SIZES = [
  { width: 190, height: 160 }, { width: 190, height: 144 },
  { width: 190, height: 112 }, { width: 190, height: 96 }
]
function g(count, w, h) {
  const r = S.grid(count, w, h, 12, SIZES)
  return { step: r.step, columns: r.columns, rows: r.rows }
}

// Everything fits in one row at the first step.
assert.deepStrictEqual(g(3, 1872, 756), { step: 0, columns: 3, rows: 1 })
// Exact column boundary: 9 cards need 9*190 + 8*12 = 1806.
assert.deepStrictEqual(g(9, 1806, 756), { step: 0, columns: 9, rows: 1 })
assert.deepStrictEqual(g(9, 1805, 756), { step: 0, columns: 5, rows: 2 })
// The real case: 15 windows on 1920x1080 → two balanced rows, first step.
assert.deepStrictEqual(g(15, 1872, 756), { step: 0, columns: 8, rows: 2 })
// Balanced: 10 windows is 5 + 5, not 9 + 1.
assert.deepStrictEqual(g(10, 1872, 756), { step: 0, columns: 5, rows: 2 })
// A short screen steps down until the rows fit: 3 rows of 112 + 2 gaps = 360.
assert.deepStrictEqual(g(15, 1318, 400), { step: 2, columns: 5, rows: 3 })
// An absurd count falls to the last step and reports its true size (clipped by QML).
assert.deepStrictEqual(g(200, 1872, 756), { step: 3, columns: 9, rows: 23 })
// Narrower than one card: one column.
assert.deepStrictEqual(g(3, 100, 2000), { step: 0, columns: 1, rows: 3 })
// Degenerate counts.
assert.deepStrictEqual(g(1, 1872, 756), { step: 0, columns: 1, rows: 1 })
assert.deepStrictEqual(g(0, 1872, 756), { step: 0, columns: 0, rows: 0 })
assert.deepStrictEqual(g(NaN, 1872, 756), { step: 0, columns: 0, rows: 0 })
```

Also update the header comment's function list (line 1) to include `grid`.

- [ ] **Step 2: Run to verify it fails**

Run: `node tests/switcher-test.js`
Expected: FAIL — `TypeError: S.grid is not a function`

- [ ] **Step 3: Implement `grid(count, availableWidth, availableHeight, gap, sizes)` in `Switcher.js`**

ES5, per the algorithm above, with a doc comment in the file's style ("The card-size step and the grid shape for count cards: …").

- [ ] **Step 4: Run to verify it passes**

Run: `node tests/switcher-test.js`
Expected: `switcher-test: ok`

- [ ] **Step 5: Commit**

```bash
git add Switcher.js tests/switcher-test.js
git commit -m "feat: choose a card size and balanced grid shape for the switcher"
```

---

### Task 2: Vertical cards in a wrapping grid

**Files:**
- Modify: `SwitcherPanel.qml:697` (delete `onSelectedIndexChanged`), `SwitcherPanel.qml:699-848` (the `PanelWindow` contents)
- Modify: `docs/design.md:65-73` ("The strip" paragraph), `docs/design.md:109-110` (card titles), `docs/design.md:265` (open details)
- Modify: `README.md` — the feature bullets that describe the card/strip shape
- Modify: `docs/superpowers/specs/2026-12-15-grid-switcher-design.md` — the "1366×768 laptop … 2-line step" line is wrong with real heights (15 cards fit at the 4-line step: 3 rows × 160 + 24 = 504 ≤ 537); replace it with that arithmetic.

**Interfaces:**
- Consumes: `Switcher.grid(count, availableWidth, availableHeight, gap, sizes)` → `{ step, columns, rows }` (Task 1).
- Produces: nothing other tasks use.

- [ ] **Step 1: Add the sizing properties inside `surface` (the `PanelWindow`)**

- `FontMetrics { id: titleMetrics; font.family: Style.font.family; font.pixelSize: Style.font.body }`; line height `Math.ceil(titleMetrics.lineSpacing)`.
- `readonly property var steps` — the four steps from Global Constraints, each mapped to `{ lines, icon: Style.space(icon), width: Style.space(150) + 2 * Style.space(20), height: 2 * Style.space(20) + Style.space(icon) + Style.space(8) + lines * lineHeight }`.
- `readonly property var layout: Switcher.grid(root.entries.length, width - Style.space(48), Math.floor(height * 0.7), Style.space(12), steps)`.
- `readonly property var size: steps[layout.step]`.

- [ ] **Step 2: Replace `Flickable { id: scroller … }` with the grid**

- `Item { id: gridBox; anchors.centerIn: parent }`, sized to the `Column`'s implicit size, height capped at `Math.floor(surface.height * 0.7)`, `clip: true`, `visible: root.entries.length > 0`.
- Inside it, a `Column { spacing: Style.space(12) }` with a `Repeater { model: surface.layout.rows }`; each row delegate is a `Row { spacing: Style.space(12); anchors.horizontalCenter: parent.horizontalCenter }` whose `Repeater` model is `root.entries.slice(rowIndex * columns, (rowIndex + 1) * columns)`.
- A card's global index is `rowIndex * surface.layout.columns + index`; `selected` and `activateCard` use it / `modelData.address` as today.
- `mask: Region { item: gridBox }`.
- Delete `centerOn`, `scroller`, `strip`, and `root.onSelectedIndexChanged`.

- [ ] **Step 3: Make the card vertical**

- Fixed `width: surface.size.width`, `height: surface.size.height`; colours, radius, border and `MouseArea` unchanged.
- Replace `cardRow` with a `Column { anchors.centerIn: parent; spacing: Style.space(8) }`: the icon slot (`surface.size.icon` square, centred horizontally; fallback-letter `Rectangle` and `IconImage` sized to it), then the title `Text` with `width: Style.space(150)`, `horizontalAlignment: Text.AlignHCenter`, `maximumLineCount: surface.size.lines`, the rest as today.
- Remove the old `textSlot` wrapper.

- [ ] **Step 4: Update the docs**

- `docs/design.md` "The strip" paragraph: a centred grid of cards, each a centred icon above a title wrapped to at most four lines (150px text, elided); rows balanced and wrapped within 70% of the monitor height; size steps 4→3→2→1 lines (icon 48→32 at 2 lines); clipped, never scrolled, past the last step. Point to `Switcher.grid`. Update the card-titles paragraph's "four lines" to "up to four lines, fewer on a crowded screen".
- `README.md`: describe the grid where the strip shape is described; add a note under the screenshots that they show the previous single-row strip until retaken.
- Fix the spec line named in **Files** above.

- [ ] **Step 5: Run unit tests and reload the shell**

Run: `node tests/switcher-test.js` → `switcher-test: ok`
Reload `omarchy-shell` (the plugin is symlinked from `~/.config/omarchy/plugins/`), then check `journalctl --user -b --since "-2 min" | grep -i -E "monocle|SwitcherPanel|qml"` shows no QML errors for `SwitcherPanel.qml`.

- [ ] **Step 6: Visual check — ask the user to run it** (it moves focus on their desktop)

On a monocle workspace, hold Alt and tap Tab with:
- a. **3, 10 and 15 windows**: one row; two rows of 5 + 5; two rows of 8 + 7, last row centred. No horizontal movement while stepping.
- b. **Close a window** (from another terminal, e.g. `hyprctl dispatch closewindow address:…`) while the grid is up: the grid re-flows and exactly one card, the selected window, is highlighted.
- c. **A window titled with a long unbroken string** (e.g. `kitty --title "$(printf 'x%.0s' {1..200})"`): it wraps inside the card and elides; the card is no wider than the others.
- d. **A larger shell font** (bump `[font] base-size` in shell.toml, reload): cards grow, titles are not clipped inside cards. Revert afterwards.
- e. **Click outside the grid** while it is up: the click reaches the window below. Click a card: it focuses that window.

- [ ] **Step 7: Commit**

```bash
git add SwitcherPanel.qml docs/design.md README.md docs/superpowers/specs/2026-12-15-grid-switcher-design.md
git commit -m "feat: show the switcher as a wrapping grid of vertical cards"
```
