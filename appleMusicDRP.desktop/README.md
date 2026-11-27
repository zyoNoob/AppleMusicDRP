# AppleMusicDRP

Discord rich presence and player controls for **Apple Music on Windows, macOS and Linux**.

The official [`appleMusic.desktop`](https://github.com/Vendicated/Vencord/tree/main/src/plugins/appleMusic.desktop)
plugin drives AppleScript against the macOS Music app, so it is macOS-only. This plugin gets the same
information on Windows from the **System Media Transport Controls** (SMTC) — the same source that powers
the media popup on the volume flyout — and then enriches it with artwork and links from the public
iTunes Search API.

## What it shows

- Track name, artist and album
- Album artwork and artist artwork
- A seek bar (elapsed / remaining), driven by the real playback position
- "Listen on Apple Music" and "View on SongLink" buttons
- Everything is customisable with the same format strings as the macOS plugin:
  `{name}`, `{artist}`, `{album}`

## Player controls

Optionally shows a small player above the account panel with **previous / play-pause / next**,
album art, and a progress bar — in the same spot as `SpotifyControls`. Everything about it is a
setting; nothing is forced on:

| Setting | Default | What it does |
| --- | --- | --- |
| Show player controls | on | The player itself. Off = presence only, exactly as before. |
| Only reveal buttons on hover | off | Buttons stay hidden until you hover the player. |
| Show album art | on | 40px artwork thumbnail. |
| Show progress bar | on | Elapsed / total. **Read-only** — see below. |

### Radio stations disable skipping

On an Apple Music **radio station**, the session reports `next` and `previous` as unavailable.
That is Apple's licensing, not a bug — you cannot skip a station from anywhere, including the Apple
Music app itself. Play/pause still works.

Whether a station has a timeline seems to depend on what you are playing. Live radio reported no
duration in every session sampled, so it gets no progress bar; an on-demand replay of a past show
reported a real one (a captured Apple Music 1 takeover ran to 63:13) and does get a bar. That is an
observation from a handful of sessions rather than a documented rule, which is exactly why the bar
follows the duration the session reports instead of assuming either way - as do the buttons, which
come from the advertised `controls` flags.

Rather than leave two dead buttons, the player swaps them for a short note and a row of station
tiles that switch station instead. Those work because Apple Music registers the `music:` URL scheme,
so an `https://music.apple.com/...` link rewritten to `music://...` opens in the app.

Station logos are resolved at runtime from each station page's `og:image`, not hardcoded, so they
survive Apple changing artwork and a dead station degrades to a plain text button. The **station
ids** are the one genuinely rot-prone part of this plugin: Apple retires and renumbers stations.
`node dev/test-stations.mjs` resolves artwork for every default and fails loudly when one breaks.
Override the list entirely with the `customStationLinks` setting (`Name=URL` pairs separated by
semicolons — paste a station's share link).

The station name itself is **not available**. SMTC exposes the currently playing track, not the
station identity, so it cannot be shown in the activity card.

### What Apple Music actually supports

Each command was tested against the running app rather than trusted, which matters because
**`Try*Async` returns `true` even when the command is silently ignored**:

| Control | Advertised | Actually works |
| --- | --- | --- |
| Play / pause | yes | yes |
| Next / previous | yes | yes |
| **Seek** | no | **no** — returns `true`, position never moves |
| Shuffle / repeat | no | no — returns `true`, ignored |

So there is no draggable seek bar, unlike `SpotifyControls`. The progress bar is presentational.
The buttons disable themselves from the session's advertised `controls` flags, which did turn out
to be truthful — seek is advertised as unavailable and is genuinely unavailable.

## Supported players

| Source | Media session id | Default |
| --- | --- | --- |
| Apple Music (Microsoft Store app) | `AppleInc.AppleMusicWin_…!App` | on |
| iTunes for Windows | `iTunes.exe` | on |
| Anything else (advanced) | your own regex | off |

The **Advanced** source setting takes a regex matched against the media session's app id. It is off by
default on purpose: pointing it at a browser (`msedge.exe`, `chrome.exe`) will pick up *any* media that
browser plays, so a YouTube video would get reported as Apple Music.

The plugin's settings panel has a **Show detected media sources** button that lists what Windows can
currently see — start here if nothing is showing up.

On **macOS** it reads the Music app (or iTunes on older macOS) through `osascript`.

## Linux (Sidra)

On Linux the plugin follows [Sidra](https://github.com/wimpysworld/sidra), an Apple Music client that
publishes its playback over MPRIS as `org.mpris.MediaPlayer2.sidra`. No other Linux player is tracked.

- **How it reads it:** `busctl --user --json=short` (part of systemd), so there is nothing extra to
  install. Without `busctl` the plugin logs one error and backs off.
- **Radio stations:** Sidra reports next/previous as available even on a station, so the plugin treats
  a track with **no length** as a station, the same rule as on macOS. Stations get the station tiles
  instead of skip buttons.
- **Station links** open in Sidra through MPRIS `OpenUri`; if that fails they fall back to an `itms://`
  link, the scheme Sidra registers (it does not handle `music://`).
- **Only one activity:** Sidra has its own Discord presence, off by default. Leave it off, or you get two
  "Listening to Apple Music" activities.
- **Not showing up?** Make sure Sidra is running and playing, then use **Show detected media sources**:
  it lists the MPRIS players on your session bus, and Sidra should be among them.
- **Flatpak Vesktop/Discord** are not supported: the sandbox blocks the session bus calls.

## How it works

`native.ts` runs in Discord's main process and keeps a single long-lived `powershell.exe` child alive.
The child ([`dev/smtc.ps1`](../dev/smtc.ps1), embedded into the bundle as `smtcScript.ts`) reads one
JSON request line and answers with one line of JSON:

```
{"op":"get","pattern":"<regex>"}                     -> session snapshot + control flags
{"op":"sources"}                                     -> every media source Windows sees
{"op":"cmd","pattern":"<regex>","command":"next"}    -> transport command
```

The player subscribes to the same polled snapshot the presence uses, so enabling it does not double
the polling. After a button press it requests one extra refresh so the play/pause icon doesn't sit
stale until the next tick.

A few things worth knowing:

- **Windows PowerShell 5.1 is required**, not PowerShell 7. `pwsh` cannot resolve the `[Windows.*]`
  WinRT types without extra SDK assemblies, so the plugin invokes `powershell.exe` by absolute path.
- **The process is long-lived on purpose.** Spawning PowerShell per poll costs ~260 ms; the persistent
  host answers in 2–60 ms. It exits by itself when its stdin closes, so it cannot outlive Discord.
- **The script is written to a temp file rather than passed as `-EncodedCommand`**, so that it stays
  auditable and doesn't look like the base64-blob pattern that antivirus and EDR tools flag.

### Two quirks this plugin works around

**Apple Music packs two fields into one.** Unlike every other media source, Apple Music for Windows
reports the artist as `Artist — Album` (with an em dash, U+2014) and leaves the album field *empty*:

```
title       : "Dang! (feat. Anderson .Paak)"
artist      : "Mac Miller — The Divine Feminine (10th Anniversary)"
albumTitle  : ""
```

The plugin splits that back into an artist and an album.

**Matching on album alone picks the wrong song.** The macOS plugin resolves artwork by taking the first
iTunes result whose `collectionName` matches the album. Since SMTC gives no catalogue id, that turns out
to select an arbitrary track from the right album — looking up *Stay* by Mac Miller returns the artwork
and links for *Butterflies*. This plugin scores candidates on track name (weighted highest), then album,
then artist, comparing case- and punctuation-insensitively.

## Privacy

The only outbound request is a search against `itunes.apple.com` containing the track, artist and album
name, in order to resolve artwork and links. Results are cached, so a repeated track is not re-requested.
