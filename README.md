# Monocle switcher

A GNOME-style **Alt+Tab strip for Omarchy's monocle (stacked) workspaces**: a
row of app icons and window titles on the focused monitor, cycled with Tab,
committed when you let the keys go. On every other workspace `Alt+Tab` stays
exactly Omarchy's stock next-and-raise — the strip only exists where stacked
windows need it.

![The switcher open over a monocle workspace](docs/screenshots/strip-hero.png)

![Close-up of the strip: folder, terminal, image and terminal cards, the image card selected](docs/screenshots/strip-closeup.png)

## What it does

- **Strip on monocle, stock everywhere else.** Pressing Alt+Tab looks at the
  workspace holding the focused window. A `monocle` workspace with two or more
  windows gets the strip; every other layout dispatches Omarchy's own stock
  pair (`cycle_next` + `bring_to_top`, or the reverse order backwards).
- **GNOME semantics.** Nothing is chosen while the keys are held. Tap Tab to
  move the highlight; when you let go of Alt (or of everything), the
  highlighted window is focused and raised.
- **Icons and readable titles.** App icons come from the desktop entry, with
  web apps (Chrome PWAs) matched to their launcher by window class. Titles
  wrap to three lines, so long window names are mostly readable.
- **Chrome profile line — browser windows only.** When two or more Chrome
  profiles are configured and a Chrome **browser** window's title names its
  profile (`Page - Work - Google Chrome`), that card leads with the profile
  name above a hairline rule and shows just the page below. Web apps, PWAs and
  every other window never get a profile line. (Chrome 159 on Linux does not
  put the profile in browser window titles, so in practice the line stays
  hidden unless a Chrome version starts doing so.)
- **Most recent first.** The window you came from leads the strip, and the
  first Tab lands on the next one, so a quick tap-tap is a real toggle.
- **Focused monitor only.** On a multi-monitor setup the strip appears on the
  monitor whose window you are switching, never on the other one.
- **Clicks work.** The strip takes no keyboard focus, and its input mask is
  limited to the cards: click a card to switch to it, click anywhere else and
  the click goes through to the app.
- **Looks like the rest of the shell.** Cards use Omarchy's theme tokens, so
  they follow every theme and stay legible over a transparent bar.

| Focused window's workspace | `Alt+Tab` does |
| --- | --- |
| `monocle` with 2+ windows | the strip |
| `monocle` with 1 window | nothing (stock no-ops too) |
| any other layout | stock next-and-raise |
| a special workspace (e.g. the quake console) | stock, onto that workspace |

## Install

Either copy this folder into your plugins directory:

```sh
cp -r io.github.mtharpe.monocle-switcher ~/.config/omarchy/plugins/
```

or add it through Omarchy:

```sh
omarchy plugin add https://github.com/mtharpe/omarchy-plugin-monocle-switcher
```

Then enable it:

```sh
omarchy plugin enable io.github.mtharpe.monocle-switcher
```

## Keybindings

Add to `~/.config/hypr/bindings.lua`:

```lua
-- o.rebind removes Omarchy's two stock Alt+Tab binds; on non-monocle
-- workspaces the plugin dispatches the stock pair itself. The selection is
-- committed only once the keys are up: a repeating timer started by each step
-- asks Hyprland whether Tab or either Alt is still down, and commits when it
-- is not.
local switcher_held = false
local switcher_idle = nil

function switcher_keys_down()
  return hl.is_key_down("Tab") or hl.is_key_down("Alt_L") or hl.is_key_down("Alt_R")
end

function switcher_idle_tick()
  if not switcher_held then
    if switcher_idle then switcher_idle:set_enabled(false) end
    return
  end
  if switcher_keys_down() then return end
  switcher_held = false
  if switcher_idle then switcher_idle:set_enabled(false) end
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher commitIdle 0")
end

function switcher_step(dir)
  switcher_held = true
  if switcher_idle then
    switcher_idle:set_enabled(true)
  else
    switcher_idle = hl.timer(switcher_idle_tick, { timeout = 250, type = "repeat" })
  end
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher step " .. dir)
end

function switcher_commit()
  if not switcher_held then return end
  switcher_held = false
  if switcher_idle then switcher_idle:set_enabled(false) end
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher commit 0")
end

o.rebind("ALT + TAB", "Window switcher", function() switcher_step(1) end)
o.rebind("ALT + SHIFT + TAB", "Window switcher (reverse)", function() switcher_step(-1) end)

-- A modifier's mask changes between press and release, so match the keysym
-- with ignore_mods (the form Omarchy's dictation binds use), transparent and
-- non-consuming so Alt still reaches apps; a plain Alt tap sends nothing.
local alt_release = { release = true, transparent = true, ignore_mods = true, non_consuming = true }
o.bind("ALT + Alt_L", "Window switcher commit", switcher_commit, alt_release)
o.bind("ALT + Alt_R", "Window switcher commit", switcher_commit, alt_release)
```

