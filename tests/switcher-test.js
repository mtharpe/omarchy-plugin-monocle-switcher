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

// --- Chrome profiles: app-id and title parsing, card text ------------------

var profiles = { Default: "Personal", "Profile 1": "Work", "Profile 2": "disciplechristianmc.com" }

assert.strictEqual(S.chromeProfileDir("chrome-messages.google.com__web_conversations-Profile_1"), "Profile 1")
assert.strictEqual(S.chromeProfileDir("chrome-app.zoom.us__wc_home-Default"), "Default")
assert.strictEqual(S.chromeProfileDir("chrome-replit.com__-Default"), "Default")
assert.strictEqual(S.chromeProfileDir("google-chrome"), "")
assert.strictEqual(S.chromeProfileDir("chrome-x__y-"), "")
assert.strictEqual(S.chromeProfileDir("firefox"), "")
assert.strictEqual(S.chromeProfileDir(null), "")

assert.strictEqual(S.isChromeBrowserApp("google-chrome"), true)
assert.strictEqual(S.isChromeBrowserApp("Google-Chrome"), true)
assert.strictEqual(S.isChromeBrowserApp("chromium"), true)
assert.strictEqual(S.isChromeBrowserApp("brave-browser"), true)
assert.strictEqual(S.isChromeBrowserApp("chrome-messages.google.com__web_conversations-Profile_1"), false)
assert.strictEqual(S.isChromeBrowserApp("firefox"), false)

assert.strictEqual(S.chromeProfileFromTitle("Inbox - Work - Google Chrome", profiles), "Work")
assert.strictEqual(S.chromeProfileFromTitle("Inbox - Personal - Chromium", profiles), "Personal")
assert.strictEqual(S.chromeProfileFromTitle("Home — Ramp - Google Chrome", profiles), "")
assert.strictEqual(S.chromeProfileFromTitle("Google Chrome", profiles), "")
assert.strictEqual(S.chromeProfileFromTitle("Inbox - Work", profiles), "")
assert.strictEqual(S.chromeProfileFromTitle("Inbox - Unknown - Google Chrome", profiles), "")

// Fewer than two profiles: no label, titles untouched, Chrome or not.
assert.strictEqual(S.profileLabel("chrome-app.zoom.us__wc_home-Default", "Home", profiles, 1), "")
assert.strictEqual(S.profileLabel("google-chrome", "Inbox - Work - Google Chrome", profiles, 0), "")
assert.strictEqual(S.cardTitle("chrome-app.zoom.us__wc_home-Default", "Home", profiles, 1), "Home")
assert.strictEqual(S.cardTitle("google-chrome", "Inbox - Work - Google Chrome", profiles, 0), "Inbox - Work - Google Chrome")
// Two or more: a web app card labels its profile and keeps its title.
assert.strictEqual(S.profileLabel("chrome-app.zoom.us__wc_home-Default", "Home", profiles, 3), "Personal")
assert.strictEqual(S.profileLabel("chrome-messages.google.com__web_conversations-Profile_1", "Google Messages for web: Conversations", profiles, 3), "Work")
assert.strictEqual(S.cardTitle("chrome-app.zoom.us__wc_home-Default", "Home", profiles, 3), "Home")
assert.strictEqual(S.cardTitle("chrome-messages.google.com__web_conversations-Profile_1", "Google Messages for web: Conversations", profiles, 3), "Google Messages for web: Conversations")
// A browser window labels the profile only when the title names it, and the
// title then keeps just the page.
assert.strictEqual(S.profileLabel("google-chrome", "Inbox - Work - Google Chrome", profiles, 3), "Work")
assert.strictEqual(S.cardTitle("google-chrome", "Inbox - Work - Google Chrome", profiles, 3), "Inbox")
assert.strictEqual(S.profileLabel("google-chrome", "Home — Ramp - Google Chrome", profiles, 3), "")
assert.strictEqual(S.cardTitle("google-chrome", "Home — Ramp - Google Chrome", profiles, 3), "Home — Ramp - Google Chrome")
// A web app under a directory the profile list does not know has no label.
assert.strictEqual(S.profileLabel("chrome-x__y-Profile_9", "Page", profiles, 3), "")
assert.strictEqual(S.cardTitle("chrome-x__y-Profile_9", "Page", profiles, 3), "Page")
// Non-Chrome windows are never touched.
assert.strictEqual(S.profileLabel("io.github.mtharpe.Hylki", "Mail", profiles, 3), "")
assert.strictEqual(S.cardTitle("io.github.mtharpe.Hylki", "Mail", profiles, 3), "Mail")
assert.strictEqual(S.cardTitle("firefox", "Inbox - Work - Firefox", profiles, 3), "Inbox - Work - Firefox")

console.log("switcher-test: ok")
