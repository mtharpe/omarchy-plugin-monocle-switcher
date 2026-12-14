# Monocle window switcher — design

2026-12-14 · Mike Tharpe · approach A (approved in conversation; full design)

## Intent and why

Alt+Tab should behave like GNOME's app switcher — a small centered strip of
app icons and window titles — but **only on workspaces whose layout is
monocle** (windows stacked full-screen on top of each other). Everywhere else
Alt+Tab must behave exactly like Omarchy's stock binding. Today no such
switcher exists on this machine: stock `cycle_next` cycles without showing
anything, and the interim hyprtab overlay (restored 2026-12-14) is a
placeholder to be replaced by this plugin.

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
dispatcher, options)` takes no description argument.) If the config reloads
mid-hold the flag is lost and the 10 s safety commit closes the session.

**Gate.** On every `step`, the **focused window's workspace** decides (not
`activeworkspace`), so an open special workspace — the quake console over a
monocle workspace — is evaluated as itself: a `special:` workspace is never
monocle, so that press is pure stock onto the console. With two monitors only
the focused monitor's workspace and windows are in play; the other monitor
never shows a strip. Workspace layout comes from the `tiledLayout` of that
workspace id in `hyprctl -j workspaces`:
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
overlay layer, transparent background, **input mask limited to the strip**
(clicks outside pass through to apps), no keyboard focus taken. Horizontally
centered, near the vertical center. A row of cards, each: app icon (48px) +
window title (elided), selected card highlighted with `Commons.Color.accent`;
style via `Style.space()` / `Style.font.*` / `Commons.Color` so every theme
and a transparent bar work.

**Order and selection.** MRU order, tracked live from
`Quickshell.Hyprland.activeToplevelChanged` and that toplevel's `address`
(`Quickshell.Wayland.ToplevelManager`'s activeToplevel exposes no `address`
in Quickshell 0.3.2). New session: selected = the focused window if it is in
the list, else the first (or last, for a reverse step); `step` moves with
wrap.

**Commit.** On Alt release (or a click on a card): dispatch
`hl.dsp.focus({ window = "address:0x…" })` then
`hl.dsp.window.alter_zorder({ mode = "top", … })`, then hide. `commit()` is a
no-op when no session is open, so a stray release can't move focus.

**Nothing to cancel in v1.** Release always commits. An Escape-cancel binding
is a documented optional extra, not shipped by default.

**Safety.** If a session is open and no step/commit arrives for 10 s, commit
the selection and hide.

**What counts as a window.** Toplevels whose `workspace.id` equals the gated
workspace id. Dialogs are excluded where detectable (`wayland.parent`);
XWayland toplevels have no `.wayland` handle, so they are included with a
letter glyph and their `title`, guarded against null. Floating windows are
included. Special/minimized workspaces are never gated in (see Gate).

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
- **Layout gate:** `Process` running `hyprctl -j activeworkspace`, parsed for
  `tiledLayout`; cache refreshed on workspace/toplevel change and after each
  action so the common keypress is warm. First cold press may hold the
  direction until the read returns (builder detail).
- **Icons:** `Quickshell.Io.DesktopEntries.heuristicLookup(appId)` → entry
  `.icon`, then `Quickshell.iconPath(name, true)` to a loadable URL (a bare
  `image://icon/<name>` is not loadable here and draws nothing); a Chrome web
  app's window class (`chrome-<host>__…`) is matched to a desktop entry by its
  `startupClass` prefix, as the dock does. The app id itself is tried when no
  entry claims the window, and the letter glyph shows until the icon has
  decoded and stays when none resolves. No host `AppLibrary` dependency.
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
-- in ~/.config/hypr/bindings.lua; o.bind_hold is Omarchy's press+release helper
o.bind_hold("ALT + TAB", "Window switcher",
  "omarchy-shell -q shell call io.github.mtharpe.monocle-switcher step 1",
  "Window switcher commit",
  "omarchy-shell -q shell call io.github.mtharpe.monocle-switcher commit")
o.bind_hold("ALT + SHIFT + TAB", "Window switcher (reverse)",
  "omarchy-shell -q shell call io.github.mtharpe.monocle-switcher step -1",
  "Window switcher commit",
  "omarchy-shell -q shell call io.github.mtharpe.monocle-switcher commit")
```

No `repeating` by default → one window per tap, identical tap behavior to
stock on non-monocle workspaces. README shows the `{ repeating = true }`
variant for hold-to-cycle (accepting that it also changes non-monocle taps).

## Decisions made (builder calls, stated for review)

- No auto-repeat by default (stock equivalence on non-monocle wins).
- Strip centered on the focused monitor at open; if the user later focuses
  another monitor mid-session, commit still targets the stored address.
- Hover highlights a card for the pointer only; clicking commits that card.
  Keyboard selection is unchanged by hover.
- 10 s safety commit; no Escape binding shipped (documented optional).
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
- Only process spawned: `hyprctl -j activeworkspace` (read-only) — plus the
  user's keybinding calls `omarchy-shell`.
- Manifest passes `omarchy plugin validate`; no symlinks in the folder.

## Validation and testing

Per the brief, before "done":
- `omarchy plugin validate "$PLUGIN_DIR"`
- `qmllint -I "$OMARCHY_PATH/shell" "$PLUGIN_DIR"/*.qml`
- `omarchy-shell shell rescanPlugins && omarchy plugin list --json`
- `node --test tests/`

Manual checklist:
1. Monocle workspace, 3 windows: hold Alt, tap Tab → strip on focused
   monitor, next card selected; release → that window focused and raised.
2. Shift+Tab cycles backward; selection wraps both ways.
3. Click a card → that window focused, strip hides.
4. Dwindle/dwindle-like workspace: Alt+Tab = stock next-and-raise; no strip.
5. Monocle with one window: nothing happens.
6. Release Alt before Tab → commit still happens (`bind_hold` release is
   `ignore_mods`).
7. Two monitors: strip appears on the focused one.
8. Theme switch and transparent bar: strip remains legible.

## Open items left to the builder

- Exact card size/padding and title elide width; icon fallback glyph.
- Whether the safety timer should also cancel when the session's workspace
  loses focus (e.g., another monitor takes focus).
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
- An interim two-function override in `~/.config/hypr/bindings.lua` (passing
  `tiled = true` only on monocle) bridges the gap and is removed when the
  plugin's `o.bind_hold` bindings replace stock Alt+Tab.
