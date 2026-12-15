# Monocle window switcher — design

2026-12-14 · Mike Tharpe · approach A (approved in conversation; full design)

## Intent and why

Alt+Tab should behave like GNOME's app switcher — a small centered strip of
app icons and window titles — but **only on workspaces whose layout is
monocle** (windows stacked full-screen on top of each other). Everywhere else
Alt+Tab must behave exactly like Omarchy's stock binding. When this was
designed no such switcher existed on this machine: stock `cycle_next` cycles
without showing anything, and an interim hyprtab overlay was a placeholder
this plugin replaces.

## Behavior

**Trigger.** `ALT + TAB` (next) and `ALT + SHIFT + TAB` (previous) are bound
in `~/.config/hypr/bindings.lua` with **`o.rebind`**, which removes both stock
Alt+Tab binds, to a small Lua helper that owns the press/release split:
pressing Tab sets a held flag and calls `step ±1`; releasing **Alt_L/Alt_R**
calls `commit` when the flag is set. `o.bind_hold` is deliberately not used —
its release half fires on **Tab**, which would commit on every tap and make
cycling impossible. Releasing Tab does nothing, so the strip persists while
Alt is held; plain Alt taps (flag unset) send nothing. The Alt release binds
are `ALT + Alt_L` and `ALT + Alt_R` with `release = true, transparent = true,
ignore_mods = true, non_consuming = true` — a modifier's mask changes between
press and release, so the keysym is matched with `ignore_mods`, the same form
Omarchy's dictation binds use — and they never take Alt from apps. (Bind them
through `o.bind`, which is what carries a description; `hl.bind(keys,
dispatcher, options)` takes no description argument.) While the keys stay
down, a repeating 250 ms timer asks `hl.is_key_down("Tab"/"Alt_L"/"Alt_R")`
and keeps waiting; nothing is chosen until all three are up. If the config
reloads mid-hold the flag is lost; the plugin's 10 s safety timer closes the
session.

**Gate.** On every `step`, the **focused window's workspace** decides (not
`activeworkspace`), so an open special workspace — the quake console over a
monocle workspace — is evaluated as itself: a `special:` workspace is never
monocle, so that press is pure stock onto the console. With two monitors only
the focused monitor's workspace and windows are in play; the other monitor
never shows a strip. One `Process` spawn answers both questions —
`bash -c 'hyprctl -j activewindow; echo @@SEP@@; hyprctl -j workspaces'` — and
the window's own `workspace.id`/`workspace.name` give the gated id and whether
it is special, while that id's `tiledLayout` in the workspace array gives the
layout. The read comes from `hyprctl`, not the shell's own
`Quickshell.Hyprland.activeToplevel`: that object starts **null after a shell
reload** and only fills in on the next focus change, which would silently send
the first Alt+Tab to the stock path. Three outcomes:
- effective `tiledLayout == "monocle"` and ≥ 2 switchable windows → switcher
  session (strip appears / advances).
- anything else → dispatch the exact stock pair for that direction, in stock
  registration order, and never show a strip:
  - next: `hl.dsp.window.cycle_next()` then `hl.dsp.window.bring_to_top()`
  - prev: `hl.dsp.window.alter_zorder({ mode = "bottom" })` **then**
    `hl.dsp.window.cycle_next({ next = false })`
  (mirrors `default/hypr/bindings/tiling.lua` lines 59–62; the reverse order
  ping-pongs)
- monocle with a single window → nothing (stock also no-ops).

A `commit` that arrives while the gate read is in flight is remembered: when
the read resolves, a switcher session commits its already-stepped selection at
once (no lingering strip), and a stock result dispatches the stock pair as
usual. So a fast tap is one advance, never a flash left on screen.

**The strip.** One layer-shell surface on the **focused monitor only**,
overlay layer, transparent background, **input mask limited to the cards**
(the full rows are one rectangle and the last row its own narrower rectangle,
so clicks beside a short last row reach the apps below), no keyboard focus
taken. Centered on
both axes. A grid of cards, each: app icon above a window title wrapped to at
most four lines (150px of text, centred, elided past that), selected card
highlighted with `Commons.Color.accent`; style via `Style.space()` /
`Style.font.*` / `Commons.Color` so every theme and a transparent bar work.

