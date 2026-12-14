// Switcher.js — gate, order, step, clamp, remember. Run by node:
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

console.log("switcher-test: ok")
