// Switcher.js — gate, order, step, clamp, grid, remember. Run by node:
//   node tests/switcher-test.js
//
// Loads Switcher.js into a vm context the way the plugin loads it, with the
// QML pragma stripped (the pattern of tharpem.notifications/tests/duration-test.js).
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert")

function load(name) {
  return fs.readFileSync(path.join(__dirname, "..", name), "utf8")
    .replace(/^\.pragma library$/m, "")
}

const ctx = vm.createContext({})
vm.runInContext(load("Switcher.js"), ctx)
const S = ctx

function win(address) { return { address: address, appId: "app", title: "title " + address } }
// Arrays built inside the vm context have another realm's prototype, so copy
// them into this realm with host-side methods before deepStrictEqual.
function list(value) { return Array.prototype.slice.call(value) }
function addrs(value) { return Array.prototype.map.call(value, function (e) { return e.address }) }

// --- gate: only monocle with two or more windows opens the switcher --------

assert.strictEqual(S.gate("monocle", 3), "switcher")
assert.strictEqual(S.gate("monocle", 2), "switcher")
assert.strictEqual(S.gate("monocle", 1), "none")
assert.strictEqual(S.gate("monocle", 0), "none")
assert.strictEqual(S.gate("dwindle", 3), "stock")
assert.strictEqual(S.gate("", 5), "stock")
assert.strictEqual(S.gate(null, 3), "stock")
// Beyond the plan: the layout match is exact, non-strings act as "".
assert.strictEqual(S.gate("Monocle", 3), "stock")
assert.strictEqual(S.gate(undefined, 2), "stock")
assert.strictEqual(S.gate({}, 3), "stock")
assert.strictEqual(S.gate("monocle", -1), "none")

// --- order: mru addresses first in mru order, the rest in input order ------

assert.deepStrictEqual(addrs(S.order([win("a"), win("b"), win("c")], ["c", "a"])), ["c", "a", "b"])
assert.deepStrictEqual(addrs(S.order([win("a"), win("b")], [])), ["a", "b"])
assert.deepStrictEqual(addrs(S.order([win("a"), win("b")], ["zzz", "b"])), ["b", "a"])
// Beyond the plan:
assert.deepStrictEqual(addrs(S.order([win("a"), win("b"), win("c")], ["c", "c", "a"])), ["c", "a", "b"])
assert.deepStrictEqual(addrs(S.order([win("a"), win("b")], null)), ["a", "b"])
assert.deepStrictEqual(addrs(S.order([], ["a"])), [])
assert.deepStrictEqual(addrs(S.order(null, ["a"])), [])
// Entries without an address survive, in input order at the end.
var mixed = [win("a"), { title: "no address" }, win("b")]
assert.deepStrictEqual(addrs(S.order(mixed, ["b"])), ["b", "a", undefined])
// Inputs are not mutated; the result is a new array of the same objects.
var inEntries = [win("a"), win("b")], inMru = ["b"]
var ordered = S.order(inEntries, inMru)
assert.deepStrictEqual(addrs(inEntries), ["a", "b"])
assert.deepStrictEqual(inMru, ["b"])
assert.notStrictEqual(ordered, inEntries)
assert.strictEqual(ordered[0], inEntries[1])
assert.strictEqual(ordered[1], inEntries[0])

// --- step: wrap both ways; length <= 0 is -1; negative start is entry ------

assert.strictEqual(S.step(0, 3, 1), 1)
assert.strictEqual(S.step(2, 3, 1), 0)
assert.strictEqual(S.step(0, 3, -1), 2)
assert.strictEqual(S.step(-1, 3, 1), 0)
assert.strictEqual(S.step(-1, 3, -1), 2)
assert.strictEqual(S.step(0, 0, 1), -1)
assert.strictEqual(S.step(5, 3, 1), 0)
// Beyond the plan:
assert.strictEqual(S.step(0, 1, 1), 0)
assert.strictEqual(S.step(0, 1, -1), 0)
assert.strictEqual(S.step(7, 1, 1), 0)
assert.strictEqual(S.step(-1, 1, 1), 0)
assert.strictEqual(S.step(-1, 1, -1), 0)
assert.strictEqual(S.step(2, 3, -1), 1)
assert.strictEqual(S.step(5, 3, -1), 1)
assert.strictEqual(S.step(0, 3, 0), 0)
assert.strictEqual(S.step(0, -1, 1), -1)

// --- clamp: keep a valid index, otherwise start at 0 ----------------------

assert.strictEqual(S.clamp(1, 3), 1)
assert.strictEqual(S.clamp(3, 3), 0)
assert.strictEqual(S.clamp(-1, 3), 0)
assert.strictEqual(S.clamp(0, 0), -1)
// Beyond the plan:
assert.strictEqual(S.clamp(2, 3), 2)
assert.strictEqual(S.clamp(0, -2), -1)
assert.strictEqual(S.clamp(-1, 0), -1)

// --- remember: address first, deduped, capped (default 100) ---------------