**Grid, never a scroll.** Cards are taller than they are wide (icon above the
title) and they wrap: rows are filled to the width, then columns are balanced
down (10 cards are 5 + 5, 15 are 8 + 7) so a short last row stays centred,
and the block is capped at 70% of the monitor height. A card-size step
(four title lines, then three, two, one; the icon shrinks 48 → 32 at two
lines) is chosen by `Switcher.grid` — the first whose rows fit the cap. Past
the last step the grid clips rather than scrolling. There is no scrolling or
scroll-following code anywhere.

**Order and selection.** MRU order, tracked live from
`Quickshell.Hyprland.activeToplevelChanged` and that toplevel's `address`
(`Quickshell.Wayland.ToplevelManager`'s activeToplevel exposes no `address`
in Quickshell 0.3.2). New session: selected = the focused window if it is in
the list, else the first (or last, for a reverse step); `step` moves with
wrap.

**Commit.** Nothing is chosen while the keys are held. Each `step` enables a
repeating 250 ms timer in the binding; on every tick it asks Hyprland
(`hl.is_key_down`) whether Tab or either Alt is still down, and while one is
it just waits. When all are up it calls the plugin's `commitIdle` — commit an
open session, or, if the gate read for that press is still in flight, commit
the moment the session opens — and disables itself. The Alt release bind,
when it fires, commits at once without waiting for a tick. Either path
dispatches `hl.dsp.focus({ window = "address:0x…" })` then
`hl.dsp.window.alter_zorder({ mode = "top", … })`, and hides. `commit()` is a
no-op when no session is open, so a stray release can't move focus; a release
that arrives within 1.5 s of a session that already committed is ignored
rather than remembered as an orphan for the next press.

**Nothing to cancel in v1.** Letting go commits. An Escape-cancel binding is a
documented optional extra, not shipped by default.

**Safety.** The plugin keeps a 10 s timer over an open session: if the
bindings' commit never arrives (a config reload mid-hold, say), the selection
is committed then — after checking that the focused workspace is still the
session's, so it never steals focus back to a workspace the user left.

**What counts as a window.** Toplevels whose `workspace.id` equals the gated
workspace id. Dialogs are excluded where detectable (`wayland.parent`);
XWayland toplevels have no `.wayland` handle, so they are included with a
letter glyph and their `title`, guarded against null. Floating windows are
included. Special/minimized workspaces are never gated in (see Gate).

**Card titles.** A card shows the page or app title, wrapped to at most four
lines, elided past that — fewer lines on a crowded screen, where the grid
steps down to three, two or one. Nothing else is shown. Chrome profiles are
deliberately not labelled: Chrome 159 on Linux runs every profile in one
process, puts no profile in browser window titles (no flag or feature string
exists for it), no longer supports the extension API that could add a title
preface (`windows.update` rejects `titlePreface`), and gives every maximized
window the same geometry, so no per-window signal names the profile. A
best-effort label from Chrome's session files was rejected as unreliable —
those files list every open tab per profile, so titles are ambiguous.

## Architecture

- **One plugin folder**, `~/.config/omarchy/plugins/io.github.mtharpe.monocle-switcher/`,
  manifest `kinds: ["panel"]`, `keepLoaded: true`, `entryPoints.panel:
  "SwitcherPanel.qml"`. Loaded in-process by the 4.6.1 shell; never a second
  Quickshell process.
- **Panel contract** (per `Ui/Panel.qml` and the panel loader): implement
  `open(payloadJson)` / `close()`, declare `property var shell` (injected
  capability facade). Add methods `step(dir)`, `commit()`, `cancel()`.
- **IPC:** the Hyprland bindings reach the panel through the shell's
  documented host path — `omarchy-shell -q shell call <plugin-id> step 1` —
  i.e. `shell.callIfLoaded(id, method, arg)` inside the shell. The host's
  `call` takes three arguments and rejects two, so `commit`/`cancel` pass a
  dummy `0` (the methods ignore it). No custom IPC target is registered;
  nothing else in the shell is touched.
- **Window state / dispatch:** `Quickshell.Hyprland` (`toplevels`,
  `focusedMonitor`, `dispatch`) — the same in-process API `omarchy.dock`
  uses.
