# AppleMusicDRP: multiplatform plugin and one-command installer

Date: 2026-11-27
Repos: `zyoNoob/AppleMusicDRP` (most of the work), `zyoNoob/setup` (small hook-up)

## Intent

AppleMusicDRP is a Vencord userplugin that shows Apple Music as a Discord
"Listening" activity and puts a player (artwork, play/pause, skip, radio
station tiles) above the account panel. Today it works on Windows (reads the
Windows media session through a PowerShell helper) and macOS (queries Music.app
or iTunes through `osascript`/JXA). On Linux it is hidden and does nothing.

The owner now uses Linux with Sidra (an Electron Apple Music client that
publishes playback over MPRIS) and Vesktop. They want the same plugin on all
three platforms, and they want installing it to stop being a manual job.
Previously it was added by hand into a Vencord checkout. Other people use the
plugin too: some on the official Discord app, some on Vesktop. Both must work.

Why not a native Apple Music TUI instead: every full-length Apple Music track
outside Apple hardware is Widevine-protected, so playback needs a Chromium-based
engine. Sidra is that engine; this project makes the plugin read it.

## Goals

1. **Linux support**: with Sidra playing, Vesktop or Discord on Linux shows the
   same presence card and the same player panel as on Windows, including the
   radio-station treatment.
2. **Rename** the plugin to `AppleMusicDRP` everywhere (plugin name, folder,
   native helper key, log prefix, RPC socket id, docs). Losing users' saved
   settings for the old name is accepted.
3. **One-command installer** per OS that:
   - installs every dependency it needs itself,
   - fetches Vencord, adds the plugin, builds it,
   - wires the build into Vesktop and/or the official Discord app,
   - keeps Vencord's own automatic updates working (see "Staying updated"),
   - acts as a repair/update tool when run again,
   - can uninstall what it did.
4. **Setup repo integration**: on Linux desktop installs, `setup.sh` runs the
   installer for the Discord client chosen during setup, and `update.sh` reruns
   it to rebuild.

## Non-goals

- Linux players other than Sidra (no browser tabs, no generic MPRIS players).
- Seeking from the player's progress bar (it stays read-only on every platform
  in v1; Sidra does support MPRIS seeking, so this is a noted follow-up).
