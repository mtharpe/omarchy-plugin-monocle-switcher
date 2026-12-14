.pragma library

// Pure ordering, stepping and gate logic for the monocle switcher.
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