- **Layout gate:** one `Process` running
  `bash -c 'hyprctl -j activewindow; echo @@SEP@@; hyprctl -j workspaces'`,
  parsed for the focused window's workspace (id, `special:`) and that
  workspace's `tiledLayout`; spawned on the first press of a session and
  answered once per queued press. Presses made while the read is in flight
  replay against it.
- **Icons:** candidates are the matching desktop entry's `icon` (a Chrome web
  app's window class `chrome-<host>__…` is matched to a desktop entry by its
  `startupClass` prefix, as the dock does), then the app id itself. Each name
  is resolved against a small **app-context icon index** built once at load
  (`find` over the XDG icon dirs, `apps/` and `devices/` only, SVG before PNG,
  `/usr/share/pixmaps` last) and fed to `Util.fileUrl`; a hit wins over
  `Quickshell.iconPath(name, true)`, whose unconstrained themed lookup can
  resolve an app name to an action icon ("zoom" is a magnifying glass in
  breeze while the Zoom logo sits in hicolor's `apps/` directory). User-icon
  URLs carry `?theme=<icons.revision>` so a theme switch's in-place redraw
  reloads, as `AppLibrary` does; absolute icon paths from a desktop entry are
  used directly. The letter glyph shows until the icon has decoded and stays
  when none resolves. No host `AppLibrary` dependency.
- **Pure logic** in `Switcher.js` (`.pragma library`): MRU list building,
  step arithmetic with wrap, clamp when windows vanish, gate decision. Unit-
  tested in node, following the pattern of
  `tharpem.notifications/tests/duration-test.js`.

### Files

```
manifest.json          schema v1, id io.github.mtharpe.monocle-switcher, kinds ["panel"], keepLoaded
SwitcherPanel.qml      panel root: shell contract, gate, session, strip UI, click handling
Switcher.js            pure ordering/step/gate logic
README.md              install, keybindings, usage, dependencies, removal
LICENSE                MIT
docs/design.md         this document
tests/switcher.test.js node --test unit tests for Switcher.js
```

### Keybindings (user-owned, documented in README)

```lua
-- in ~/.config/hypr/bindings.lua; o.rebind removes both stock Alt+Tab binds
local switcher_held = false
local function switcher_step(dir)
  switcher_held = true
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher step " .. dir)
end
local function switcher_commit()
  if not switcher_held then return end
  switcher_held = false
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher commit 0")
end

o.rebind("ALT + TAB", "Window switcher", function() switcher_step(1) end)
o.rebind("ALT + SHIFT + TAB", "Window switcher (reverse)", function() switcher_step(-1) end)

local alt_release = { release = true, transparent = true, ignore_mods = true, non_consuming = true }
o.bind("ALT + Alt_L", "Window switcher commit", switcher_commit, alt_release)
o.bind("ALT + Alt_R", "Window switcher commit", switcher_commit, alt_release)
```

`o.bind_hold` is not used: its release half fires on Tab, which would commit
on every tap and make cycling impossible. The release binds above fire on Alt
instead; the repeating key-state timer is what selects a paused selection when
a release never arrives.

No `repeating` by default → one window per tap, identical tap behavior to
stock on non-monocle workspaces.

## Decisions made (builder calls, stated for review)

- No auto-repeat by default (stock equivalence on non-monocle wins).
- Strip centered on the focused monitor at open; if the user later focuses
  another monitor mid-session, commit still targets the stored address.
- Hover highlights a card for the pointer only; clicking commits that card.
  Keyboard selection is unchanged by hover.
- Commit when the keys are up: a repeating key-state poll commits once Tab and
  both Alts are released; the Alt release commits at once; the plugin keeps a
  10 s safety timer. No Escape binding shipped (documented optional).
- Dialogs excluded from the list; floating windows included; minimized
  special workspaces excluded.
- Strip draws with `Surface`-style tokens from `Commons` (no direct host bar
  internals); `root.barForeground` etc. only where the widget API requires it.

## Constraints and non-goals

- Runs entirely inside omarchy-shell; no new process, no DBus target, no
  root, no files outside the plugin and shell.json's `plugins[]`.
- Does not arrange, move, resize, group or tile windows — it switches focus
  only. Monocle is expected to be produced by Omarchy's own layout commands.
- No bar widget in v1 (a small "stack" indicator is a possible follow-up, not
  this design).
- Not a general alt-tab: it does nothing visible on non-monocle workspaces.
- Does not modify stock Omarchy files; bindings live in the user's
  `bindings.lua`, replacing the interim hyprtab lines when installed.

## Security baseline

- No network access, no curl/wget, no package installs from the plugin.
- No sudo/polkit use; no NOPASSWD anything; no PID files anywhere.
- Only processes spawned: the `hyprctl` reads and one read-only `bash`/`find`
  icon-index scan at load — plus the user's keybinding calls
  `omarchy-shell`, and the binding's `hl.is_key_down` checks (in-compositor,
  no process). No network, no files written.