assert.deepStrictEqual(list(S.remember(["b", "a"], "a", 10)), ["a", "b"])
assert.deepStrictEqual(list(S.remember(["a"], "a", 1)), ["a"])
assert.deepStrictEqual(list(S.remember(["a", "b", "c"], "d", 2)), ["d", "a"])
assert.deepStrictEqual(list(S.remember(["a"], "", 10)), ["a"])
// Beyond the plan:
assert.deepStrictEqual(list(S.remember(["a", "b", "a", "c"], "d", 10)), ["d", "a", "b", "c"])
assert.deepStrictEqual(list(S.remember(["a", "a"], "a", 10)), ["a"])
assert.deepStrictEqual(list(S.remember(["a", "b"], "c")), ["c", "a", "b"])
assert.deepStrictEqual(list(S.remember(null, "a", 10)), ["a"])
assert.deepStrictEqual(list(S.remember(undefined, "a", 10)), ["a"])
assert.deepStrictEqual(list(S.remember(["a"], 5, 10)), ["a"])
assert.deepStrictEqual(list(S.remember(["a"], null, 10)), ["a"])
assert.deepStrictEqual(list(S.remember(["a"], undefined, 10)), ["a"])
assert.deepStrictEqual(list(S.remember(["a"], "b", 0)), [])
var big = []
for (var i = 0; i < 150; i++) big.push("w" + i)
var capped = S.remember(big, "new", undefined)
assert.strictEqual(capped.length, 100)
assert.strictEqual(capped[0], "new")
assert.strictEqual(capped[99], "w98")
// The input list is copied, not mutated.
var inMru2 = ["b", "a"]
var remembered = S.remember(inMru2, "a", 10)
assert.deepStrictEqual(inMru2, ["b", "a"])
assert.notStrictEqual(remembered, inMru2)

// --- iconCandidates: entry icon first, then the app id, no duplicates ------

assert.deepStrictEqual(list(S.iconCandidates("zoom", "app.id")), ["zoom", "app.id"])
assert.deepStrictEqual(list(S.iconCandidates("app.id", "app.id")), ["app.id"])
assert.deepStrictEqual(list(S.iconCandidates("", "app.id")), ["app.id"])
assert.deepStrictEqual(list(S.iconCandidates(null, "")), [])
assert.deepStrictEqual(list(S.iconCandidates("  zoom  ", " app ")), ["zoom", "app"])
assert.deepStrictEqual(list(S.iconCandidates("/abs/icons/zoom.svg", "app")), ["/abs/icons/zoom.svg", "app"])

// --- parseIconIndex: earliest dir wins, svg beats png within a dir --------

var idx = S.parseIconIndex([
  "0\t/home/u/icons/hicolor/scalable/apps/zoom.svg",
  "0\t/home/u/icons/hicolor/256x256/apps/zoom.png",
  "1\t/usr/share/icons/hicolor/256x256/apps/zoom.png",
  "1\t/usr/share/icons/hicolor/scalable/apps/other.svg",
  "2\t/usr/share/pixmaps/pix.png",
  "garbage",
  "3\t/usr/share/icons/hicolor/apps/noext"
].join("\n"))
assert.strictEqual(idx.zoom, "/home/u/icons/hicolor/scalable/apps/zoom.svg")
assert.strictEqual(idx.other, "/usr/share/icons/hicolor/scalable/apps/other.svg")
assert.strictEqual(idx.pix, "/usr/share/pixmaps/pix.png")
assert.strictEqual(idx.noext, undefined)
// A png in an earlier directory beats an svg in a later one.
assert.strictEqual(S.parseIconIndex("0\t/a/apps/zoom.png\n1\t/b/apps/zoom.svg").zoom, "/a/apps/zoom.png")
// Same directory, same kind: the first one seen is kept.
assert.strictEqual(S.parseIconIndex("0\t/a/apps/dup.png\n0\t/a/apps/dup.svg\n0\t/b/apps/dup.png").dup, "/a/apps/dup.svg")
// Names keep their dots; empty input is an empty index.
assert.strictEqual(S.parseIconIndex("0\t/a/apps/org.telegram.desktop.svg")["org.telegram.desktop"], "/a/apps/org.telegram.desktop.svg")
assert.deepStrictEqual(Object.keys(S.parseIconIndex("")), [])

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

// lastRow: how many cards the final row holds, so the input mask can follow
// that row's narrower span instead of the whole block.
function lr(count, w, h) { return S.grid(count, w, h, 12, SIZES).lastRow }
assert.strictEqual(lr(15, 1872, 756), 7)   // 8 + 7
assert.strictEqual(lr(10, 1872, 756), 5)   // 5 + 5
assert.strictEqual(lr(9, 1806, 756), 9)    // one full row
assert.strictEqual(lr(3, 100, 2000), 1)    // one column
assert.strictEqual(lr(1, 1872, 756), 1)
assert.strictEqual(lr(0, 1872, 756), 0)
assert.strictEqual(lr(NaN, 1872, 756), 0)

console.log("switcher-test: ok")