Why it is shaped like this:

- `o.rebind`, not `o.bind`: Omarchy ships two stock Alt+Tab binds, and leaving
  them in place would cycle twice per press.
- The release half is on the **Alt** keys, not Tab, so tapping Tab cycles and
  the strip survives — `o.bind_hold` cannot express that (its release fires on
  Tab).
- The repeating timer is what makes holding the keys harmless: while Tab or
  Alt is down it keeps waiting, so nothing is chosen until they are let go.
  The Alt release, when it fires, commits without waiting for the next tick.

Each tap advances one window. For hold-to-cycle, add `{ repeating = true }` to
the two `o.rebind` calls; note this also makes the stock fallback auto-cycle
while held on non-monocle workspaces.

## Usage

1. Hold Alt, tap Tab (or Shift+Tab) to move the highlight.
2. Pause as long as you like — the strip waits while a key is down.
3. Let go: the highlighted window comes forward and the strip hides.
4. Or click a card to switch to it immediately. Clicks outside the strip go
   to the window underneath.

An Escape-to-cancel key is not shipped; the strip always commits what is
selected on release.

## Requirements

- Omarchy 4.6.1 or newer with its shell running (`omarchy-shell`). Developed
  against 4.6.1 / Quickshell 0.3.2.
- Hyprland 0.57 or newer (Lua config; the bindings use `hl.is_key_down` and
  `hl.timer`).
- `node` only for the unit tests in `tests/`; not needed at runtime.

## Notes and caveats

- **Hyprland 0.57.2 quirk:** plain `cycle_next` is a no-op on monocle
  workspaces. That is why stock Alt+Tab does nothing there, and why the
  switcher never relies on it: committing dispatches focus by window address
  and then `alter_zorder({ mode = "top" })`, which works on monocle.
- **Icons:** names are resolved against a small index of app/device icons on
  disk before the theme's generic lookup, so an app whose desktop entry names
  a generic icon (Zoom's web app uses `Icon=zoom`, which breeze renders as a
  magnifying glass) still shows the real logo.
- **Restart after editing:** when this checkout is symlinked into
  `~/.config/omarchy/plugins/`, the shell's file watcher does not see writes
  through the link — run `omarchy restart shell` to load changes.
- **Titles** wrap to four lines, and a Chrome card puts the profile on its own
  line above a rule so page names stay readable underneath.
- **Where the profile comes from:** display names are read from each
  Chromium-family browser's `Local State` with `jq`, and a browser window's
  title is the only place Chrome exposes which profile it belongs to. Web app
  window classes name a profile directory, but because the line is for browser
  windows only it is never used for a label.
- **What it is not:** a window arranger, a shallow-focus switcher, or an
  overlay for every workspace. It switches focus only, and only on monocle.

## Development

`omarchy plugin validate` takes the plugin folder itself; when the folder is a
symlink it refuses, so run the checks against this repository path:

```sh
omarchy plugin validate .
qmllint -I "$OMARCHY_PATH/shell" SwitcherPanel.qml
node tests/switcher-test.js
```

`qmllint` needs an import root that resolves the shell's `qs.*` modules (a
build root of `$OMARCHY_PATH/shell` built with the shell's qmldir works too).
`Style.font` warnings from `QObject` are expected; there must be no errors.

The panel is one QML file (`SwitcherPanel.qml`) plus pure logic in
`Switcher.js` (gate decision, MRU ordering, stepping, icon-index parsing),
unit-tested in node. The design rationale is in [docs/design.md](docs/design.md).

## Security

- Runs entirely inside `omarchy-shell`; no second Quickshell process, no DBus
  target, no root, no files outside this folder.
- No network access, no downloads, no package installs, no sudo/polkit.
- Processes spawned: `hyprctl -j activewindow` / `-j workspaces` for the gate
  read, and one read-only `bash`/`find` icon-index scan at load. All local and
  read-only.
- Window titles are displayed as plain text (never interpreted as rich text).

## Removal

Remove the binding block from `~/.config/hypr/bindings.lua` (Omarchy's stock
Alt+Tab returns on the next reload), then:

```sh
omarchy plugin remove io.github.mtharpe.monocle-switcher
```

## License

MIT — see [LICENSE](LICENSE).
