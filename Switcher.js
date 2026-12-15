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

// ---- Chromium profiles ---------------------------------------------------
//
// Chrome-based browsers name a web app's profile directory in the window
// class: "chrome-messages.google.com__web_conversations-Profile_1" was made
// under the profile in "Profile 1". A browser window's class is only ever
// "google-chrome" (or the sibling browsers), so its profile can only come
// from the window title, which Chrome formats as "Page - Profile - Browser"
// in the sessions where it names the profile at all.

function isChromeBrowserApp(appId) {
  var value = String(appId === undefined || appId === null ? "" : appId).toLowerCase()
  var known = [
    "google-chrome", "google-chrome-stable", "google-chrome-beta", "google-chrome-unstable",
    "chromium", "chromium-browser", "brave-browser", "brave",
    "microsoft-edge", "microsoft-edge-stable", "vivaldi", "vivaldi-stable"
  ]
  for (var i = 0; i < known.length; i++) if (value === known[i]) return true
  return false
}

// The profile directory named at the end of a Chrome web app class, with the
// class's underscores turned back into spaces: "Profile_1" -> "Profile 1".
// Anything that is not a web app class, or does not end in a directory name,
// gives "".
function chromeProfileDir(appId) {
  var id = String(appId === undefined || appId === null ? "" : appId)
  if (id.indexOf("chrome-") !== 0 && id.indexOf("chromium-") !== 0) return ""
  var dash = id.lastIndexOf("-")
  if (dash <= 0 || dash === id.length - 1) return ""
  var dir = id.slice(dash + 1)
  if (!/^[A-Za-z0-9_]+$/.test(dir)) return ""
  return dir.replace(/_/g, " ")
}

// The display name of a configured profile when a browser window's title
// spells it out ("Inbox - Work - Google Chrome" -> "Work"), else "".
function chromeProfileFromTitle(title, profiles) {
  var value = String(title === undefined || title === null ? "" : title)
  var suffix = /\s+-\s+(?:Google Chrome|Chromium|Brave|Microsoft Edge|Vivaldi|Opera)$/i
  if (!suffix.test(value)) return ""
  var rest = value.replace(suffix, "")
  var dash = rest.lastIndexOf(" - ")
  if (dash <= 0) return ""
  var candidate = rest.slice(dash + 3)
  if (!candidate) return ""
  for (var key in profiles) {
    if (Object.prototype.hasOwnProperty.call(profiles, key) && String(profiles[key]) === candidate)
      return candidate
  }
  return ""
}

// The display name of the profile a Chromium-family window belongs to, or ""
// when there is none to show: a single profile configured, a window from
// another browser, or a browser window whose title does not name the profile.
// Two or more profiles configured is what turns the label on at all.
function profileLabel(appId, title, profiles, profileCount) {
  if (Number(profileCount) < 2) return ""
  var dir = chromeProfileDir(appId)
  if (dir && profiles && Object.prototype.hasOwnProperty.call(profiles, dir)) {
    var name = String(profiles[dir] || "")
    if (name) return name
  }
  if (isChromeBrowserApp(appId))
    return chromeProfileFromTitle(title, profiles || {})
  return ""
}

// The page or app part of a window's title. A browser window whose title
// spells out the profile ("Inbox - Work - Google Chrome") keeps only the page
// ("Inbox"), since the profile has its own line on the card; every other
// window keeps its title as is.
function cardTitle(appId, title, profiles, profileCount) {
  var value = String(title === undefined || title === null ? "" : title)
  if (Number(profileCount) < 2) return value
  if (!isChromeBrowserApp(appId)) return value
  if (!chromeProfileFromTitle(value, profiles || {})) return value
  var suffix = /\s+-\s+(?:Google Chrome|Chromium|Brave|Microsoft Edge|Vivaldi|Opera)$/i
  var rest = value.replace(suffix, "")
  var dash = rest.lastIndexOf(" - ")
  return dash > 0 ? rest.slice(0, dash) : value
}
