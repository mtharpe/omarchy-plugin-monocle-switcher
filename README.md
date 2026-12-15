# Monocle switcher

An [Omarchy](https://omarchy.org/) shell plugin. On workspaces whose layout is
`monocle` (windows stacked full-screen on top of each other), `Alt+Tab` shows
a small centered strip of app icons and window titles, like GNOME's window
switcher: cycle with Tab, click a card to switch, and stopping on a card
selects it (about 600 ms after your last Tab, or when you release Alt). On
every other workspace the same keys dispatch Omarchy's stock
next-and-raise behavior and no strip appears.

The plugin is a single panel loaded in-process by the Omarchy shell. It does
not start another process, does not use the network, and does not modify
Omarchy's own files. The full design is in
[docs/design.md](docs/design.md).

## Install

Either copy this folder into your plugins directory:

```sh
cp -r io.github.mtharpe.monocle-switcher ~/.config/omarchy/plugins/
```

or, once the repository is hosted, add it through Omarchy:

```sh
omarchy plugin add <git-url>
```

Then enable it and add the keybindings below:

```sh
omarchy plugin enable io.github.mtharpe.monocle-switcher
```

## Keybindings

Add to `~/.config/hypr/bindings.lua`:

```lua
-- o.rebind removes Omarchy's two stock Alt+Tab binds; on non-monocle
-- workspaces the plugin dispatches the stock pair itself.
local switcher_held = false
local switcher_heartbeat_path = (os.getenv("XDG_RUNTIME_DIR") or "/tmp")
  .. "/omarchy-monocle-switcher.heartbeat"
local function switcher_heartbeat()
  local file = io.open(switcher_heartbeat_path, "w")
  if file then
    file:write("1")
    file:close()
  end
end
local function switcher_step(dir)
  switcher_held = true
  switcher_heartbeat()
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher step " .. dir)
end
local function switcher_commit()
  if not switcher_held then return end
  switcher_held = false
  hl.exec_cmd("omarchy-shell -q shell call io.github.mtharpe.monocle-switcher commit 0")
end

o.rebind("ALT + TAB", "Window switcher", function() switcher_step(1) end)
o.rebind("ALT + SHIFT + TAB", "Window switcher (reverse)", function() switcher_step(-1) end)

-- While Tab is held these repeating binds touch the heartbeat file; the
-- plugin restarts its commit timer on every touch, so holding the keys never
-- commits. The touches stop when Tab is let go.
switcher_heartbeat()
local heartbeat = { repeating = true, transparent = true, non_consuming = true }
o.bind("ALT + TAB", "Window switcher hold", function() switcher_heartbeat() end, heartbeat)
o.bind("ALT + SHIFT + TAB", "Window switcher hold (reverse)", function() switcher_heartbeat() end, heartbeat)

-- A modifier's mask changes between press and release, so match the keysym
-- with ignore_mods (the form Omarchy's dictation binds use), transparent and
-- non-consuming so Alt still reaches apps; a plain Alt tap sends nothing.
local alt_release = { release = true, transparent = true, ignore_mods = true, non_consuming = true }
o.bind("ALT + Alt_L", "Window switcher commit", switcher_commit, alt_release)
o.bind("ALT + Alt_R", "Window switcher commit", switcher_commit, alt_release)
```

`o.rebind` (not plain `o.bind`) matters: Omarchy's stock config binds two
dispatchers to Alt+Tab, and leaving them in place would cycle twice per press.
The release half is bound on the **Alt** keys, not Tab, so the strip survives
between Tab taps and Alt release commits — `o.bind_hold` cannot express that
(its release fires on Tab). The two "hold" binds share the Tab chords: apart
from the heartbeat they do nothing, and they exist only so a key that is still
being held keeps the session open.

Each tap advances one window — the same one-window-per-tap behavior as stock
Alt+Tab. For hold-to-cycle, pass `{ repeating = true }` to the two `o.rebind`
calls; note this also makes the stock fallback auto-cycle while held on
non-monocle workspaces.

## Usage

- **Monocle only.** Every keypress checks the layout of the workspace holding
  the focused window, read straight from `hyprctl` (so it works even on the
  first Alt+Tab after a shell restart). With `tiledLayout == "monocle"` and at
  least two windows, the strip opens on the focused monitor and Tab /
  Shift+Tab move the selection forward and back with wrap-around. With a
  single window, nothing happens. An open special workspace (e.g. the quake
  console) is evaluated as itself and is never monocle, so that press stays
  stock.
- **Elsewhere, stock behavior.** Any other layout dispatches Omarchy's plain
  stock pair for that direction — `cycle_next` then `bring_to_top` for next;
  `alter_zorder({ mode = "bottom" })` then `cycle_next({ next = false })` for
  previous — and never shows the strip.
- **Letting go commits.** Nothing is chosen while the keys are held: the
  heartbeat binds keep the session alive for as long as Tab is down, and
  releasing Alt commits at once. When the key-up event does not reach the
  plugin, the highlighted window is committed about 600 ms after the last
  step or heartbeat instead. A release with no session open does nothing.
- **Click.** Clicking a card commits that window. Clicks outside the strip
  pass through to the application below; the strip takes no keyboard focus.

## Dependencies

- Omarchy 4.6.1 or newer, with its shell running (developed against 4.6.1).
- Hyprland 0.57 or newer.
- `node` only to run the unit tests in `tests/`; not needed at runtime.

## Notes

- Hyprland 0.57.2 quirk: plain `cycle_next` is a no-op on monocle workspaces
  (focus never moves); with `{ tiled = true }` it cycles. This is why stock
  Alt+Tab does nothing on monocle there, and why the plugin never relies on
  `cycle_next` for monocle — commit dispatches focus by address and then
  `alter_zorder({ mode = "top" })`, which works on monocle.
- The non-monocle fallback uses the plain stock dispatchers, which are correct
  on dwindle and leave stock behavior unchanged.
- App icons are resolved against an index of app/device icons on disk before
  the theme's generic lookup. A desktop entry naming a generic icon (Zoom's
  web app uses `Icon=zoom`, which breeze renders as a magnifying glass) still
  shows the real app logo, taken from hicolor's `apps/` directory.
- The switcher changes focus only. It does not arrange, move, resize or group
  windows.

## Development

`omarchy plugin validate` takes the plugin folder itself. When this checkout is
linked into `~/.config/omarchy/plugins/` as a symlink (rather than copied), run
the checks against the repository path — the validator refuses a folder that
is itself a symlink:

```sh
omarchy plugin validate .
qmllint -I "$OMARCHY_PATH/shell" SwitcherPanel.qml
node tests/switcher-test.js
```

`qmllint` needs the shell's import root on this machine, since the plugin
imports `qs.*` from `$OMARCHY_PATH/shell`:

```sh
qmllint -I ~/.cache/qmllint-root SwitcherPanel.qml   # 0 errors; Style.font warnings are expected
```

When the folder is symlinked, saving a file does not reload the running
shell (its file watcher does not see writes through the link) and
`omarchy-shell shell reloadPlugins` can leave the old panel answering.
`omarchy restart shell` loads the fresh code.

## Removal

Remove the binding block from `~/.config/hypr/bindings.lua` (the two
`o.rebind` lines and the two `hl.bind` release lines; Omarchy's stock Alt+Tab
returns on the next reload), then:

```sh
omarchy plugin remove io.github.mtharpe.monocle-switcher
```
