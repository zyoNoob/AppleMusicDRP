# AppleMusicDRP Multiplatform + Installer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the plugin to AppleMusicDRP, add a Linux (Sidra/MPRIS) backend, and ship a one-command installer that adds the plugin to Vesktop or Discord on Windows, macOS and Linux without modifying anyone's existing setup, while keeping Vencord's own auto-updates working.

**Architecture:** The plugin keeps its single OS seam (`sendRequest()` in `native.ts`) and gains a `linux.ts` backend that shells out to `busctl --json=short`, plus a `toolPath.ts` PATH shim so Vencord's git updater finds the installer's private `node`/`git`. The installer is two bootstrap scripts (`install.sh`, `install.ps1`) that provision a private Node (and MinGit on Windows) and then run a dependency-free Node ESM core in `installer/`, split into small modules (args, paths, state, vencord, vesktop, discord, plan, cli). The setup repo calls the bootstrap from `setup.sh`/`update.sh`.

**Tech Stack:** TypeScript/TSX (Vencord userplugin, bundled by Vencord's esbuild), Node.js >= 22 ESM (`node:test`, no npm deps), POSIX sh, Windows PowerShell 5.1, Python 3 + GObject Introspection (`gi.repository.Gio`) for the fake MPRIS test service, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-27-multiplatform-design.md` (read it first; this plan argues from it).

## Global Constraints

- Plugin name `AppleMusicDRP`; folder `appleMusicDRP.desktop/`; native helper key `VencordNative.pluginHelpers.AppleMusicDRP`; `LOG_PREFIX = "[AppleMusicDRP]"`; RPC `socketId: "AppleMusicDRP"`.
- Plugin description: `Discord rich presence & player controls for Apple Music on Windows, macOS and Linux.`
- Keep Discord application id `1239490006054207550`.
- Linux tracks Sidra only: bus name `org.mpris.MediaPlayer2.sidra`, object path `/org/mpris/MediaPlayer2`, no-track id `/org/mpris/MediaPlayer2/TrackList/NoTrack`.
- Plugin code adds no npm dependencies; Linux talks to D-Bus only via `busctl --user --json=short`.
- Installer core: Node >= 22 (Vencord `engines.node`), no npm dependencies, ESM `.mjs`.
- pnpm version: read from Vencord `package.json` `packageManager` (`pnpm@<version>`); never hardcode.
- Private Vencord: `git clone https://github.com/Vendicated/Vencord.git`, branch `main`; never a source archive.
- Data dir: Linux `${XDG_DATA_HOME:-$HOME/.local/share}/AppleMusicDRP`; macOS `~/Library/Application Support/AppleMusicDRP`; Windows `%LOCALAPPDATA%\AppleMusicDRP`. Contents: `node/`, `git/` (Windows, only if MinGit was needed), `vencord/`, `state.json`.
- Vesktop's `vencordDir` lives in Vesktop's `state.json` (Linux `~/.config/vesktop/`, macOS `~/Library/Application Support/vesktop/`, Windows `%APPDATA%\vesktop\`); merge, never overwrite other keys.
- Never modify an existing setup: other userplugins, the user's own checkout/version, Vencord settings and whatever the client loaded before survive install, update and uninstall (spec table "Existing installs").
- The only allowed privilege escalation is `sudo` for injecting a Discord that lives in a root-owned directory on Linux.
- Flatpak Vesktop/Discord: detect and refuse with a clear message (v1).
- Seeking stays read-only on every platform (v1).

## Review Focus

1. **Sidra not running, or quitting mid-poll** → `busctl` fails; expected: `found: false`, no thrown error, one log line, existing failure cooldown applies. Test: Task 3 `sidra absent`.
2. **Sparse or odd metadata** (no album, empty or multi-entry artist array, zero/absent length, `Stopped`) → expected: no crash, sensible `RawSession`. Test: Task 2 cases.
3. **Vesktop `state.json` that is missing, has other keys, or is malformed JSON** → expected: create / merge preserving keys / refuse without writing. Test: Task 8.
4. **Paths with spaces, unicode or Windows backslashes** (user names, `require("C:\\Users\\Jane Doe\\...")` in a patched `app.asar`) → expected: detected and passed to child processes unmangled. Test: Task 9 `windows path in patched asar`, Task 7 `copyPlugin into path with spaces`.
5. **Build failure on an existing checkout** → expected: previous `dist/` restored byte-for-byte, nothing else changed, non-zero exit. Test: Task 7 `failed build restores dist`.

---

## File Structure

AppleMusicDRP repo (`/home/zyon/workspace/AppleMusicDRP`):

| Path | Responsibility |
| --- | --- |
| `appleMusicDRP.desktop/` | Renamed plugin folder (was `appleMusicWindows.desktop/`) |
| `appleMusicDRP.desktop/native.ts` | Modify: export request/session types, Linux branch, Linux URL routing, call PATH shim |
| `appleMusicDRP.desktop/linux.ts` | Create: MPRIS via `busctl` (parse + transport) |
| `appleMusicDRP.desktop/toolPath.ts` | Create: installer data dir rule + PATH shim |
| `appleMusicDRP.desktop/index.tsx` | Modify: rename, Linux text, unhide on Linux |
| `dev/lib/bundle.mjs` | Create: esbuild-bundle a plugin module with Vencord/Electron stubs |
| `dev/fake-mpris.py` | Create: fake Sidra MPRIS service for tests |
| `dev/test-names.mjs`, `dev/test-mpris-parse.mjs`, `dev/test-linux.mjs`, `dev/test-toolpath.mjs` | Create: tests |
| `dev/*.mjs` (existing) | Modify: renamed paths/names only |
| `install.sh`, `install.ps1` | Create: bootstrap (Node, git, source) then run core |
| `installer/cli.mjs` | Create: entry point, orchestration, exit codes |
| `installer/lib/args.mjs`, `paths.mjs`, `state.mjs`, `run.mjs`, `vencord.mjs`, `vesktop.mjs`, `discord.mjs`, `plan.mjs` | Create: one responsibility each (see tasks) |
| `installer/test/*.test.mjs` | Create: `node --test` suites |
| `.github/workflows/ci.yml` | Create: Linux tests + 3-OS bootstrap/build |
| `README.md`, `appleMusicDRP.desktop/README.md` | Modify: rename, Linux, install, updater, manual checklist |

Setup repo (`/home/zyon/workspace/setup`): `setup.sh`, `update.sh`, `README.md`.

**Dev prerequisite (used by every plugin test):** a Vencord checkout with dependencies at `./Vencord` (already gitignored). Tests take esbuild from it, as `dev/test-native.mjs` does today.

```bash
git clone --depth 1 https://github.com/Vendicated/Vencord.git Vencord
cd Vencord && npx -y "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")" install --frozen-lockfile && cd ..
```

`dev/lib/bundle.mjs` (Task 2) exports `bundleModule(relPath: string): Promise<object>`: bundles `appleMusicDRP.desktop/<relPath>` exactly like `dev/test-native.mjs` (same three stubs, `format: "esm"`, `platform: "node"`, `target: "node22"`) and imports the result. New plugin tests use it and the existing `check(name, ok, detail)` + exit-code style.

---

### Task 1: Rename to AppleMusicDRP

**Files:**
- Move: `appleMusicWindows.desktop/` → `appleMusicDRP.desktop/` (`git mv`)
- Modify: `appleMusicDRP.desktop/index.tsx:22,80,335-336,423`, `appleMusicDRP.desktop/native.ts:29`, every `dev/*.mjs` that names the old folder or plugin (`gen-script.mjs`, `test-derivation.mjs`, `test-embed.mjs`, `test-native.mjs`, `test-patch.mjs`, `test-bundle.mjs`), `README.md`, `appleMusicDRP.desktop/README.md` (titles/names only; content rewrite is in Tasks 5 and 11)
- Test: `dev/test-names.mjs`

**Interfaces:**
- Produces: plugin `name: "AppleMusicDRP"`, `Native = VencordNative.pluginHelpers.AppleMusicDRP`, folder `appleMusicDRP.desktop/` (all later tasks use these).

- [ ] **Step 1: Write `dev/test-names.mjs`**

Walks the repo (skipping `.git/`, `Vencord/`, `node_modules/`, `docs/`) and checks:
```js
check("old folder gone", !existsSync(join(ROOT, "appleMusicWindows.desktop")));
check("new folder exists", existsSync(join(ROOT, "appleMusicDRP.desktop", "index.tsx")));
check("no old identifiers", offenders.length === 0, offenders.join(", ")); // files containing /AppleMusicWindows|appleMusicWindows/
check("plugin name", /name:\s*"AppleMusicDRP"/.test(indexSrc));
check("native key", indexSrc.includes("VencordNative.pluginHelpers.AppleMusicDRP"));
check("socket id", indexSrc.includes('socketId: "AppleMusicDRP"'));
check("log prefix", nativeSrc.includes('const LOG_PREFIX = "[AppleMusicDRP]"'));
check("description", indexSrc.includes('"Discord rich presence & player controls for Apple Music on Windows, macOS and Linux."'));
```

- [ ] **Step 2: Run it, expect FAIL**

Run: `node dev/test-names.mjs`
Expected: FAIL on "old folder gone" and the identifier checks.

- [ ] **Step 3: Rename**

`git mv appleMusicWindows.desktop appleMusicDRP.desktop`, then replace every old identifier with the Global Constraints values. Description string: the exact copy above. Keep `hidden: !IS_WINDOWS && !IS_MAC` for now (Task 5 changes it).

- [ ] **Step 4: Run tests and the Vencord build, expect PASS**

Run: `node dev/test-names.mjs && node dev/test-derivation.mjs && node dev/test-embed.mjs`
Expected: all exit 0 (`test-embed` needs PowerShell; on Linux it is skipped by exit code 2 if `powershell.exe` is absent; skip it on Linux).
Run: `rm -rf Vencord/src/userplugins/appleMusicDRP.desktop && cp -r appleMusicDRP.desktop Vencord/src/userplugins/ && (cd Vencord && npx -y pnpm@<ver> build)`
Expected: build succeeds, `Vencord/dist/vencordDesktopMain.js` contains `AppleMusicDRP`.

- [ ] **Step 5: Commit**

```bash
git add -A appleMusicDRP.desktop appleMusicWindows.desktop dev README.md
git commit -m "refactor: rename plugin to AppleMusicDRP"
```

---

### Task 2: MPRIS parsing (pure)

**Files:**
- Create: `appleMusicDRP.desktop/linux.ts` (parsing half), `dev/lib/bundle.mjs`, `dev/test-mpris-parse.mjs`
- Modify: `appleMusicDRP.desktop/native.ts:186` (`export interface HelperRequest`), `native.ts:375` (`export interface RawSession`)

**Interfaces:**
- Consumes: `HelperRequest`, `RawSession`, `TrackControls` (types).
- Produces (in `linux.ts`):
  - `export const SIDRA_BUS = "org.mpris.MediaPlayer2.sidra"`, `MPRIS_PATH = "/org/mpris/MediaPlayer2"`, `NO_TRACK = "/org/mpris/MediaPlayer2/TrackList/NoTrack"`
  - `export interface BusVariant { type: string; data: unknown }`
  - `export function unwrapGetAll(stdout: string): Record<string, BusVariant>`: parses `{"type":"a{sv}","data":[{...}]}` and returns `data[0]`
  - `export function sessionFromMpris(props: Record<string, BusVariant>): RawSession`
  - `export function mprisNamesFrom(stdout: string): string[]`: parses a `ListNames` reply (`{"type":"as","data":[[...]]}`), returns names starting `org.mpris.MediaPlayer2.`
- Import the types into `linux.ts` with `import type { HelperRequest, RawSession } from "./native"` (type-only, so there is no runtime cycle).

- [ ] **Step 1: Write `dev/test-mpris-parse.mjs`**

Fixtures are literal busctl replies in the real shape (captured from a live player):
```js
const playing = JSON.stringify({ type: "a{sv}", data: [{
  PlaybackStatus: { type: "s", data: "Playing" },
  Position: { type: "x", data: 557907975 },
  CanGoNext: { type: "b", data: true }, CanGoPrevious: { type: "b", data: true },
  Metadata: { type: "a{sv}", data: {
    "mpris:trackid": { type: "o", data: "/org/mpris/MediaPlayer2/sidra/track/1" },
    "mpris:length": { type: "x", data: 769041000 },
    "xesam:title": { type: "s", data: "Stay" },
    "xesam:artist": { type: "as", data: ["The Kid LAROI", "Justin Bieber"] },
    "xesam:album": { type: "s", data: "F*CK LOVE 3" } } } }] });
const s = sessionFromMpris(unwrapGetAll(playing));
check("found", s.found === true);
check("source", s.sourceAppId === "org.mpris.MediaPlayer2.sidra");
check("status", s.status === "Playing");
check("title", s.title === "Stay");
check("artists joined", s.artist === "The Kid LAROI, Justin Bieber");
check("album", s.albumTitle === "F*CK LOVE 3");
check("duration seconds", s.duration === 769.041);
check("position seconds", Math.abs(s.position - 557.907975) < 1e-6);
check("controls track", s.controls.next && s.controls.previous && s.controls.playPause && !s.controls.play && s.controls.pause);
```
Plus cases, each its own `check`:
- `paused`: `status === "Paused"`, `controls.play === true`, `controls.pause === false`
- `stream (no mpris:length)`: `duration === 0`, `controls.next === false`, `controls.previous === false`
- `no track`: trackid `NO_TRACK` → `found === false`
- `stopped`: `PlaybackStatus "Stopped"` → `found === false`
- `sparse`: Metadata with only title (no artist/album/length) → `found === true`, `artist === ""`, `albumTitle === ""`
- `empty artist array`: `artist === ""`
- `list names`: `mprisNamesFrom('{"type":"as","data":[["org.freedesktop.DBus",":1.5","org.mpris.MediaPlayer2.sidra","org.mpris.MediaPlayer2.chromium.instance1"]]}')` deep-equals `["org.mpris.MediaPlayer2.sidra","org.mpris.MediaPlayer2.chromium.instance1"]`
- `garbage`: `unwrapGetAll("not json")` throws

- [ ] **Step 2: Run, expect FAIL**

Run: `node dev/test-mpris-parse.mjs`
Expected: FAIL (module/exports missing).

- [ ] **Step 3: Implement `dev/lib/bundle.mjs`, the two `export` keywords in `native.ts`, and the parsing half of `linux.ts`**

Microseconds to seconds is `/ 1e6`. A stream is a missing or non-positive `mpris:length` (the spec's radio rule). `controls`: `{ play: !isPlaying, pause: isPlaying, playPause: true, next: !isStream, previous: !isStream }`, which mirrors `MAC_GET_SCRIPT`.

- [ ] **Step 4: Run, expect PASS**

Run: `node dev/test-mpris-parse.mjs`
Expected: all checks pass, exit 0.

- [ ] **Step 5: Commit**

```bash
git add appleMusicDRP.desktop/linux.ts appleMusicDRP.desktop/native.ts dev/lib/bundle.mjs dev/test-mpris-parse.mjs
git commit -m "feat(linux): parse Sidra MPRIS properties from busctl JSON"
```

---

### Task 3: Linux transport + `sendRequest` branch + station links

**Files:**
- Modify: `appleMusicDRP.desktop/linux.ts` (transport half), `appleMusicDRP.desktop/native.ts` (`sendRequest` ~line 324, `openAppleMusicUrl` ~line 611)
- Create: `dev/fake-mpris.py`, `dev/test-linux.mjs`

**Interfaces:**
- Consumes: Task 2 exports.
- Produces (in `linux.ts`):
  - `export async function sendLinuxRequest(request: HelperRequest): Promise<RawSession | { found: boolean; delivered: boolean } | { ok: true; sources: string[] }>`. Same contracts as `sendMacRequest`. `get` → `GetAll`; `cmd` → `Player.PlayPause|Play|Pause|Next|Previous`; `sources` → `ListNames` filtered. `request.pattern` is ignored.
  - `export async function openUriInSidra(url: string): Promise<boolean>` → `org.mpris.MediaPlayer2.Player.OpenUri s <url>`; false on any failure.
- `dev/fake-mpris.py <state.json> <calls.log>`: owns `org.mpris.MediaPlayer2.sidra` on the session bus and serves `/org/mpris/MediaPlayer2` with interfaces `org.mpris.MediaPlayer2.Player` (properties `PlaybackStatus`, `Metadata`, `Position`, `CanGoNext`, `CanGoPrevious`, `CanPlay`, `CanPause`, `CanSeek`; methods `PlayPause`, `Play`, `Pause`, `Next`, `Previous`, `OpenUri(s)`). It appends `{"method": "...", "args": [...]}` JSON lines to `calls.log`. `PlayPause` toggles `PlaybackStatus`. It prints `ready` on stdout once the name is acquired. Use `gi.repository.Gio` + `GLib.MainLoop`.

- [ ] **Step 1: Write `dev/fake-mpris.py` and `dev/test-linux.mjs`**

`test-linux.mjs` exits 2 (skip) unless `process.platform === "linux"` and `DBUS_SESSION_BUS_ADDRESS` is set. It bundles `native.ts` via `bundleModule("native.ts")` and `linux.ts` via `bundleModule("linux.ts")`.
```js
// sidra absent (before the fake starts)
check("absent get", (await linux.sendLinuxRequest({ op: "get" }))?.found === false);
check("absent sources", Array.isArray(await native.listMediaSources(null)));
check("absent cmd", (await native.sendCommand(null, "", "next")) === false);
// start fake with the Task 2 "playing" fixture as state.json, wait for "ready"
const got = await linux.sendLinuxRequest({ op: "get" });
check("live get", got.found && got.title === "Stay" && got.status === "Playing");
check("sources lists sidra", (await native.listMediaSources(null)).includes("org.mpris.MediaPlayer2.sidra"));
check("cmd delivered", (await native.sendCommand(null, "", "playpause")) === true);
check("cmd reached fake", lastCall().method === "PlayPause");
check("state toggled", (await linux.sendLinuxRequest({ op: "get" })).status === "Paused");
check("station via OpenUri", (await native.openAppleMusicUrl(null, "music://music.apple.com/us/station/apple-music-hits/ra.1498155548")) === true);
check("OpenUri got https", lastCall().method === "OpenUri" && lastCall().args[0] === "https://music.apple.com/us/station/apple-music-hits/ra.1498155548");
check("non-apple url refused", (await native.openAppleMusicUrl(null, "https://evil.example/x")) === false);
```

- [ ] **Step 2: Run, expect FAIL**

Run: `dbus-run-session -- node dev/test-linux.mjs`
Expected: FAIL (`sendLinuxRequest` missing).

- [ ] **Step 3: Implement**

- `linux.ts` transport: `execFile("busctl", ["--user", "--json=short", "call", SIDRA_BUS, MPRIS_PATH, iface, method, ...sigAndArgs], { timeout: 6000 })`. Any spawn or call failure (missing `busctl`, name not on bus) → `{ found: false }` for `get`/`cmd` and `{ ok: true, sources: [] }` for `sources`. Rethrow nothing, so `sendRequest`'s existing counters and cooldown stay in charge.
- `native.ts` `sendRequest`: change the early return to `win32 | darwin | linux`. On `linux`, `return await sendLinuxRequest(request)` inside the existing try, mirroring the `darwin` branch.
- `native.ts` `openAppleMusicUrl`: after the existing protocol/host checks, on `linux` build `https://music.apple.com${parsed.pathname}${parsed.search}`. If `await openUriInSidra(httpsUrl)` succeeds, return true. Otherwise fall back to `shell.openExternal(httpsUrl.replace(/^https:/, "itms:"))`.

- [ ] **Step 4: Run, expect PASS**

Run: `dbus-run-session -- node dev/test-linux.mjs && node dev/test-mpris-parse.mjs`
Expected: all checks pass.

- [ ] **Step 5: Commit**

```bash
git add appleMusicDRP.desktop/linux.ts appleMusicDRP.desktop/native.ts dev/fake-mpris.py dev/test-linux.mjs
git commit -m "feat(linux): read and control Sidra over MPRIS"
```

---

### Task 4: PATH shim for Vencord's updater

**Files:**
- Create: `appleMusicDRP.desktop/toolPath.ts`, `installer/lib/paths.mjs` (only `dataDir` in this task), `dev/test-toolpath.mjs`
- Modify: `appleMusicDRP.desktop/native.ts` (first statement after imports: `prependToolPaths();`)

**Interfaces:**
- Produces (`toolPath.ts`):
  - `export function installerDataDir(platform: string, env: Record<string, string | undefined>, home: string): string`, using the Global Constraints rule (`win32` uses `env.LOCALAPPDATA`; `linux` uses `env.XDG_DATA_HOME` if non-empty)
  - `export function toolPathEntries(platform: string, dataDir: string): string[]` → linux/darwin `[<data>/node/bin]`; win32 `[<data>\node, <data>\git\cmd]`
  - `export function prependToolPaths(exists: (p: string) => boolean = existsSync): void`: prepends the entries that exist and are not already present to `process.env.PATH` (Windows: also `Path`), using `path.delimiter`
- Produces (`installer/lib/paths.mjs`): `export function dataDir({ platform, env, home })`, the same rule, used by every installer task.

- [ ] **Step 1: Write `dev/test-toolpath.mjs`**

```js
const cases = [
  ["linux", { XDG_DATA_HOME: "" }, "/home/a", "/home/a/.local/share/AppleMusicDRP"],
  ["linux", { XDG_DATA_HOME: "/x/data" }, "/home/a", "/x/data/AppleMusicDRP"],
  ["darwin", {}, "/Users/a", "/Users/a/Library/Application Support/AppleMusicDRP"],
  ["win32", { LOCALAPPDATA: "C:\\Users\\Jane Doe\\AppData\\Local" }, "C:\\Users\\Jane Doe", "C:\\Users\\Jane Doe\\AppData\\Local\\AppleMusicDRP"],
];
for (const [p, env, home, want] of cases) {
  check(`plugin ${p}`, tp.installerDataDir(p, env, home) === want);
  check(`installer ${p} agrees`, paths.dataDir({ platform: p, env, home }) === want);
}
check("win entries", JSON.stringify(tp.toolPathEntries("win32", "C:\\d")) === JSON.stringify(["C:\\d\\node", "C:\\d\\git\\cmd"]));
// prependToolPaths with fake exists: only existing dirs added, once, at the front
```
Use `path.posix`/`path.win32` per platform inside both implementations, so results don't depend on the host OS.

- [ ] **Step 2: Run, expect FAIL** — `node dev/test-toolpath.mjs` → FAIL (missing modules).

- [ ] **Step 3: Implement `toolPath.ts`, `installer/lib/paths.mjs#dataDir`, and the `prependToolPaths()` call in `native.ts`**

- [ ] **Step 4: Run, expect PASS** — `node dev/test-toolpath.mjs` → exit 0. Rerun the Task 1 Vencord build → succeeds.

- [ ] **Step 5: Commit**

```bash
git add appleMusicDRP.desktop/toolPath.ts appleMusicDRP.desktop/native.ts installer/lib/paths.mjs dev/test-toolpath.mjs
git commit -m "feat: let Vencord's updater find the installer's node and git"
```

---

### Task 5: Linux UI text and plugin README

**Files:**
- Modify: `appleMusicDRP.desktop/index.tsx` (import `IS_LINUX`; `hidden`; `settingsAboutComponent`; `DetectedSources` empty message), `appleMusicDRP.desktop/README.md`

**Interfaces:**
- Consumes: `IS_LINUX` from `@utils/constants`.

- [ ] **Step 1: Extend `dev/test-names.mjs` with the copy checks**

```js
check("unhidden on linux", /hidden:\s*!IS_WINDOWS && !IS_MAC && !IS_LINUX/.test(indexSrc));
check("linux about", indexSrc.includes("Reads what Sidra reports over MPRIS, then looks the track up on the iTunes Search API to get artwork and links. Nothing is sent anywhere except that public search request."));
check("linux help", indexSrc.includes("Not showing up? Make sure Sidra is running and playing, and leave Sidra's own Discord presence off in its Settings so you don't get two activities. This checks whether Sidra is on the session bus:"));
check("linux empty", indexSrc.includes("Sidra isn't on the session bus. Start Sidra and play something, then try again."));
```

- [ ] **Step 2: Run, expect FAIL** — `node dev/test-names.mjs` → the four new checks fail.

- [ ] **Step 3: Implement** — branch the three texts on `IS_LINUX` before the existing `IS_MAC` branch. The Windows-only settings stay `hidden: !IS_WINDOWS`. In the plugin README, add a "Linux (Sidra)" section covering what it reads, the radio rule, the duplicate-presence note and the `busctl` requirement.

- [ ] **Step 4: Run, expect PASS** — `node dev/test-names.mjs` → exit 0; Task 1 Vencord build succeeds.

- [ ] **Step 5: Manual check (owner's machine, once Sidra is installed and signed in)** — copy the plugin into a Vencord build, point Vesktop at it (Task 8's mechanism or Vesktop's UI), and play a track and then a radio station in Sidra. Expected: presence card and player for the track; station tiles and no skip buttons on the station. If the station shows skip buttons, record what `busctl --user --json=short call org.mpris.MediaPlayer2.sidra /org/mpris/MediaPlayer2 org.freedesktop.DBus.Properties GetAll s org.mpris.MediaPlayer2.Player` prints for it. Then adjust the stream rule in `sessionFromMpris`, add that reply as a Task 2 fixture, and re-run.

- [ ] **Step 6: Commit**

```bash
git add appleMusicDRP.desktop/index.tsx appleMusicDRP.desktop/README.md dev/test-names.mjs
git commit -m "feat(linux): enable the plugin on Linux with Sidra-specific help"
```

---

### Task 6: Installer args, state and command runner

**Files:**
- Create: `installer/lib/args.mjs`, `installer/lib/state.mjs`, `installer/lib/run.mjs`, `installer/test/args.test.mjs`, `installer/test/state.test.mjs`
- Modify: `installer/lib/paths.mjs` (add `vesktopStatePath`)

**Interfaces:**
- Produces:
  - `parseArgs(argv: string[]) → { targets: ("vesktop"|"stable"|"ptb"|"canary")[], yes: boolean, uninstall: boolean, dryRun: boolean, buildOnly: boolean, vencordRef: string|null, allowOldPlugin: boolean, help: boolean }`. Flags: `--target <t>` (repeatable), `--yes`, `--uninstall`, `--dry-run`, `--build-only`, `--vencord-ref <ref>`, `--allow-old-plugin`, `--help`. Unknown flag or bad target → throws `UsageError` (exported class).
  - `vesktopStatePath({ platform, env, home }) → string` (paths per Global Constraints; win32 uses `env.APPDATA`).
  - `readState(dataDir) → State | null`, `writeState(dataDir, state)` (atomic: write `state.json.tmp` then rename). `State = { version: 1, vencordRef: string|null, targets: Record<string, TargetState> }`, `TargetState = { client: "vesktop"|"discord", branch?: string, location?: string, mode: "checkout"|"private", checkoutDir?: string, previous: { kind: "stock"|"none"|"checkout", vencordDir?: string } }`.
  - `createRunner({ dryRun, log }) → { run(cmd: string, args: string[], opts?) : Promise<{ code: number, stdout: string }>, steps: string[] }`. Uses `spawn` with an args array (never a shell string), so paths with spaces survive. In dry-run it only records `cmd + args` in `steps` and resolves `{ code: 0, stdout: "" }`.
  - Exit codes (exported from `run.mjs` as `EXIT = { OK: 0, ERROR: 1, USAGE: 2, CLIENT_RUNNING: 3, REFUSED: 4 }`).

- [ ] **Step 1: Write the tests**

```js
test("targets repeatable", () => assert.deepEqual(parseArgs(["--target","vesktop","--target","stable"]).targets, ["vesktop","stable"]));
test("bad target", () => assert.throws(() => parseArgs(["--target","flatpak"]), UsageError));
test("unknown flag", () => assert.throws(() => parseArgs(["--nope"]), UsageError));
test("defaults", () => assert.deepEqual(parseArgs([]), { targets: [], yes: false, uninstall: false, dryRun: false, buildOnly: false, vencordRef: null, allowOldPlugin: false, help: false }));
test("vesktop state path win", () => assert.equal(vesktopStatePath({ platform: "win32", env: { APPDATA: "C:\\U\\A" }, home: "C:\\U" }), "C:\\U\\A\\vesktop\\state.json"));
test("state roundtrip", () => { writeState(tmp, s); assert.deepEqual(readState(tmp), s); });
test("missing state", () => assert.equal(readState(emptyTmp), null));
test("dry-run records, runs nothing", async () => { const r = createRunner({ dryRun: true, log(){} }); await r.run("rm", ["-rf", "/"]); assert.deepEqual(r.steps, ["rm -rf /"]); });
test("args with spaces", async () => { const r = createRunner({ dryRun: false, log(){} }); assert.equal((await r.run(process.execPath, ["-e", "process.stdout.write(process.argv[1])", "a b c"])).stdout, "a b c"); });
```

- [ ] **Step 2: Run, expect FAIL** — `node --test installer/test/` → FAIL.
- [ ] **Step 3: Implement the three modules + `vesktopStatePath`.**
- [ ] **Step 4: Run, expect PASS** — `node --test installer/test/` → all pass.
- [ ] **Step 5: Commit** — `git add installer && git commit -m "feat(installer): args, paths, state and runner"`

---

### Task 7: Vencord clone, plugin copy and safe build

**Files:**
- Create: `installer/lib/vencord.mjs`, `installer/test/vencord.test.mjs`

**Interfaces:**
- Consumes: `createRunner` (`run`).
- Produces:
  - `isVencordCheckout(dir) → boolean`: `package.json` with `name === "vencord"` and a `src/userplugins` (or `src`) dir
  - `ensureClone(dir, ref, run) → Promise<void>`: missing → `git clone https://github.com/Vendicated/Vencord.git <dir>`; present → `git -C <dir> fetch` then `git -C <dir> pull --ff-only` (or `checkout <ref>` when `ref`)
  - `pnpmVersion(checkoutDir) → string` from `packageManager`
  - `ensurePnpm(nodeDir, version, run) → Promise<string>`: installs `pnpm@<version>` with the private npm into `<nodeDir>` prefix unless already that version; returns the pnpm executable path
  - `copyPlugin(pluginSrc, checkoutDir) → string`: replaces `<checkout>/src/userplugins/appleMusicDRP.desktop/` and returns its path
  - `removePlugin(checkoutDir) → boolean`
  - `findOldPluginCopies(checkoutDir) → string[]`: folders in `src/userplugins` other than `appleMusicDRP.desktop` that are named `appleMusicWindows.desktop` or whose `index.tsx` declares `name: "AppleMusicWindowsRichPresence"` or `name: "AppleMusicDRP"`
  - `buildVencord(checkoutDir, pnpm, run) → Promise<void>`: backs up `dist/` (if any) to `dist.amdrp-backup/`, runs `pnpm install --frozen-lockfile` and `pnpm build`, removes the backup on success, and on failure restores the backup and rethrows

- [ ] **Step 1: Write the tests** (temp dirs; fake `run` that records calls and can be told to fail)

```js
test("checkout detection", ...)               // package.json name vencord → true; name equicord → false
test("clone when missing", ...)               // calls[0] deep-equals ["git", ["clone","https://github.com/Vendicated/Vencord.git", dir]]
test("pull when present", ...)                // ["git",["-C",dir,"fetch"]], ["git",["-C",dir,"pull","--ff-only"]]
test("pnpm version from packageManager", ...) // "pnpm@12.15.0" → "12.15.0"
test("copyPlugin into path with spaces", ...) // checkout at "<tmp>/My Vencord" gets the files; old copy replaced
test("old copies found", ...)                 // appleMusicWindows.desktop and a renamed folder declaring AppleMusicWindowsRichPresence → both listed
test("failed build restores dist", ...)       // dist/vencordDesktopMain.js "OLD"; run fails on "build" → file still "OLD", no backup dir left, rejects
test("successful build drops backup", ...)
```

- [ ] **Step 2: Run, expect FAIL** — `node --test installer/test/vencord.test.mjs`.
- [ ] **Step 3: Implement `vencord.mjs`.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(installer): clone, copy plugin and build Vencord safely"`

---

### Task 8: Vesktop target

**Files:**
- Create: `installer/lib/vesktop.mjs`, `installer/test/vesktop.test.mjs`

**Interfaces:**
- Consumes: `vesktopStatePath`, `isVencordCheckout`.
- Produces:
  - `detectVesktop({ platform, env, home, exists }) → { installed: boolean, flatpak: boolean, statePath: string }`. Installed means a known binary/app path exists or the state dir exists. Flatpak means `~/.var/app/dev.vencord.Vesktop` exists or `flatpak info dev.vencord.Vesktop` succeeds (Linux).
  - `readVencordDir(statePath) → string | null`: throws `MalformedStateError` on bad JSON
  - `setVencordDir(statePath, dir)` / `clearVencordDir(statePath)`: merge-write, creating the parent dir and file if missing
  - `classifyVesktop(vencordDir, privateDist) → { kind: "stock" } | { kind: "ours" } | { kind: "checkout", checkoutDir } | { kind: "other", dir }`: null → stock; equals `privateDist` → ours; parent is a Vencord checkout → checkout; else other
  - `isVesktopRunning(platform, run) → Promise<boolean>`: Linux/mac `pgrep -x vesktop` / `pgrep -x Vesktop`, Windows `tasklist /FI "IMAGENAME eq Vesktop.exe" /NH`

- [ ] **Step 1: Write the tests**

```js
test("set merges keys", ...)        // state.json {"firstLaunch":false,"windowBounds":{...}} → after set, both keys intact + vencordDir
test("set creates file", ...)       // no dir/file → created with only vencordDir
test("clear removes only key", ...)
test("malformed refuses", ...)      // "{oops" → readVencordDir throws MalformedStateError; setVencordDir throws and file unchanged
test("classify", ...)               // null→stock; privateDist→ours; "<tmp>/vc/dist" with vencord package.json→checkout(<tmp>/vc); "/x/equicord/dist"→other
test("flatpak detected", ...)
```

- [ ] **Step 2: Run, expect FAIL.** — **Step 3: Implement.** — **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(installer): Vesktop target"`

---

### Task 9: Discord target

**Files:**
- Create: `installer/lib/discord.mjs`, `installer/test/discord.test.mjs`

**Interfaces:**
- Consumes: `isVencordCheckout`, `run`.
- Produces:
  - `findDiscordInstalls({ platform, env, home, exists, readdir }) → Array<{ branch: "stable"|"ptb"|"canary", location: string, resourcesDir: string, flatpak: boolean, needsRoot: boolean }>`. Search the same places as Vencord's installer (`find_discord_{linux,darwin,windows}.go`). Linux: `/usr/share`, `/usr/lib64`, `/opt`, `~/.local/share`, `~/.dvm`, and the flatpak app dirs (flagged `flatpak`). macOS: `/Applications/Discord*.app/Contents/Resources`. Windows: `%LOCALAPPDATA%\Discord*\app-*\resources`, newest `app-*`. `needsRoot` is true when `resourcesDir` isn't writable by the current user.
  - `stockVencordDist({ platform, env, home }) → string`: the official installer's default (`os.UserConfigDir()/Vencord/dist`: Linux `${XDG_CONFIG_HOME:-~/.config}`, macOS `~/Library/Application Support`, Windows `%APPDATA%`)
  - `readInjection(resourcesDir) → { patched: false } | { patched: true, patcherPath: string } | { patched: true, other: true }`. Patched means `_app.asar` exists. The patcher path comes from the small `app.asar`: read it (only if < 64 KiB) as UTF-8 and match `require\(("(?:[^"\\]|\\.)*")\)`, then `JSON.parse` the captured string literal. A big or unmatched `app.asar`, or a BetterDiscord marker in `modules/discord_desktop_core*/discord_desktop_core/index.js`, means `{ other: true }`.
  - `classifyDiscord(injection, privateDist, stockDist) → { kind: "none" } | { kind: "stock" } | { kind: "ours" } | { kind: "checkout", checkoutDir } | { kind: "other" }`, from `dirname(patcherPath)`
  - `injectArgs({ vencordDir, location, uninstall }) → { cmd: string, args: string[], env: object }` → `node scripts/runInstaller.mjs -- --install|--uninstall --location <location>` with `cwd: vencordDir` and `env: { VENCORD_USER_DATA_DIR: vencordDir, VENCORD_DEV_INSTALL: "1" }`
  - `restoreStockArgs({ vencordDir, location })` → same script, `--install --location`, without either env var (the official default dir)
  - Callers wrap `needsRoot` installs as `sudo env VENCORD_USER_DATA_DIR=... VENCORD_DEV_INSTALL=1 node ...` (Linux only)

- [ ] **Step 1: Write the tests** (fixture trees in temp dirs; write tiny fake `app.asar` files containing `{"main":"index.js"}...require("<path>")`)

```js
test("not patched", ...)                        // no _app.asar → { patched: false } → classify none
test("stock injection", ...)                    // require("/home/a/.config/Vencord/dist/patcher.js") → stock
test("our injection", ...)                      // privateDist → ours
test("own checkout injection", ...)             // "<tmp>/vc/dist/patcher.js", vc has vencord package.json → checkout
test("windows path in patched asar", ...)       // require("C:\\Users\\Jane Doe\\AppData\\Roaming\\Vencord\\dist\\patcher.js") → patcherPath exact, stock on win32
test("equicord is other", ...)                  // dist parent package.json name "equicord" → other
test("betterdiscord is other", ...)
test("inject args", ...)                        // exact cmd/args/env, location with spaces kept as one arg
test("find linux deb needsRoot", ...)           // /usr/share/discord/resources not writable → needsRoot true
```

- [ ] **Step 2: Run, expect FAIL.** — **Step 3: Implement.** — **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `git commit -m "feat(installer): Discord target detection and injection"`

---

### Task 10: Plan + CLI orchestration

**Files:**
- Create: `installer/lib/plan.mjs`, `installer/cli.mjs`, `installer/test/plan.test.mjs`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `planInstall({ detected, options, state, privateDist }) → { actions: Action[], refusals: string[], needsClientClosed: string[] }`. `detected` is a list of `{ id: "vesktop"|"stable"|"ptb"|"canary", classification, flatpak, needsRoot, location? }`. Actions follow the spec's "Existing installs" table:
    - `checkout` → `copyPlugin(checkoutDir)`, `build(checkoutDir)`
    - `stock`/`none`/`ours` → `ensurePrivate`, `copyPlugin(private)`, `build(private)`, plus `setVencordDir` (Vesktop, unless already ours) or `inject` (Discord, unless already ours)
    - `other` or `flatpak` → a refusal naming the target and what was found
    - old plugin copies (from `findOldPluginCopies`) without `allowOldPlugin` → a refusal listing the paths, and no build for that checkout
    - `needsClientClosed` lists Vesktop targets whose `state.json` would be written
  - `planUninstall({ state }) → Action[]`: per target, `removePlugin` + `build` (checkout), or `clearVencordDir` (Vesktop, previous stock) / `uninject` (Discord, previous none) / `restoreStock` (Discord, previous stock), then `deleteDataDir`
  - `Action = { type: string, target?: string, dir?: string, location?: string }`
  - `cli.mjs main(argv) → Promise<number>`, in order:
    1. Parse args; `--help` prints usage → `EXIT.OK`. Without `--build-only`, detect targets. Several targets and no `--target`: prompt with readline unless `--yes`. With `--yes`, use every detected target that isn't refused.
    2. Plan, then print refusals.
    3. If `needsClientClosed` targets are running → print "Close Vesktop and rerun" → `EXIT.CLIENT_RUNNING`.
    4. Execute actions. Record the previous state in `state.json` before the first write per target.
    5. Print a summary, including the README note that rerunning repairs and updates and fixes a failed Vencord auto-update. With `--vencord-ref`, also say the clone is pinned, so Vencord's own updater cannot move it.
    6. Return `EXIT.REFUSED` if anything was refused and nothing else ran, `EXIT.ERROR` on failure, else `EXIT.OK`.
  - With no args and an existing `state.json`, it reuses `state.targets`.
  - Stock users always get the latest Vencord `main` (my call). The spec's "match the version they run" rule falls back to latest because neither Vesktop's bundled copy nor the official installer's files record a commit the clone could check out reliably.

- [ ] **Step 1: Write the plan tests** (pure; one per table row plus the rules)

```js
test("checkout: add only", ...)            // actions deep-equal [copyPlugin(checkout), build(checkout)]; no setVencordDir/inject
test("stock vesktop", ...)                 // ensurePrivate, copyPlugin(private), build(private), setVencordDir; needsClientClosed ["vesktop"]
test("already ours: no state write", ...)  // classification ours → no setVencordDir, needsClientClosed []
test("plain discord", ...)                 // ... inject(stable)
test("other mod refused", ...)             // refusals has 1, actions []
test("flatpak refused", ...)
test("old plugin blocks build", ...)       // refusal lists path; with allowOldPlugin → builds
test("uninstall restores", ...)            // previous stock vesktop → clearVencordDir; previous stock discord → restoreStock; previous none → uninject; checkout → removePlugin+build; last action deleteDataDir
test("rerun reuses state targets", ...)
```

- [ ] **Step 2: Run, expect FAIL.** — **Step 3: Implement `plan.mjs` and `cli.mjs`.** — **Step 4: Run, expect PASS** (`node --test installer/test/`).
- [ ] **Step 5: Dry-run smoke test on this machine**

Run: `node installer/cli.mjs --dry-run --target vesktop --yes`
Expected: exit 0. The printed steps include `git clone https://github.com/Vendicated/Vencord.git <data>/vencord`, a `pnpm install --frozen-lockfile`, a `pnpm build`, and `setVencordDir ~/.config/vesktop/state.json`. Nothing is written: `test ! -e ~/.local/share/AppleMusicDRP && grep -c vencordDir ~/.config/vesktop/state.json` prints `0`.

- [ ] **Step 6: Commit** — `git commit -m "feat(installer): plan and orchestrate install, update and uninstall"`

---

### Task 11: Bootstrap scripts and install docs

**Files:**
- Create: `install.sh`, `install.ps1`
- Modify: `README.md` (install section)

**Interfaces:**
- Consumes: `installer/cli.mjs` (`node installer/cli.mjs <args>`), exit codes.
- Produces: `install.sh [args]` / `install.ps1 [args]`, which pass every argument through and exit with the core's exit code. Env `AMDRP_SOURCE=<dir>` forces a local source (used by tests and `setup.sh` dev runs).
- Behaviour, both scripts:
  1. data dir (Global Constraints rule)
  2. Node:
     - `https://nodejs.org/dist/index.json` → newest entry with `lts !== false` and major >= 22
     - download the OS/arch archive (`linux-x64|linux-arm64` `.tar.xz`, `darwin-x64|darwin-arm64` `.tar.gz`, `win-x64|win-arm64` `.zip`) plus `SHASUMS256.txt` for that version; verify SHA-256; extract to `<data>/node`
     - skip all of this if `<data>/node` already has that version
  3. git:
     - Linux: `command -v git`, else print `Install git first (e.g. sudo apt install git) and rerun.` and exit 1
     - macOS: `git --version` fails or prints the CLT prompt → print `Run xcode-select --install, then rerun.` and exit 1
     - Windows: `Get-Command git`, else MinGit `-64-bit.zip` (or `-arm64.zip`) from the latest `git-for-windows/git` release; verify it against the asset's API `digest` (`sha256:...`) and extract to `<data>\git`
  4. source: if the script's own dir has `installer/cli.mjs`, use it; else download `https://github.com/zyoNoob/AppleMusicDRP/archive/refs/heads/main.tar.gz` (Windows: `.zip`) to a temp dir
  5. run `<data>/node/bin/node <src>/installer/cli.mjs "$@"` (Windows `& "<data>\node\node.exe" ... @args`) with `<data>/node/bin` (and `<data>\git\cmd`) prepended to PATH
- PowerShell one-liner arguments: `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.ps1))) --target vesktop`; document both this form and plain `irm ... | iex`.

- [ ] **Step 1: Verify on Linux with a real run against a throwaway data dir**

Run: `XDG_DATA_HOME=$(mktemp -d) AMDRP_SOURCE=$PWD sh install.sh --build-only`
Expected: Node downloads and its checksum verifies, Vencord clones and builds, exit 0, and `$XDG_DATA_HOME/AppleMusicDRP/vencord/dist/vencordDesktopMain.js` exists and contains `AppleMusicDRP`.
Run: same command again. Expected: no Node re-download (reuse message), `git pull`, rebuild, exit 0.
Run: `sh install.sh --nope`. Expected: exit 2 with usage.
- [ ] **Step 2: README install section**

Add the one-liners (sh; PowerShell, both forms) and a per-client explanation of what happens (from the spec table). Also cover: updates happen through Vencord's own updater, and rerunning repairs; uninstall; Flatpak not supported; closing Vesktop when asked.
- [ ] **Step 3: Commit** — `git add install.sh install.ps1 README.md && git commit -m "feat(installer): bootstrap scripts for Linux, macOS and Windows"`

---

### Task 12: CI and manual checklist

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `README.md` (manual test checklist)

- [ ] **Step 1: Write the workflow**
  - Job `linux-tests` (ubuntu-latest):
    - `apt-get install -y python3-gi gir1.2-glib-2.0 dbus`
    - Node 22
    - clone Vencord and `pnpm install` (dev prerequisite)
    - `node --test installer/test/`
    - `node dev/test-names.mjs`
    - `node dev/test-mpris-parse.mjs`
    - `node dev/test-toolpath.mjs`
    - `dbus-run-session -- node dev/test-linux.mjs`
  - Job `bootstrap` (matrix ubuntu-latest, macos-latest, windows-latest):
    - `sh install.sh --build-only`, or on Windows `powershell -File install.ps1 --build-only`, with `AMDRP_SOURCE` = workspace
    - assert `vencordDesktopMain.js` and `patcher.js` exist in `<data>/vencord/dist`
    - `node installer/cli.mjs --dry-run --target vesktop --yes`, which must exit 0 or 4 (refused when no client is found is acceptable)
    - On Windows, also run with git removed from PATH, to exercise MinGit
- [ ] **Step 2: Push a branch and watch the run** (pushing is outward-facing: confirm with the owner first). Expected: all jobs green.
- [ ] **Step 3: README manual checklist** for Windows and macOS. For each client (Vesktop, Discord): install with the one-liner; your other enabled Vencord plugins and their settings are unchanged; play a track → card and player; play a radio station → station tiles; Vencord Settings → Updater → "Check for updates" works; uninstall → client back to before.
- [ ] **Step 4: Commit** — `git commit -m "ci: test plugin and installer on Linux, macOS and Windows"`

---

### Task 13: Setup repo hook-up (`/home/zyon/workspace/setup`)

Run this task only after the AppleMusicDRP changes are on GitHub `main`, because `setup.sh` fetches the bootstrap from there. Pushing needs the owner's go-ahead.

**Files:**
- Modify: `setup.sh` (new helper after `install_sidra`; call it after `install_discord_client` in the desktop apps block), `update.sh` (new step before "Flatpak packages"), `README.md`

**Interfaces:**
- Consumes: `install.sh` flags and exit codes (`3` = client running).
- Produces (setup.sh): `install_applemusicdrp()`. It maps `DISCORD_CLIENT` `vesktop → --target vesktop` and `discord → --target stable`, then `run_silent sh -c 'curl -fsSL "$1" | sh -s -- --target "$2" --yes' -- "$AMDRP_INSTALL_URL" "$target"` and `print_status "install applemusicdrp"`. Define `AMDRP_INSTALL_URL="https://raw.githubusercontent.com/zyoNoob/AppleMusicDRP/main/install.sh"` next to the Sidra constants.
- update.sh:
  - skip with `print_status "update applemusicdrp" "skip (not installed)"` when `${XDG_DATA_HOME:-$HOME/.local/share}/AppleMusicDRP/state.json` is absent
  - otherwise rerun with `--yes`
  - exit code 3 → `print_status "update applemusicdrp" "skip (close Vesktop and rerun)"`

- [ ] **Step 1: Test both helpers with stubbed `curl`/`sh`**, the same way the Discord helpers were tested. Expected:
  - vesktop → `--target vesktop --yes`
  - discord → `--target stable --yes`
  - update with state → `--yes`; without state → skip; exit 3 → the close-Vesktop skip label
- [ ] **Step 2: `bash -n setup.sh && bash -n update.sh`** → exit 0.
- [ ] **Step 3: Real run on the owner's machine** (after the push, with Vesktop closed): `bash -c 'source <(sed -n "/^# AppleMusicDRP/,/^}/p" setup.sh); install_applemusicdrp'` with `DISCORD_CLIENT=vesktop`. Expected:
  - `~/.config/vesktop/state.json` has `vencordDir` = `~/.local/share/AppleMusicDRP/vencord/dist`
  - Vesktop starts with AppleMusicDRP in Settings → Plugins, and the Vencord plugins and settings that were enabled before are unchanged
  - with Sidra playing, the card and player appear
- [ ] **Step 4: README** — add a line under "Choosing the Discord client": AppleMusicDRP is installed into the chosen client, and `update.sh` keeps it current.
- [ ] **Step 5: Commit** (setup repo) — `git commit -m "feat(applemusicdrp): install the AppleMusicDRP plugin into the chosen Discord client"`

---

## Spec coverage map

| Spec item | Task |
| --- | --- |
| Rename everywhere | 1 |
| Linux backend: get/cmd/sources, radio rule, failure handling | 2, 3, 5 (live check) |
| Station links via `OpenUri`, `itms://` fallback | 3 |
| Linux UI text, duplicate-presence note | 5 |
| Staying updated: git clone + PATH shim | 4, 7 |
| Installer: deps (Node, pnpm, git/MinGit), source, build | 6, 7, 11 |
| Existing installs table, old copies, failed builds | 7, 8, 9, 10 |
| Vesktop `state.json` `vencordDir`, close-first rule | 8, 10 |
| Discord inject/uninject/restore, `sudo` case | 9, 10 |
| Flatpak refusal | 8, 9, 10 |
| Uninstall | 10 |
| Testing calls (live Linux, fake MPRIS, CI, manual checklist) | 3, 5, 12 |
| `setup.sh` / `update.sh` | 13 |
