import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Wayland
import Quickshell.Widgets
import qs.Commons
import qs.Commons as Commons
import "Switcher.js" as Switcher

// Monocle window switcher. Loaded in-process by omarchy-shell as a keepLoaded
// panel. Nothing here opens on its own: the Hyprland bindings call step(),
// commit() and cancel() through `omarchy-shell shell call <id> <method> <arg>`,
// so every argument arrives as a string (or nothing). A Tab press sends step,
// releasing Alt sends commit.
Item {
  id: root

  property var shell: null
  property var manifest: null

  // Backing store for the readonly contract property: callers only read
  // sessionOpen, this file writes activeSession.
  property bool activeSession: false
  readonly property bool sessionOpen: activeSession

  // The workspace the open session is switching within, its entries in the
  // order the strip shows, and the currently highlighted entry.
  property int workspaceId: -1
  property var entries: []
  property int selectedIndex: 0
  property string selectedAddress: ""

  // Most-recently-focused addresses, newest first, grown on focus changes.
  property var mru: []

  // When the last session ended, so a release that arrives after a session
  // already committed (the idle commit below) is not mistaken for a release
  // that beat its own press.
  property double lastSessionEnd: 0

  // The screen the strip was opened on, frozen for the session so a later
  // focus change on another monitor does not move it.
  property var sessionScreen: null

  // ---- host contract ------------------------------------------------------

  function open(payloadJson) {
    var dir = 1
    if (payloadJson) {
      try {
        var parsed = JSON.parse(String(payloadJson))
        if (parsed && typeof parsed.dir === "number") dir = parsed.dir
      } catch (e) { /* keep the default direction */ }
    }
    root.step(dir)
  }

  // Host-initiated hide and the cancel path. No dispatch, and an in-flight
  // gate read is forgotten rather than replayed.
  function close() { root.endSession() }
  function cancel() { root.endSession() }

  // A Tab press. With no session open the gate decides whether the focused
  // window's workspace gets the strip at all; with one open, it just advances.
  function step(dir) {
    var delta = Number(dir)
    if (!isFinite(delta) || delta === 0) delta = 1
    delta = delta < 0 ? -1 : 1

    if (root.activeSession) {
      // A session belongs to one workspace. If focus left it (another
      // monitor, another workspace, a special on top), drop the stale
      // session and gate fresh instead of advancing the old list.
      var current = root.focusedGateWorkspace()
      if (current.special || current.id !== root.workspaceId) root.endSession()
      else {
        root.advance(delta)
        return
      }
    }

    // A release whose own `commit` process beat this press's `step` process
    // belongs to this press: commit as soon as the session opens.
    if (root.orphanCommitAt > 0 && Date.now() - root.orphanCommitAt < 400)
      root.commitPending = true
    root.orphanCommitAt = 0
    root.requestGate(delta)
  }

  // The bindings' idle poll, sent once the switcher keys are up: commit an
  // open session, and never arm the orphan window. If the gate read for this
  // press is still in flight, commit the moment that session opens.
  property bool idleCommitPending: false
  function commitIdle() {
    if (root.activeSession) {
      root.commit()
      return
    }
    if (!root.gateInFlight) return
    root.idleCommitPending = true
    idleCommitExpiry.restart()
  }

  Timer {
    id: idleCommitExpiry
    interval: 1500
    repeat: false
    onTriggered: root.idleCommitPending = false
  }

  // Focus and raise the highlighted window, then hide. A release with no
  // session is a no-op, so a stray commit never moves focus — unless its own
  // press is still being read, or has not arrived yet.
  function commit() {
    if (!root.activeSession) {
      // A release that lands right after its session already committed by
      // idling is done: ignore it rather than arming the orphan window.
      if (Date.now() - root.lastSessionEnd < 1500) return
      if (root.gateInFlight) root.commitPending = true
      else root.orphanCommitAt = Date.now()
      return
    }
    var address = root.selectedAddress
    var wsId = root.workspaceId
    root.endSession()
    var target = root.normalizeAddress(address)
    // The window may have closed or moved mid-session: only a live window
    // still on the session's workspace is focused.
    if (!target || !root.addressLive(target, wsId)) return
    var windowArg = "window = \"address:" + target + "\""
    Hyprland.dispatch("hl.dsp.focus({ " + windowArg + " })")
    Hyprland.dispatch("hl.dsp.window.alter_zorder({ mode = \"top\", " + windowArg + " })")
  }

  // ---- gate ---------------------------------------------------------------

  property var pendingDirs: []
  // A release that arrives while the gate read is in flight: the stepped
  // selection is committed as soon as the read resolves, instead of the strip
  // being left up for the safety timer.
  property bool commitPending: false
  // A release that arrives before its own press: remembered briefly so the
  // step it belongs to can commit at once.
  property double orphanCommitAt: 0
  // The workspace and focused window the in-flight read is for, and whether a
  // read is in flight.
  property int gateWorkspaceId: -1
  property string gateAddress: ""
  property bool gateInFlight: false

  // The workspace the focused window lives on, when Hyprland's focus tracking
  // has heard of a focus change. It starts empty after a shell reload and stays
  // empty while focus sits still, so fall back to the focused monitor's
  // workspace. The gate itself asks `hyprctl` for the focused window instead of
  // trusting this; it is only used to notice that a session outlived its focus.
  function focusedGateWorkspace() {
    var active = Hyprland.activeToplevel
    var workspace = active ? active.workspace : null
    if (workspace) {
      var name = String(workspace.name || "")
      return { id: Number(workspace.id), special: name.indexOf("special:") === 0 }
    }
    var focused = Hyprland.focusedWorkspace
    if (focused) return { id: Number(focused.id), special: false }
    return { id: root.activeSession ? root.workspaceId : -1, special: false }
  }

  // Queue a press and start a read unless one is already running. Presses made
  // while a read is in flight replay against that read.
  function requestGate(dir) {
    root.pendingDirs = root.pendingDirs.concat([dir])
    root.maybeStartGate()
  }

  function maybeStartGate() {
    // gateInFlight, not Process.running: stdout can finish before the process
    // reports done, and a press in that window must not be dropped.
    if (root.gateInFlight || root.pendingDirs.length === 0 || workspaceProc.running) return
    // The focused window decides the gate, including a window on a special
    // workspace, which the monitor's normal workspace would hide.
    root.gateWorkspaceId = -1
    root.gateInFlight = true
    workspaceProc.running = true
  }

  Process {
    id: workspaceProc
    // One spawn: the focused window, a separator, then every workspace's
    // layout. `hyprctl -j activewindow` is authoritative even when the shell's
    // own Hyprland focus tracking has not seen a focus change yet.
    command: ["bash", "-c", "hyprctl -j activewindow; echo @@SEP@@; hyprctl -j workspaces"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.onWorkspaceRead(text)
    }
    onRunningChanged: if (!running) root.maybeStartGate()
    // A read that exits without ending its stream must not wedge the queue.
    onExited: function(exitCode) {
      if (root.gateInFlight) {
        root.gateInFlight = false
        root.flushGate(root.gateWorkspaceId, "")
      }
      root.maybeStartGate()
    }
  }

  // The gated workspace and the focused window, out of what the read printed.
  function onWorkspaceRead(text) {
    if (!root.gateInFlight) return          // cancelled while reading
    root.gateInFlight = false

    var raw = String(text || "")
    var sep = raw.indexOf("@@SEP@@")
    var windowText = sep >= 0 ? raw.slice(0, sep) : ""
    var listText = sep >= 0 ? raw.slice(sep + 7) : ""

    var id = -1
    try {
      var win = JSON.parse(windowText)
      var workspace = win ? win.workspace : null
      if (workspace && Number(workspace.id) >= 1) {
        var name = String(workspace.name || "")
        // A special workspace is never monocle: stock, untouched.
        if (name.indexOf("special:") !== 0) {
          id = Number(workspace.id)
          root.gateAddress = root.normalizeAddress(win.address)
        }
      }
    } catch (e) { /* no focused window: stock */ }
    root.gateWorkspaceId = id

    var layout = ""
    try {
      var parsed = JSON.parse(listText)
      if (Array.isArray(parsed)) {
        for (var i = 0; i < parsed.length; i++) {
          if (Number(parsed[i].id) === id) {
            if (typeof parsed[i].tiledLayout === "string") layout = parsed[i].tiledLayout
            break
          }
        }
      }
    } catch (e) { /* unreadable: layout stays "", which gates stock */ }

    root.flushGate(id, layout)
  }

  function flushGate(id, layout) {
    var dirs = root.pendingDirs
    root.pendingDirs = []
    if (dirs.length === 0) {
      root.commitPending = false
      return
    }

    var list = id >= 1 ? root.collectEntries(id) : []
    var decision = Switcher.gate(layout, list.length)

    if (decision === "stock") {
      // Exactly the stock pair, once per queued press, and never a strip.
      for (var i = 0; i < dirs.length; i++) root.dispatchStock(dirs[i])
      root.commitPending = false
      return
    }
    if (decision === "switcher") {
      root.openSession(id, list, dirs[0])
      for (var j = 1; j < dirs.length; j++) root.advance(dirs[j])
      if (root.commitPending) {
        root.commitPending = false
        root.commit()
      }
      return
    }
    // "none" (monocle with fewer than two windows): do nothing at all.
    root.commitPending = false
  }

  function dispatchStock(dir) {
    if (dir < 0) {
      // Stock registration order: lower the active window, then cycle back.
      Hyprland.dispatch("hl.dsp.window.alter_zorder({ mode = \"bottom\" })")
      Hyprland.dispatch("hl.dsp.window.cycle_next({ next = false })")
    } else {
      Hyprland.dispatch("hl.dsp.window.cycle_next()")
      Hyprland.dispatch("hl.dsp.window.bring_to_top()")
    }
  }

  // ---- session ------------------------------------------------------------

  function openSession(id, list, dir) {
    root.sessionScreen = root.sessionScreenFor(id)
    root.workspaceId = id

    // The focused window leads the MRU, then the strip is ordered by it, and
    // the first Tab lands on the entry after the focused one (wrapping).
    var focused = root.gateAddress || root.activeAddress()
    root.mru = Switcher.remember(root.mru, focused)
    var ordered = Switcher.order(list, root.mru)
    var focusedIndex = root.indexOfAddress(ordered, focused)
    var selected = Switcher.clamp(Switcher.step(focusedIndex, ordered.length, dir), ordered.length)

    root.entries = ordered
    root.selectedIndex = selected
    root.selectedAddress = selected >= 0 ? String(ordered[selected].address || "") : ""
    root.activeSession = true
    commitTimer.restart()
    // The keys were already up while this press was still resolving.
    if (root.idleCommitPending) {
      root.idleCommitPending = false
      idleCommitExpiry.stop()
      root.commit()
    }
  }

  // Rebuild against the live toplevels, keep the selection on its address, and
  // step from there. A vanished selection stays on its index instead of being
  // stepped past, and a stack that shrank to one window ends the session.
  function advance(dir) {
    root.rebuildEntries()
    var list = root.entries
    if (list.length < 2) {
      root.endSession()
      return
    }
    var current = root.indexOfAddress(list, root.selectedAddress)
    var selected
    if (current < 0) selected = Switcher.clamp(root.selectedIndex, list.length)
    else selected = Switcher.clamp(Switcher.step(current, list.length, dir), list.length)
    root.selectedIndex = selected
    root.selectedAddress = selected >= 0 ? String(list[selected].address || "") : ""
    commitTimer.restart()
  }

  function endSession() {
    root.activeSession = false
    commitTimer.stop()
    idleCommitExpiry.stop()
    root.idleCommitPending = false
    root.lastSessionEnd = Date.now()
    // A session screen only exists while the session does.
    root.sessionScreen = null
    // Forget any in-flight gate work: a queued press or pending commit must
    // not replay after a close()/cancel() or after the session ended.
    root.pendingDirs = []
    root.commitPending = false
    root.gateInFlight = false
    root.gateWorkspaceId = -1
    root.gateAddress = ""
    root.entries = []
    root.selectedAddress = ""
  }

  function activateCard(address) {
    var index = root.indexOfAddress(root.entries, address)
    if (index >= 0) {
      root.selectedIndex = index
      root.selectedAddress = String(root.entries[index].address || "")
    }
    root.commit()
  }

  // Safety net only: the bindings decide when to commit (once the keys are up)
  // and call commit()/commitIdle(); this timer just keeps a session from being
  // stranded on screen if that call never arrives (a config reload mid-hold,
  // for instance). It is long enough not to fire while a user pauses on a
  // card with the keys held.
  Timer {
    id: commitTimer
    interval: 10000
    repeat: false
    onTriggered: {
      if (!root.activeSession) return
      // Never steal focus back to a workspace the user has left.
      var current = root.focusedGateWorkspace()
      if (current.special || current.id !== root.workspaceId) root.endSession()
      else root.commit()
    }
  }

  // ---- toplevels and MRU --------------------------------------------------

  function collectEntries(id) {
    var out = []
    var toplevels = Hyprland.toplevels.values
    for (var i = 0; i < toplevels.length; i++) {
      var toplevel = toplevels[i]
      var wayland = toplevel.wayland
      // Dialogs (a parent) are not switchable windows.
      if (wayland && wayland.parent) continue
      var workspace = toplevel.workspace
      if (!workspace || Number(workspace.id) !== Number(id)) continue
      // XWayland toplevels have no wayland handle: no app id, no dialog
      // detection, so they are included with their title and a letter glyph.
      out.push({
        address: root.normalizeAddress(toplevel.address),
        appId: wayland ? String(wayland.appId || "") : "",
        title: String((wayland && wayland.title) || toplevel.title || "")
      })
    }
    return out
  }

  // Re-read the session's workspace but hold the strip's established order:
  // kept windows update in place, vanished ones drop out, new ones append.
  function rebuildEntries() {
    var live = root.collectEntries(root.workspaceId)
    var byAddress = {}
    for (var i = 0; i < live.length; i++) byAddress[live[i].address] = live[i]

    var out = []
    var seen = {}
    for (var j = 0; j < root.entries.length; j++) {
      var address = root.entries[j].address
      if (byAddress[address] && !seen[address]) {
        out.push(byAddress[address])
        seen[address] = true
      }
    }
    for (var k = 0; k < live.length; k++) {
      if (!seen[live[k].address]) {
        out.push(live[k])
        seen[live[k].address] = true
      }
    }
    root.entries = out
  }

  function indexOfAddress(list, address) {
    var wanted = String(address || "")
    if (!wanted) return -1
    for (var i = 0; i < list.length; i++)
      if (String(list[i].address || "") === wanted) return i
    return -1
  }

  function normalizeAddress(address) {
    var value = String(address || "").trim()
    if (!value) return ""
    if (value.indexOf("0x") !== 0) value = "0x" + value
    return /^0x[0-9a-f]+$/i.test(value) ? value : ""
  }

  // Live AND still on the session's workspace: a window dragged elsewhere
  // mid-session must not yank the user along with it.
  function addressLive(address, wsId) {
    var toplevels = Hyprland.toplevels.values
    for (var i = 0; i < toplevels.length; i++) {
      if (root.normalizeAddress(toplevels[i].address) !== address) continue
      var workspace = toplevels[i].workspace
      return !!workspace && Number(workspace.id) === Number(wsId)
    }
    return false
  }

  // The focused window's Hyprland address, resolved to its outermost
  // non-dialog parent: a focused modal dialog belongs to the window that owns
  // the slot in the list. ToplevelManager owns the focus signal; Hyprland owns
  // the address the entries carry, so match the two by identity.
  function activeAddress() {
    var active = ToplevelManager.activeToplevel
    if (active) {
      var hops = 0
      while (active.parent && hops < 16) {
        active = active.parent
        hops += 1
      }
      var toplevels = Hyprland.toplevels.values
      for (var i = 0; i < toplevels.length; i++)
        if (toplevels[i].wayland === active) return root.normalizeAddress(toplevels[i].address)
    }
    var ipc = Hyprland.activeToplevel
    return ipc ? root.normalizeAddress(ipc.address) : ""
  }

  // Focus changes feed the MRU; while a session is open they also end it if
  // the user left the session's workspace. Hyprland's own signal covers
  // XWayland-to-XWayland switches, where ToplevelManager reports no change.
  Connections {
    target: Hyprland
    function onActiveToplevelChanged() {
      root.mru = Switcher.remember(root.mru, root.activeAddress())
      if (!root.activeSession) return
      var current = root.focusedGateWorkspace()
      if (current.special || current.id !== root.workspaceId) root.endSession()
    }
  }

  // Windows opening or closing keep the strip honest without waiting for the
  // next Tab press; a stack that shrinks below two ends the session.
  Connections {
    target: Hyprland.toplevels
    function onValuesChanged() {
      if (!root.activeSession) return
      root.rebuildEntries()
      if (root.entries.length < 2) {
        root.endSession()
        return
      }
      var at = root.indexOfAddress(root.entries, root.selectedAddress)
      if (at < 0) at = Switcher.clamp(root.selectedIndex, root.entries.length)
      root.selectedIndex = at
      root.selectedAddress = at >= 0 ? String(root.entries[at].address || "") : ""
    }
  }

  // ---- icons --------------------------------------------------------------

  readonly property string home: Quickshell.env("HOME")
  readonly property string userIconsPath: (Quickshell.env("XDG_DATA_HOME") || home + "/.local/share") + "/icons/"


  // App and device icons on disk by basename ("zoom" -> ".../apps/zoom.svg").
  // Quickshell.iconPath is an unconstrained themed lookup, and an app name can
  // collide with an action icon: "zoom" is a magnifying glass in breeze, while
  // the real logo sits in hicolor's apps directory. An icon found in this
  // index wins, so the theme's action icon never stands in for an app.
  property var iconIndex: ({})
  property bool iconScanQueued: false
  // Bumped when Omarchy redraws its web-app icons in place on a theme switch,
  // so their URLs reload instead of showing the previous theme's image.
  property int iconRevision: 0
  property bool iconRevisionSeen: false

  function refreshIconIndex() {
    if (iconIndexProc.running) root.iconScanQueued = true
    else iconIndexProc.running = true
  }

  function readIconIndex(text) {
    root.iconIndex = Switcher.parseIconIndex(text)
  }

  Component.onCompleted: {
    root.refreshIconIndex()
  }

  Process {
    id: iconIndexProc
    // One "<rank>\t<path>" line per app/device icon, XDG icon directories in
    // precedence order and /usr/share/pixmaps last. Deduplicated in QML. The
    // script names no external value, so nothing untrusted reaches the shell.
    command: ["bash", "-c",
      'dirs=("$HOME/.icons" "${XDG_DATA_HOME:-$HOME/.local/share}/icons");' +
      'IFS=":" read -ra xdg <<< "${XDG_DATA_DIRS:-/usr/local/share:/usr/share}";' +
      'for d in "${xdg[@]}"; do [[ -n $d ]] && dirs+=("$d/icons"); done;' +
      'rank=0;' +
      'for base in "${dirs[@]}"; do' +
      '  if [[ -d $base ]]; then' +
      '    find "$base" \\( -path "*/apps/*" -o -path "*/devices/*" \\) \\( -name "*.svg" -o -name "*.png" \\) 2>/dev/null | sed "s/^/$rank\t/";' +
      '  fi;' +
      '  rank=$((rank + 1));' +
      'done;' +
      'find /usr/share/pixmaps -maxdepth 1 \\( -name "*.svg" -o -name "*.png" \\) 2>/dev/null | sed "s/^/$rank\t/"'
    ]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.readIconIndex(text)
    }
    onRunningChanged: {
      if (running || !root.iconScanQueued) return
      root.iconScanQueued = false
      root.refreshIconIndex()
    }
  }

  FileView {
    path: root.home + "/.local/state/omarchy/current/icons.revision"
    watchChanges: true
    preload: true
    printErrors: false
    onFileChanged: reload()
    // The first read is the starting point, not a change.
    onLoadFailed: root.iconRevisionSeen = true
    onLoaded: {
      if (!root.iconRevisionSeen) {
        root.iconRevisionSeen = true
        return
      }
      // App icons are redrawn in place, and new links may have appeared.
      root.iconRevision++
      root.refreshIconIndex()
    }
  }

  function sanitizeIconName(name) {
    var value = String(name || "")
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) ? value : ""
  }

  // A Chrome web app's window is named after the address it opened at
  // (`chrome-messages.google.com__web_conversations-Profile_1`) while its
  // launcher names only the entry point, so match on the StartupWMClass
  // prefix (up to and including "__"), the way the dock does.
  function webAppEntryId(appId) {
    var id = String(appId || "")
    var end = id.indexOf("__")
    if (id.indexOf("chrome-") !== 0 || end <= "chrome-".length) return ""
    var host = id.slice(0, end + 2)
    var list = DesktopEntries.applications.values || []
    for (var i = 0; i < list.length; i++)
      if (String(list[i].startupClass || "").indexOf(host) === 0) return String(list[i].id || "")
    return ""
  }

  // A file URL for an icon on disk; user icons carry the icons revision so a
  // theme switch's redrawn SVG reloads instead of staying cached.
  function fileIconUrl(path) {
    var value = String(path || "")
    if (!value) return ""
    var url = Util.fileUrl(value)
    if (!url) return ""
    if (value.indexOf(root.userIconsPath) === 0) url += "?theme=" + root.iconRevision
    return url
  }

  // The icon names to try for a window, in order: the matching desktop
  // entry's icon, then the app id itself.
  function iconCandidatesFor(appId) {
    var id = String(appId || "")
    var entryIcon = ""
    if (id) {
      var entry = DesktopEntries.heuristicLookup(id)
      if (!entry) {
        var webId = root.webAppEntryId(id)
        entry = webId ? DesktopEntries.byId(webId) : null
      }
      if (entry) entryIcon = String(entry.icon || "")
    }
    return Switcher.iconCandidates(entryIcon, id)
  }

  // A loadable icon URL for the window's app, or "" for the letter fallback.
  // The app-context index is asked before the themed lookup, so a name like
  // "zoom" resolves to the app logo rather than the theme's magnifying-glass
  // action icon. Absolute paths from a desktop entry are used directly, and
  // Quickshell.iconPath returns "" for a name missing from the theme (a bare
  // image://icon/ URL would draw a checkerboard).
  function iconUrlFor(appId) {
    var names = root.iconCandidatesFor(appId)
    for (var i = 0; i < names.length; i++) {
      var name = String(names[i] || "")
      if (!name) continue
      if (name.indexOf("file://") === 0 || name.indexOf("image://") === 0) return name
      if (name.charAt(0) === "/") {
        var direct = root.fileIconUrl(name)
        if (direct) return direct
        continue
      }
      if (Object.prototype.hasOwnProperty.call(root.iconIndex, name)) {
        var indexed = root.fileIconUrl(root.iconIndex[name])
        if (indexed) return indexed
      }
      var themed = root.sanitizeIconName(name)
      if (!themed) continue
      var url = Quickshell.iconPath(themed, true)
      if (url) return String(url)
    }
    return ""
  }

  // ---- surface ------------------------------------------------------------

  function screenNamed(name) {
    var wanted = String(name || "")
    if (!wanted) return null
    var screens = Quickshell.screens
    for (var i = 0; i < screens.length; i++)
      if (screens[i].name === wanted) return screens[i]
    return null
  }

  readonly property var focusedScreen: {
    var monitor = Hyprland.focusedMonitor
    var screen = monitor ? root.screenNamed(monitor.name) : null
    if (screen) return screen
    return Quickshell.screens.length > 0 ? Quickshell.screens[0] : null
  }

  // The gated workspace's monitor is the focused window's monitor; the strip
  // belongs there, not wherever the pointer is.
  function sessionScreenFor(id) {
    var active = Hyprland.activeToplevel
    var monitor = active ? active.monitor : null
    var screen = monitor ? root.screenNamed(monitor.name) : null
    if (screen) return screen
    return root.focusedScreen
  }

  readonly property var panelScreen: {
    var frozen = root.sessionScreen
    if (frozen && Quickshell.screens.indexOf(frozen) >= 0) return frozen
    return root.focusedScreen
  }

  PanelWindow {
    id: surface
    screen: root.panelScreen
    visible: root.sessionOpen
    color: "transparent"
    exclusionMode: ExclusionMode.Ignore
    WlrLayershell.namespace: "omarchy-monocle-switcher"
    WlrLayershell.layer: WlrLayer.Overlay
    // Never take keys: the bindings drive everything, the strip takes no focus.
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.None
    anchors { top: true; bottom: true; left: true; right: true }

    // Input goes to the cards only; a click anywhere else passes through to
    // the windows below. The rows above the last one are full-width, so they
    // are one rectangle; the last row is its own narrower rectangle, leaving
    // the empty space beside a short last row unmasked.
    mask: Region {
      Region { item: fullRowsMask }
      Region { item: lastRowMask }
    }

    Item {
      id: fullRowsMask
      x: gridBox.x
      y: gridBox.y
      width: surface.gridWidth
      height: surface.layout.rows > 1
        ? (surface.layout.rows - 1) * surface.cardSize.height + (surface.layout.rows - 2) * surface.gap
        : 0
    }

    Item {
      id: lastRowMask
      x: gridBox.x + (surface.gridWidth - width) / 2
      y: gridBox.y + (surface.layout.rows - 1) * (surface.cardSize.height + surface.gap)
      width: surface.lastRowWidth
      height: surface.layout.lastRow > 0 ? surface.cardSize.height : 0
    }

    // The height of one wrapped title line, which sets a card's height for a
    // step (see steps below).
    FontMetrics {
      id: titleMetrics
      font.family: Style.font.family
      font.pixelSize: Style.font.body
    }
    readonly property int lineHeight: Math.ceil(titleMetrics.lineSpacing)
    readonly property int gap: Style.space(12)

    // The card sizes tried in order, best first: four title lines down to one,
    // the icon shrinking at the two smallest. Switcher.grid picks the first
    // whose rows fit the height budget.
    readonly property var steps: {
      var pad = Style.space(20)
      var text = Style.space(150)
      var built = []
      var shapes = [{ lines: 4, icon: 48 }, { lines: 3, icon: 48 },
                    { lines: 2, icon: 32 }, { lines: 1, icon: 32 }]
      for (var i = 0; i < shapes.length; i++) {
        var icon = Style.space(shapes[i].icon)
        built.push({
          lines: shapes[i].lines,
          icon: icon,
          width: text + 2 * pad,
          height: 2 * pad + icon + Style.space(8) + shapes[i].lines * lineHeight
        })
      }
      return built
    }
    // Rows are capped at 70% of the screen so the grid stays a strip rather
    // than a full-screen wall.
    readonly property var layout: Switcher.grid(root.entries.length, width - Style.space(48),
                                               Math.floor(height * 0.7), gap, steps)
    readonly property var cardSize: steps[layout.step]
    // The widest row, and so the block's width: full rows unless there is only
    // a partial one.
    readonly property int perRow: Math.min(layout.columns, root.entries.length)
    readonly property real gridWidth: perRow * cardSize.width + Math.max(0, perRow - 1) * gap
    readonly property real gridHeight: layout.rows * cardSize.height +
      Math.max(0, layout.rows - 1) * gap
    // The span of the last row, narrower than the block when it is partial.
    readonly property real lastRowWidth: layout.lastRow > 0
      ? layout.lastRow * cardSize.width + Math.max(0, layout.lastRow - 1) * gap
      : 0

    Item {
      id: gridBox
      anchors.centerIn: parent
      width: surface.gridWidth
      height: Math.min(surface.gridHeight, Math.floor(surface.height * 0.7))
      clip: true
      visible: root.entries.length > 0

      Column {
        id: rowsColumn
        width: surface.gridWidth
        spacing: surface.gap

        Repeater {
          model: surface.layout.rows

          delegate: Item {
            id: rowSlot
            required property int index

            width: surface.gridWidth
            height: surface.cardSize.height

            Row {
              anchors.horizontalCenter: parent.horizontalCenter
              spacing: surface.gap

              Repeater {
                model: root.entries.slice(rowSlot.index * surface.layout.columns,
                                          (rowSlot.index + 1) * surface.layout.columns)

                delegate: Rectangle {
                  id: card
                  required property var modelData
                  required property int index

                  readonly property int entryIndex: rowSlot.index * surface.layout.columns + index
                  readonly property bool selected: root.selectedIndex === entryIndex
                  readonly property string iconUrl: root.iconUrlFor(modelData.appId)
                  readonly property string displayTitle: String(modelData.title || "")
                  readonly property bool iconReady: iconUrl !== "" && icon.status === Image.Ready
                  readonly property string fallbackLetter: {
                    var title = String(modelData.title || "").trim()
                    if (!title) return "?"
                    var point = title.codePointAt(0)
                    return point === undefined ? "?" : String.fromCodePoint(point).toUpperCase()
                  }
                  readonly property color contentColor: selected ? Commons.Color.background : Commons.Color.foreground

                  width: surface.cardSize.width
                  height: surface.cardSize.height
                  radius: Style.cornerRadius
                  color: selected ? Commons.Color.accent : Commons.Color.background
                  border.width: Style.space(1)
                  border.color: selected ? Commons.Color.accent : Commons.Color.muted

                  Column {
                    anchors.centerIn: parent
                    spacing: Style.space(8)

                    // The letter stands in until the icon has decoded, and stays
                    // when the app has no resolvable icon at all.
                    Item {
                      width: surface.cardSize.icon
                      height: surface.cardSize.icon
                      anchors.horizontalCenter: parent.horizontalCenter

                      Rectangle {
                        anchors.centerIn: parent
                        width: surface.cardSize.icon
                        height: surface.cardSize.icon
                        visible: !card.iconReady
                        radius: Style.cornerRadius
                        color: card.selected
                          ? Qt.rgba(Commons.Color.background.r, Commons.Color.background.g, Commons.Color.background.b, 0.18)
                          : Qt.rgba(Commons.Color.muted.r, Commons.Color.muted.g, Commons.Color.muted.b, 0.30)

                        Text {
                          anchors.centerIn: parent
                          textFormat: Text.PlainText
                          text: card.fallbackLetter
                          color: card.contentColor
                          font.family: Style.font.family
                          font.pixelSize: Style.font.heading
                          font.bold: true
                        }
                      }

                      IconImage {
                        id: icon
                        anchors.centerIn: parent
                        visible: card.iconUrl !== ""
                        implicitSize: surface.cardSize.icon
                        asynchronous: true
                        source: card.iconUrl
                      }
                    }

                    // The title, wrapped and centred under the icon, with the
                    // step's line count.
                    Text {
                      textFormat: Text.PlainText
                      text: card.displayTitle
                      color: card.contentColor
                      font.family: Style.font.family
                      font.pixelSize: Style.font.body
                      width: Style.space(150)
                      horizontalAlignment: Text.AlignHCenter
                      wrapMode: Text.Wrap
                      maximumLineCount: surface.cardSize.lines
                      elide: Text.ElideRight
                    }
                  }

                  MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.activateCard(card.modelData.address)
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
