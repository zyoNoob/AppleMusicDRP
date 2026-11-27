# AppleMusicDRP: Apple Music rich presence for Vencord

A Vencord **userplugin** that shows Apple Music as a Discord "Listening" activity and puts a small
player (artwork, play/pause, skip, radio station tiles) above your account panel. It works on
**Windows, macOS and Linux**, in **Vesktop** and in the **official Discord app**.

| Platform | Reads playback from |
| --- | --- |
| Windows | the Apple Music app (Microsoft Store) or iTunes, through the Windows media session (SMTC) |
| macOS | the Music app (or iTunes on older macOS), through `osascript` |
| Linux | [Sidra](https://github.com/wimpysworld/sidra), over MPRIS |

Vencord's own Apple Music plugin only runs on a Mac. See
[`appleMusicDRP.desktop/README.md`](appleMusicDRP.desktop/README.md) for what it shows, how it works,
and the Apple-Music-specific quirks it works around.

## What it looks like

The activity is a **Listening** activity, so Discord renders it with the music note and a real
seek bar, with album artwork and the artist's photo as the small icon:

<img src="assets/presence-card.png" alt="Discord profile showing Listening to Apple Music with track, artist, album and a seek bar" width="330" />

A player sits above the account panel with artwork, track, artist and working transport controls:

![Player showing a track with previous, pause and next controls](assets/player-track.png)

On an **Apple Music radio station** skipping is impossible - Apple's licensing forbids it, and the
media session says so. Rather than leaving two dead buttons, the player explains why and offers
station artwork tiles that switch station, plus a link into the Radio tab:

![Player on a radio station, showing station tiles instead of skip buttons](assets/player-radio.png)

Station logos are fetched from each station's page at runtime rather than hardcoded, so they keep
working when Apple changes artwork.

### Compared with the official macOS plugin

| | `appleMusic.desktop` | this plugin |
| --- | --- | --- |
| Windows | no — AppleScript and `osascript` | **yes** — Windows media session |
| Player controls | none | **play / pause / skip** |
| Radio stations | shows a reduced activity | **explains it, offers station switching** |
| Activity type | Playing (game controller) by default | **Listening (music note) by default** |
| Artwork / link lookup | first track of the matching album | **scored on track name, then album, then artist** |
| Seeking | n/a | not possible — Apple Music ignores it, see the plugin README |

That last row is a real bug in the macOS plugin, not just a difference: matching on the album alone
returns an arbitrary track from the right album, so *Stay* resolves to *Butterflies*' artwork and
links. Reported upstream as [Vencord#4593](https://github.com/Vendicated/Vencord/issues/4593);
`dev/test-upstream-bug.mjs` reproduces it against the live API.

## Layout

```
appleMusicDRP.desktop/   <- copy this whole folder into Vencord's src/userplugins/
  index.tsx                  Discord-side plugin: settings, activity, panel patch
  native.ts                  Node-side: per-OS backends + iTunes lookup
  linux.ts                   Linux backend: Sidra over MPRIS (busctl)
  toolPath.ts                Puts the installer's node/git on PATH for Vencord's updater
  PlayerComponent.tsx        The play/pause + skip player above the account panel
  store.ts                   Shares the polled track data with the player
  stations.ts                Default radio stations + link parsing
  styles.css                 Player styling
  hoverOnly.css              Toggled on by the "hover controls" setting
  smtcScript.ts              GENERATED from dev/smtc.ps1
  README.md
install.sh, install.ps1      One-command installers (Linux/macOS, Windows)
installer/                   The installer core (plain Node, no dependencies)
  cli.mjs                    Entry point: detect, plan, run
  lib/                       args, paths, state, run, vencord, vesktop, discord, plan
  test/                      node --test "installer/test/*.test.mjs"
dev/                         Not shipped - source of truth + test harnesses
  lib/bundle.mjs             Bundles a plugin module for the tests below
  test-names.mjs             The rename and the Linux UI copy
  test-mpris-parse.mjs       Sidra MPRIS parsing (no D-Bus needed)
  test-linux.mjs             native.ts/linux.ts against a fake Sidra (dbus-run-session)
  fake-mpris.py              The fake Sidra used by test-linux.mjs
  test-toolpath.mjs          Plugin and installer agree on the data folder
  smtc.ps1                   The PowerShell media-session helper
  gen-script.mjs             Embeds smtc.ps1 into smtcScript.ts
  harness.mjs                Drive the helper outside Discord
  test-protocol.mjs          get / sources / cmd, plus malformed input
  test-native.mjs            The real native.ts, end to end, with assertions
  test-embed.mjs             Verify the embedded copy matches and runs
  test-bundle.mjs            Pull the script out of Vencord's build and run it
  test-match.mjs             Verify iTunes track matching
  test-itunes.mjs            Raw iTunes API responses
  test-patch.mjs             Account-panel patch, with and without SpotifyControls
  test-stations.mjs          Resolve artwork for every default station (rot check)
  test-derivation.mjs        How much code is still shared with the macOS plugin
  test-upstream-bug.mjs      Reproduce the upstream track-matching bug
  itunes-results.mjs         Print iTunes results in API order
  sources.mjs                What media sources does Windows see right now?
  probe-controls.ps1         Read-only: what controls does the session advertise?
assets/                      Screenshots used by this README
```

## Installing

One command installs everything it needs (a private Node.js, pnpm, Vencord's source) into its own
folder, builds Vencord with the plugin, and points your client at that build.

**Linux / macOS**

```sh
curl -fsSL https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.sh | sh
# pick the client yourself:
curl -fsSL https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.sh | sh -s -- --target vesktop
```

**Windows** (Windows PowerShell)

```powershell
irm https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.ps1 | iex
# with options:
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.ps1))) --target stable
```

Then restart the client and enable **AppleMusicDRP** in **Settings → Vencord → Plugins**.

Targets are `vesktop`, `stable`, `ptb` and `canary`. With one client installed it just uses it;
with several it asks (or pass `--target`). Run with `--help` for every option, or `--dry-run` to see
each step without changing anything.

### It adds to your setup, it doesn't replace it

| What your client runs now | What the installer does | Uninstall puts back |
| --- | --- | --- |
| Your own Vencord source checkout | Copies the plugin into its `src/userplugins` and rebuilds it. Your Vencord version, other plugins and settings stay as they are. | Removes only AppleMusicDRP and rebuilds |
| Stock Vencord (Vesktop's built-in, or the official installer) | Builds the same upstream Vencord plus this plugin in its own folder and points the client at it. Your Vencord settings carry over. | Vesktop's built-in Vencord / stock Vencord |
| Plain Discord | Injects that build | Plain Discord |
| Another client mod (Equicord, BetterDiscord, ...) | Nothing; it tells you what it found | — |

- **Old copies:** if your checkout still has a hand-added copy of this plugin (the old
  `appleMusicWindows.desktop`), the installer stops and lists it, because both would load. Remove it,
  or pass `--allow-old-plugin`.
- **Vesktop must be closed** when the installer changes which Vencord it loads (it rewrites its
  settings when it quits). The installer tells you if it is still running.
- **Updates:** Vencord keeps updating itself as usual (Settings → Vencord → Updater), and the plugin
  survives every update. If an update ever fails to build, rerun the install command: **rerunning
  repairs and updates**.
- **Uninstall:** run the same command with `--uninstall`.
- **Flatpak** Vesktop or Discord are not supported: the sandbox blocks the plugin.
- **Needs:** git on Linux and macOS (`sudo apt install git`, or `xcode-select --install`); on
  Windows the installer fetches a portable git if you don't have one. Linux also needs Sidra.

### Where things go

| | Folder |
| --- | --- |
| Linux | `~/.local/share/AppleMusicDRP` (or `$XDG_DATA_HOME/AppleMusicDRP`) |
| macOS | `~/Library/Application Support/AppleMusicDRP` |
| Windows | `%LOCALAPPDATA%\AppleMusicDRP` |

Inside: `node/` (private Node.js), `tools/` (pnpm), `git/` (Windows, only if needed), `vencord/`
(the Vencord git clone the client loads) and `state.json` (what was installed where).

### Checking it on a real machine

CI builds and dry-runs the installer on Linux, macOS and Windows, but it has no Apple Music account
and no Discord login. Before calling a platform done, check by hand, once with **Vesktop** and once
with the **official Discord app**:

- [ ] Install with the one-liner for that OS; it finishes with "Done."
- [ ] Restart the client: your other enabled Vencord plugins and their settings are unchanged.
- [ ] Enable AppleMusicDRP. Play a track: the Listening card shows on your profile and the player
      shows above the account panel; play/pause and skip work.
- [ ] Play a radio station: the player shows station tiles instead of skip buttons, and a tile
      switches station.
- [ ] Settings → Vencord → Updater → "Check for updates" works, and AppleMusicDRP is still there after
      an update and restart.
- [ ] Run the installer again: it updates without asking anything.
- [ ] Run it with `--uninstall`: after a restart the client is exactly as before.

### Manual install

If you already build Vencord yourself and want to do it by hand: copy `appleMusicDRP.desktop` into
your checkout's `src/userplugins/`, then `pnpm build` (and `pnpm inject` for the official Discord app).

## Developing

`dev/smtc.ps1` is the source of truth for the PowerShell helper. After editing it, re-embed it:

```powershell
node dev/gen-script.mjs
```

Then check everything still holds. These all run against whatever is actually playing, so start
Apple Music first:

```powershell
node dev/test-native.mjs     # the real native.ts, end to end, with assertions
node dev/test-protocol.mjs   # get/sources/cmd, bad regex, bad JSON, clean exit
node dev/test-embed.mjs      # embedded copy is byte-identical to smtc.ps1, and runs
node dev/test-match.mjs      # iTunes lookup picks the right song
node dev/test-bundle.mjs     # pull the script back out of Vencord's built bundle and run it
node dev/test-patch.mjs      # panel patch nests correctly with SpotifyControls
node dev/test-stations.mjs   # every default station's artwork still resolves
node dev/harness.mjs 5 2000  # poll the live session 5 times, 2s apart
node dev/sources.mjs         # what media sources does Windows see right now?
node dev/gen-script.mjs --check   # smtcScript.ts is in sync with smtc.ps1
```

`test-protocol.mjs` briefly toggles playback to prove commands are honoured, then restores the
state it found.

`dev/test-native.mjs` is the important one — it bundles the real `native.ts` (stubbing only the two
Vencord/Electron imports) and asserts on the `TrackData` it produces. `dev/harness.mjs` is the
quickest way to just *see* what Windows reports for the current track, without rebuilding Discord.

Both `test-native.mjs` and `test-bundle.mjs` take an optional path to your Vencord folder; they
default to `../Vencord`.

## Troubleshooting

**Nothing shows up.** Open the plugin's settings and press **Show detected media sources**. If Apple
Music isn't listed, Windows itself isn't seeing it — check that its controls appear in the volume
flyout. If it *is* listed but presence is empty, check Discord's console (`Ctrl+Shift+I`) for
`[AppleMusicDRP]`.

**Wrong artwork or wrong song.** Artwork comes from an iTunes Search API lookup by name, so an obscure
or regionally-unavailable track can miss. Live radio reports no duration, so it gets no seek bar; an
on-demand replay of a past show generally does report one and keeps the bar.

**Presence lingers after pausing.** That's the default — pausing clears the activity. Turn on
*Keep showing the activity while playback is paused* if you'd rather it stay.

## Credits

The activity-building code and settings are adapted from Vencord's macOS
`AppleMusicRichPresence` by [RyanCaoDev](https://github.com/ryancaodev), GPL-3.0-or-later.
