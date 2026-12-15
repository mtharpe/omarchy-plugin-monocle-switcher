.pragma library

// Pure ordering, stepping, grid shape and gate logic for the monocle switcher.
//
// No QML imports and no state: every function takes its inputs and returns a
// value, so node can unit-test this file directly (tests/switcher-test.js).
// ES5 style, matching the sibling notification plugin's JavaScript.

// Which behavior a step gets: the strip, nothing at all, or the stock pair.
// Only an exact "monocle" with two or more windows opens the switcher.
function gate(layout, count) {
  if (typeof layout !== "string") layout = ""
  if (layout !== "monocle") return "stock"
  return Number(count) >= 2 ? "switcher" : "none"
}

// A new array: entries whose address is in mru first, in mru order, then the
// rest in input order. Duplicate and unknown mru addresses are tolerated, and
// entries without an address simply fall through to the tail.
function order(entries, mru) {
  if (!entries) return []
  if (!mru) mru = []
  var emitted = []
  var out = []
  var i, j, address
  for (i = 0; i < mru.length; i++) {
    address = mru[i]
    for (j = 0; j < entries.length; j++) {
      if (!emitted[j] && entries[j] && entries[j].address === address) {
        out.push(entries[j])
        emitted[j] = true
      }
    }
  }
  for (j = 0; j < entries.length; j++) {
    if (!emitted[j]) out.push(entries[j])
  }
  return out
}

// The index dir steps to, wrapping both ways. An empty list has no index; a
// negative starting index enters at the end for dir < 0, else at the start.
function step(current, length, dir) {
  var n = Number(length)
  if (!isFinite(n)) n = 0
  var d = Number(dir)
  if (!isFinite(d)) d = 0
  if (n <= 0) return -1
  var c = Number(current)
  if (c < 0) return d < 0 ? n - 1 : 0
  if (!isFinite(c)) c = 0
  return ((c + d) % n + n) % n
}

// A still-valid index is kept; anything else restarts at 0. No windows, no
// index.
function clamp(current, length) {
  var n = Number(length)
  if (!isFinite(n)) n = 0
  if (n <= 0) return -1
  var c = Number(current)
  if (c >= 0 && c < n) return c
  return 0
}

// The card-size step and the grid shape for count cards, so the strip never
// scrolls. sizes lists every step a card may take, best first ({width,
// height} each). The first step whose rows fit availableHeight wins; the last
// step is used even if it does not, and the caller clips. Columns are then
// balanced across the rows (10 cards are 5 + 5, not 9 + 1) so the short last
// row stays centred. lastRow is how many cards that last row holds, for the
// input mask. No cards, no grid.
function grid(count, availableWidth, availableHeight, gap, sizes) {
  var n = Number(count)
  var out = { step: 0, columns: 0, rows: 0, lastRow: 0 }
  if (!isFinite(n) || n < 1) return out
  n = Math.floor(n)
  var steps = (sizes && typeof sizes.length === "number") ? sizes : []
  if (steps.length === 0) return out

  var g = Number(gap)
  if (!isFinite(g) || g < 0) g = 0
  var width = Number(availableWidth)
  if (!isFinite(width)) width = 0
  var height = Number(availableHeight)
  if (!isFinite(height)) height = 0

  var last = steps.length - 1
  for (var i = 0; i <= last; i++) {
    var size = steps[i] || {}
    var cardWidth = Number(size.width)
    var cardHeight = Number(size.height)
    if (!isFinite(cardWidth) || cardWidth < 0) cardWidth = 0
    if (!isFinite(cardHeight) || cardHeight < 0) cardHeight = 0

    var maxColumns = Math.floor((width + g) / (cardWidth + g))
    if (!isFinite(maxColumns)) maxColumns = 0
    if (maxColumns < 1) maxColumns = 1
    if (maxColumns > n) maxColumns = n

    var rows = Math.ceil(n / maxColumns)
    var columns = Math.ceil(n / rows)
    var used = rows * cardHeight + (rows - 1) * g
    if (used <= height || i === last) {
      out.step = i
      out.columns = columns
      out.rows = rows
      out.lastRow = n - (rows - 1) * columns
      return out
    }
  }
  return out
}

// A new mru list with address at the front, existing duplicates removed and
// the length capped at cap (default 100). A missing or non-string address
// returns a plain copy unchanged.
function remember(mru, address, cap) {
  var list = (mru && typeof mru.length === "number") ? mru : []
  if (typeof address !== "string" || address === "") return list.slice(0)
  if (cap === undefined || cap === null) cap = 100
  else {
    cap = Number(cap)
    if (!isFinite(cap)) cap = 100
  }
  if (cap < 0) cap = 0
  cap = Math.floor(cap)
  var out = [address]
  var i, value
  for (i = 0; i < list.length; i++) {
    value = list[i]
    if (value !== address && out.indexOf(value) === -1) out.push(value)
  }
  return out.slice(0, cap)
}

// Icon names to try for a window, in order: the desktop entry's icon, then
// the app id itself. Empty values are dropped and a duplicate is not repeated.
function iconCandidates(entryIcon, appId) {
  var icon = String(entryIcon === undefined || entryIcon === null ? "" : entryIcon).trim()
  var id = String(appId === undefined || appId === null ? "" : appId).trim()
  var out = []
  if (icon) out.push(icon)
  if (id && id !== icon) out.push(id)
  return out
}

// Build the icon-name index from the scan's "<rank>\t<path>" lines. The scan
// prints the XDG icon directories in precedence order and /usr/share/pixmaps
// last, one rank per directory. The earliest directory wins; within a rank an
// SVG beats a PNG; otherwise the first line seen is kept. Extensionless files
// are not icons and are skipped.
function parseIconIndex(text) {
  var best = {}
  var lines = String(text === undefined || text === null ? "" : text).split("\n")
  var i, line, tab, rank, path, slash, file, dot, name, svg, current
  for (i = 0; i < lines.length; i++) {
    line = lines[i]
    if (!line) continue
    tab = line.indexOf("\t")
    if (tab <= 0) continue
    rank = Number(line.slice(0, tab))
    path = line.slice(tab + 1)
    if (!isFinite(rank) || rank < 0 || path.charAt(0) !== "/") continue
    slash = path.lastIndexOf("/")
    file = path.slice(slash + 1)
    dot = file.lastIndexOf(".")
    if (dot <= 0) continue
    name = file.slice(0, dot)
    if (!name) continue
    svg = /\.svg$/i.test(path)
    current = best[name]
    if (!current || rank < current.rank || (rank === current.rank && svg && !current.svg)) {
      best[name] = { rank: rank, svg: svg, path: path }
    }
  }
  var out = {}
  for (var key in best) {
    if (Object.prototype.hasOwnProperty.call(best, key)) out[key] = best[key].path
  }
  return out
}