- Changing anything about Windows or macOS behaviour beyond the rename.
- Discord application/branding changes: keep the existing Discord application
  id (shared with Vencord's macOS plugin).

## Anti-goals (failure even if it "works")

- Breaking the Windows or macOS paths.
- The installer requiring admin rights or changing system packages, except
  where the target itself demands it (see the Linux `.deb` Discord case).
- **Modifying an existing Vencord setup.** The owner's rule: the plugin is an
  *addition*, never a modification. Other userplugins, the user's own Vencord
  checkout and version, their Vencord settings, and whatever their client was
  loading before must all survive install, update and uninstall. See
  "Existing installs" below.
- Showing two "Listening to Apple Music" activities on Linux (Sidra has its own
  Discord presence).

## Current state of the code

All OS-specific code sits behind one seam:

- `appleMusicWindows.desktop/native.ts` (Electron main process)
  - `sendRequest(request)` takes `{ op: "get" | "sources" | "cmd", command? }`
    and returns a `RawSession`-shaped object (`found`, `sourceAppId`, `status`,
    `title`, `artist`, `albumTitle`, `duration`, `position`, `sources`,
    `controls`), or `null`.
  - Windows: a long-lived PowerShell 5.1 helper (`smtcScript.ts`, generated
    from `dev/smtc.ps1`) answering line-delimited JSON requests.
  - macOS: one `osascript -l JavaScript` run per request (`MAC_GET_SCRIPT`,
    `MAC_SOURCES_SCRIPT`, `macCmdScript`). Streams are detected by a missing or
    zero duration, which turns off next/previous.
  - It currently returns `null` early on any platform other than `win32` and
    `darwin`.
  - Everything downstream (`normaliseSession`, iTunes Search matching, caches,
    station artwork, `openAppleMusicUrl`) is platform-neutral.
- `appleMusicWindows.desktop/index.tsx`
  - Plugin definition `name: "AppleMusicWindowsRichPresence"`,
    `hidden: !IS_WINDOWS && !IS_MAC`.
  - `Native = VencordNative.pluginHelpers.AppleMusicWindowsRichPresence`.
  - Windows-only settings (`hidden: !IS_WINDOWS`): track the Store app, track
    iTunes for Windows, extra-sources regex.
  - About/help text and the `DetectedSources` diagnostic branch on `IS_MAC`.
- `dev/` holds Windows/macOS harnesses and tests (`harness.mjs`,
  `test-native.mjs`, `test-protocol.mjs`, etc.).

## Decided by the owner

- Linux support targets **Sidra only**, through MPRIS.
- Plugin name is **`AppleMusicDRP`**.
- Installer: **one command per machine**, it lives in the AppleMusicDRP repo,
  and it **sets up all its dependencies and builds the plugin**.
- It must work for **both Vesktop and the official Discord app**.
- `setup.sh` / `update.sh` in the setup repo call it on Linux.
- **Full compatibility with existing setups: the plugin is an addition, not a
  modification.** If someone already runs their own Vencord build, the plugin
  goes into that build; nothing they had is replaced or lost.

## Design

### Part 1: Linux backend (plugin)

Add a third branch in `sendRequest()` for `process.platform === "linux"`.

**Talking to Sidra (my call):** spawn `busctl --user --json=short` (ships with
systemd, prints JSON, so no npm dependency and no `playerctl` install). Vencord
userplugins cannot easily bring their own `node_modules`, which rules out a
D-Bus library.

- Bus name: `org.mpris.MediaPlayer2.sidra`, object path `/org/mpris/MediaPlayer2`.
- `get`: `org.freedesktop.DBus.Properties.GetAll` on
  `org.mpris.MediaPlayer2.Player`. Map:
  - `PlaybackStatus` → `status` (`Playing` / `Paused`; `Stopped` or no
    track → `found: false`)
  - `Metadata["xesam:title"]` → `title`
  - `Metadata["xesam:artist"]` (string array) → `artist` (join with `, `)
  - `Metadata["xesam:album"]` → `albumTitle`
  - `Metadata["mpris:length"]` (microseconds) → `duration` (seconds)
  - `Position` (microseconds) → `position` (seconds)
  - `mpris:trackid` equal to `/org/mpris/MediaPlayer2/TrackList/NoTrack`
    → `found: false`
  - `sourceAppId`: `"org.mpris.MediaPlayer2.sidra"`
- `cmd`: call `org.mpris.MediaPlayer2.Player.PlayPause` / `Play` / `Pause` /
  `Next` / `Previous`.
- `sources`: `org.freedesktop.DBus.ListNames`, return names starting
  `org.mpris.MediaPlayer2.` (diagnostic only; only Sidra is ever tracked).
- If `busctl` is missing or Sidra is not on the bus, return `found: false`
  rather than throwing, and let the existing failure/cooldown logic handle
  repeated errors.

**Radio detection (my call, verify live):** Sidra always advertises
`CanGoNext`/`CanGoPrevious = true`, even on a station, so the Windows approach
(skip buttons greyed out) does not work. Treat a track with no `mpris:length`
as a stream, like the macOS branch: `duration: 0`, `controls.next/previous =
false`. The builder must confirm against a live Sidra radio station; if
stations do report a length, find another signal. Note: `xesam:url` is *not*
a usable signal (current Sidra sets it per radio song), and Sidra's internal
`playParams.kind === "radioStation"` is not exposed over MPRIS.

**Linux UI text (index.tsx):**
- About text: reads what Sidra reports over MPRIS, then looks the track up on
  the iTunes Search API.
- Help text: make sure Sidra is running and playing, and **leave Sidra's own
  Discord presence off** (its default) in Sidra's Settings to avoid a duplicate
  activity.
- `DetectedSources` shows whether `org.mpris.MediaPlayer2.sidra` is on the bus.
- No Linux-specific settings in v1 (Sidra only, nothing to choose).

**Station links on Linux (my call):** `stations.ts` rewrites station links to
`music://`, which Sidra does not register, so the tiles would do nothing. On
Linux, open station and "Browse stations" links through Sidra's MPRIS
`OpenUri` with the `https://music.apple.com/...` URL. If that turns out not to
switch stations, fall back to `itms://` (already on the plugin's URL
allowlist), which Sidra registers.

### Part 2: Rename

- Folder `appleMusicWindows.desktop/` → `appleMusicDRP.desktop/` (my call).
- `name: "AppleMusicDRP"`, `VencordNative.pluginHelpers.AppleMusicDRP`,
  `LOG_PREFIX = "[AppleMusicDRP]"`, RPC `socketId: "AppleMusicDRP"`.
- Description: "Discord rich presence & player controls for Apple Music on
  Windows, macOS and Linux."
- `hidden` flag removed (or limited to unsupported platforms, if any remain).
- Update both READMEs, the layout section, and any `dev/` script that hardcodes
  the old folder or plugin name (`test-bundle.mjs` pulls the script out of
  Vencord's build by name, `test-patch.mjs`, etc.).

### Part 3: Installer

**Shape (my call):** two tiny bootstrap scripts plus one shared Node core.
The core cannot be the entry point because Node itself is one of the
dependencies.

- `install.sh` (Linux, macOS) and `install.ps1` (Windows). Each:
  1. Works out the data directory (below).
  2. Downloads an official Node.js LTS build (>= 22, Vencord's
     `engines.node`) into `<data>/node`, verifying it against Node's published
     `SHASUMS256.txt`. Reuses it on later runs unless a newer LTS is wanted.
  3. Makes sure `git` is available (needed so Vencord's own updater works):
     - Linux: use the system `git`; if missing, stop with the distro's
       one-line install command (the installer does not change system
       packages itself).
     - macOS: use the system `git`; if it is only Apple's stub, stop and tell
       the user to run `xcode-select --install`.
     - Windows: use `git` from PATH if present, else download MinGit (Git for
       Windows' portable build) into `<data>/git`, verified against the
       release asset's published SHA-256.
  4. Gets the AppleMusicDRP source. If run from a checkout, use that checkout.
     If run piped from the web, download the repo archive for `main`.
  5. Runs the core with the private Node, passing through all arguments.
- One-liners for the README:
  - `curl -fsSL https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.sh | sh`
  - `irm https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.ps1 | iex`
  - The builder decides how arguments reach the PowerShell one-liner (for
    example a scriptblock form or environment variables).

**Data directory (my call):**
- Linux: `${XDG_DATA_HOME:-$HOME/.local/share}/AppleMusicDRP`
- macOS: `~/Library/Application Support/AppleMusicDRP`
- Windows: `%LOCALAPPDATA%\AppleMusicDRP`
- Contents: `node/`, `git/` (Windows only, when MinGit was needed),
  `vencord/` (the private Vencord git clone), and `state.json` (which targets were installed, Vencord version used, for
  updates and uninstall).

**Core steps (`install.mjs` or similar):**
1. **pnpm:** Vencord pins `packageManager: pnpm@<version>` in its
   `package.json`. Node 25+ no longer ships Corepack, so install that exact
   pnpm version into the private Node prefix (for example with the private
   `npm`). Use whatever version Vencord's `package.json` names.
2. **Vencord source:** `git clone https://github.com/Vendicated/Vencord.git`
   into `<data>/vencord` on the `main` branch, or `git pull --ff-only` if it
   exists. A real clone is what lets Vencord's built-in updater keep working
   (see "Staying updated"). Option to pin a tag or commit (`--vencord-ref`);
   a pinned clone is detached, so Vencord's updater cannot move it and the
   installer says so.
3. **Plugin:** copy (not link: links need extra rights on Windows) the plugin
   folder into `<data>/vencord/src/userplugins/appleMusicDRP.desktop/`,
   replacing any previous copy.
4. **Build:** `pnpm install --frozen-lockfile` then `pnpm build` in the
   Vencord directory. The normal build emits both the files Discord uses
   (`patcher.js`, `renderer.js`, `preload.js`) and the files Vesktop uses
   (`vencordDesktopMain.js`, `vencordDesktopPreload.js`,
   `vencordDesktopRenderer.js`, `vencordDesktopRenderer.css`) into `dist/`.
5. **Wire up targets** (below).
6. Write `state.json`, print what was done.

**Targets:**
- Detect installed clients: Vesktop, Discord Stable, PTB, Canary.
  - Exactly one found: use it.
  - Several: ask which (multi-select allowed).
  - `--target vesktop|stable|ptb|canary` (repeatable) skips the question;
    `--yes` for non-interactive runs.
- **Vesktop:** set `"vencordDir": "<data>/vencord/dist"` in Vesktop's
  `state.json` (not `settings.json`; verified in Vesktop 1.7.0's bundle, where
  `vencordDir` lives in the "Vesktop state" store). Paths: Linux
  `~/.config/vesktop/`, macOS `~/Library/Application Support/vesktop/`,
  Windows `%APPDATA%\vesktop\`. Create the file if missing; merge, don't
  overwrite other keys. Vesktop rewrites this file when it quits, so Vesktop must be closed first: ask to
  close it, or tell the user and stop. Only done when the target currently
  runs stock or no Vencord (see "Existing installs"). Vencord's own settings and other plugins' settings live in Vesktop's data
  dir, not in the Vencord build, so they carry over.
- **Official Discord:** use Vencord's installer CLI the way Vencord's own
  `pnpm inject` does (`scripts/runInstaller.mjs`): it downloads
  `VencordInstallerCli` from `Vencord/Installer` releases and runs it with
  `VENCORD_USER_DATA_DIR=<vencord dir>` and `VENCORD_DEV_INSTALL=1`, so the
  injected Discord loads the private build. Pass the branch/location flags so
  it runs non-interactively. Notes:
  - If a Discord update ever drops the injection, rerunning the installer
    repairs it; say so in the output and README.
  - On Linux, the `.deb` Discord lives in `/usr/share/discord`, so injection
    needs `sudo`. That is the one allowed privilege escalation.
- **Flatpak Vesktop / Flatpak Discord on Linux (my call): not supported in
  v1.** The plugin spawns `busctl` and talks to the session bus, which a
  Flatpak sandbox blocks by default, and the private build lives outside the
  sandbox. Detect it and print a clear message instead of half-installing.
- `--uninstall` and updates follow "Existing installs" below.

### Existing installs: addition, never modification

Userplugins only exist in Vencord source builds, so anyone who added the old
plugin by hand already runs their own build, possibly with other userplugins.
For each target, the core first works out what that client loads today and
records it in `state.json` before touching anything:

| What the target runs now | Install | Update (rerun) | Uninstall |
| --- | --- | --- | --- |
| **The user's own Vencord source checkout** (Vesktop `vencordDir` points at `<checkout>/dist`, or Discord is injected with a dev install pointing at `<checkout>/dist`) | Copy the plugin into `<checkout>/src/userplugins/appleMusicDRP.desktop/` and rebuild *that* checkout (using the private Node/pnpm). Do not fetch or change their Vencord source, version, other plugins, or which build the client loads. | Recopy the plugin, rebuild their checkout. | Remove only `appleMusicDRP.desktop/` from their checkout and rebuild. |
| **Stock Vencord** (Vesktop's bundled Vencord, or Discord injected by the official Vencord installer) | Build the private Vencord (upstream plus this plugin; match the version they run if it can be determined, else latest) and point the client at it. | Refetch Vencord, recopy, rebuild. | Put back exactly what was there: delete `vencordDir` for Vesktop; re-inject stock Vencord for Discord. |
| **No Vencord** (plain official Discord) | Inject the private build. | As above. | Uninject, leaving plain Discord. |
| **Another client mod** (Equicord, BetterDiscord, anything unrecognised) | Change nothing; print what was found and stop for that target. | n/a | n/a |

Other rules:
- Old copies of the plugin (`appleMusicWindows.desktop` or a folder declaring
  `AppleMusicWindowsRichPresence`) found in a user's checkout are **reported,
  not deleted**. Two copies would both load, so tell the user to remove the old
  one, and don't build until they confirm or pass a flag.
- If a rebuild of the user's own checkout fails (for example an old or dirty
  checkout), leave the previous `dist/` in place, report the error, and change
  nothing else.
- Vencord settings (enabled plugins, plugin settings) live in the client's data
  directory, not in the build, so switching between stock and private builds
  keeps them. The builder confirms this holds for Discord as well as Vesktop.
- The private build must keep updating itself exactly like stock Vencord;
  see "Staying updated".
- How to read which build a Discord install is injected with (per OS) is left
  to the builder; the official Vencord installer's patch format is the place
  to look.

### Staying updated

Stock Vencord updates itself, which matters because Discord updates often
break client mods. Swapping a stock user onto the private build must not take
that away.

How Vencord updates a source build (`src/main/updater/git.ts`): it runs
`git fetch` / `git pull` in the checkout, then `node scripts/build/build.mjs`,
both found through the Discord/Vesktop process's `PATH`. With the
"Automatically update" setting (on by default) this happens on startup and the
user gets the usual "Vencord has been updated, restart" notice. Vencord's
`.gitignore` lists `src/userplugins`, so `git pull` never touches the copied
plugin, and the rebuild includes it.

So:
- The private Vencord is a git clone (Part 3, step 2).
- **`PATH` shim (plugin code, `native.ts`):** at module load, before anything
  else, prepend the installer's private tool directories to
  `process.env.PATH` when they exist: `<data>/node/bin` (Windows:
  `<data>\node`) and, on Windows, `<data>\git\cmd`. `<data>` is computed with
  the same per-OS rule as the installer. Plugin natives load at Vencord's main
  start, before the renderer asks the updater to run, so the updater finds the
  private `node` (>= 22) and `git`. Without this, a machine with no system
  Node, or an older one, could not apply updates.
- Vencord's updater does not reinstall `node_modules`. If an upstream change
  adds a dependency, its build fails and Vencord shows the error; rerunning
  the installer (which runs `pnpm install`) fixes it. Say so in the README and
  in the installer's final output.
- On Windows, Vencord's patcher already re-injects into new Discord versions
  after Discord's own updater runs, for dev builds as well as stock, so a
  Discord update does not drop the injection. Rerunning the installer remains
  the repair path if it ever does.
- Users on their own checkout keep whatever update setup they already had.

### Part 4: Setup repo hook-up (`zyoNoob/setup`)

- `setup.sh`, desktop only, after the Discord client is installed (the
  `install_discord_client` step): run the installer with
  `--target vesktop --yes` or `--target stable --yes` to match
  `DISCORD_CLIENT`. It brings its own Node, so it has no ordering dependency on
  nvm. On a fresh setup the client is not running yet, which satisfies the
  "Vesktop closed" rule.
- `update.sh`: rerun the installer non-interactively (it reuses `state.json`).
  If Vesktop is running, skip with a clear "close Vesktop and rerun" status
  rather than failing the whole update.
- Fetch the installer the same way the README one-liner does (pinned to
  `main`).

## Constraints and facts the builder can rely on

- Vencord: `engines.node >= 22`, `packageManager: pnpm@12.15.0` at the time of
  writing (read it from `package.json`, don't hardcode).
- Vencord build: `gitHash = process.env.VENCORD_HASH || git rev-parse`, and the
  git-remote plugin uses `process.env.VENCORD_REMOTE || git remote get-url
  origin` (both satisfied by the git clone).
- Vencord updater: `IS_STANDALONE` builds use the HTTP updater (downloads
  release files, which would drop userplugins); source builds use the git
  updater described above. `pnpm build` produces a source build.
- Vencord `pnpm inject` = `node scripts/runInstaller.mjs -- --install`;
  `uninject` = `... -- --uninstall`.
- Vesktop: the setting key is `vencordDir`, stored in `state.json`. Vesktop
  validates the folder and loads `vencordDesktopMain.js`,
  `vencordDesktopPreload.js`, `vencordDesktopRenderer.js` and
  `vencordDesktopRenderer.css` from it; Vencord's normal build emits all four
  into `dist/`.
- Sidra MPRIS: name `org.mpris.MediaPlayer2.sidra`; `Position` is readable but
  never in `PropertiesChanged` (poll it, which the plugin already does);
  `mpris:artUrl` becomes a local `file://` path after caching (not useful to
  Discord; the plugin keeps using iTunes artwork); `xesam:url` is set per
  radio song too, so it does not distinguish stations. Sidra registers only the
  `itms://` URL scheme (not `music://`) and implements MPRIS `OpenUri`. Its own
  Discord presence is off by default (`discord.enabled` defaults to false).
- The owner's Linux machine: native `.deb` Vesktop 1.7.0, Sidra from Wimpy's
  World APT repo, Node 26 under nvm (unrelated to the private Node).

## Testing (my calls; the owner did not decide these)

- **Linux, live:** install Sidra on the owner's machine through the setup
  repo's `install_sidra` path, then ask the owner to sign in to Apple Music
  before live checks. Confirm the radio rule against a real station there.
- **Linux, automated:** a small fake MPRIS service publishing
  `org.mpris.MediaPlayer2.sidra` on a private session bus, used by the
  `dev/` tests.
- **Windows and macOS:** GitHub Actions jobs on Windows, macOS and Linux runners
  that run the bootstrap from a clean state, build Vencord with the plugin, and
  run `--dry-run` for each target type. Real playback on those platforms is
  covered by a short manual checklist in the README for the owner and their
  friends to run.

## Left to the builder

- Exact `busctl` invocations and JSON parsing; whether to keep one helper
  process or spawn per request (per request is fine at the poll interval).
- How the bootstrap scripts pick the Node LTS version and archive format per
  OS/arch, and how they detect "run from a checkout".
- Prompting UX in the core (plain readline is fine).
- Tests: add Linux equivalents of the `dev/` harnesses (for example against a
  small fake MPRIS service, or live Sidra), and a dry-run mode for the
  installer (`--dry-run` printing every step). Windows and macOS changes are
  limited to the rename, so their existing harnesses should still pass with
  updated names.
- README structure for the new install instructions.

## Done means

- On Linux with Sidra playing, Vesktop shows the AppleMusicDRP presence card
  and player; play/pause/next/previous work; radio shows station tiles.
- The Windows and macOS code paths behave as before under the new name.
- `install.sh` / `install.ps1` take a machine with no Node and no pnpm (and,
  on Windows, no git) to a working plugin in Vesktop or Discord, and rerunning
  repairs/updates it.
- After install, Vencord's own updater (Settings → Vencord → Updater) can
  fetch and apply an update on a machine whose only Node is the private one,
  and the plugin is still present after the restart.
- On a machine that already runs its own Vencord checkout with other
  userplugins, install adds AppleMusicDRP to that checkout and every other
  plugin and setting still works; uninstall removes only AppleMusicDRP.
- `--uninstall` puts the client back exactly the way it was.
- `setup.sh` installs it for the chosen client on Linux desktop; `update.sh`
  rebuilds it.

## Follow-ups (not v1)

- Seekable progress bar on Linux via MPRIS `SetPosition`.
- Flatpak Vesktop/Discord support.