- Manifest passes `omarchy plugin validate`; no symlinks in the folder.

## Validation and testing

Per the brief, before "done":
- `omarchy plugin validate "$PLUGIN_DIR"`
- `qmllint -I "$OMARCHY_PATH/shell" "$PLUGIN_DIR"/*.qml`
- `omarchy-shell shell rescanPlugins && omarchy plugin list --json`
- `node --test tests/`

Manual checklist:
1. Monocle workspace, 3 windows: hold Alt, tap Tab → strip on focused
   monitor, next card selected; stop on a card (or release) → that window
   focused and raised.
2. Shift+Tab cycles backward; selection wraps both ways.
3. Click a card → that window focused, strip hides.
4. Dwindle/dwindle-like workspace: Alt+Tab = stock next-and-raise; no strip.
5. Monocle with one window: nothing happens.
6. Hold Alt+Tab still: nothing commits while Tab or Alt is down (the binding's
   key-state timer keeps waiting); let go and the highlighted window gets
   focus.
7. Two monitors: strip appears on the focused one.
8. Theme switch and transparent bar: strip remains legible.

## Open items left to the builder

- Exact card padding; icon fallback glyph.
- Test harness details for `Switcher.js` (node import of a `.pragma library`
  file, mirroring `duration-test.js`).

## Field notes (2026-12-14, measured)

- Hyprland 0.57.2: plain `hl.dsp.window.cycle_next()` is a **no-op on monocle
  workspaces** (focus never moves); with `{ tiled = true }` it cycles and wraps
  correctly, forward and reverse. It works plainly on dwindle. This is why
  Omarchy's stock Alt+Tab does nothing on monocle until an interim override
  passes the flag.
- The plugin never relies on `cycle_next` for monocle: commit dispatches
  `hl.dsp.focus({ window = "address:…" })` + `alter_zorder({ mode = "top" })`,
  which was verified to work on monocle.
- The non-monocle stock fallback in the gate keeps the plain dispatches; they
  are correct there.
- `Quickshell.Hyprland.activeToplevel` is **null until the first focus change
  after a shell reload** (measured: null on a fresh shell, set after the first
  `hl.dsp.focus`). Anything that must work on the very first Alt+Tab reads
  `hyprctl -j activewindow` instead.
- Editing this checkout does not reach a shell that runs it through a
  symlinked plugin folder: the shell's file watcher does not see writes
  through the link, and `omarchy-shell shell reloadPlugins` was observed to
  leave the old panel instance answering. `omarchy restart shell` loads the
  fresh code reliably.
- `Quickshell.iconPath("zoom", true)` answers `image://icon/zoom`, the theme's
  magnifying-glass **action** icon, although the Zoom logo exists in
  hicolor's `apps/` directory; Omarchy's `AppLibrary.iconSource` carries a
  comment about this exact collision. An app-context index has to win over
  the unconstrained themed lookup for such names.
- Two press binds on the same chord do **not** both run: a second repeating
  "hold" bind on the Tab chord never fired, so the first heartbeat design was
  dead on arrival. Hyprland's Lua API offers `hl.is_key_down(keysym)` and
  `hl.timer`, and polling the key state from a repeating timer is the
  reliable way to know whether the switcher keys are still held.
- An interim override in `~/.config/hypr/bindings.lua` (passing `tiled = true`
  only on monocle) bridged the gap until the plugin's bindings replaced stock
  Alt+Tab.
