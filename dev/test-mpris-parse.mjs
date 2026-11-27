// Pure parsing of Sidra's MPRIS properties as busctl --json=short prints them.
// No D-Bus needed. The fixtures follow the exact shape busctl emits.
//   node dev/test-mpris-parse.mjs

import { bundleModule, check, finish } from "./lib/bundle.mjs";

const linux = await bundleModule("linux.ts");
const { sessionFromMpris, unwrapGetAll, mprisNamesFrom, NO_TRACK, SIDRA_BUS, MPRIS_PATH } = linux;

check("constants", SIDRA_BUS === "org.mpris.MediaPlayer2.sidra"
    && MPRIS_PATH === "/org/mpris/MediaPlayer2"
    && NO_TRACK === "/org/mpris/MediaPlayer2/TrackList/NoTrack");

function reply(status, metadata, extra = {}) {
    return JSON.stringify({
        type: "a{sv}",
        data: [{
            PlaybackStatus: { type: "s", data: status },
            Position: { type: "x", data: 557907975 },
            CanGoNext: { type: "b", data: true },
            CanGoPrevious: { type: "b", data: true },
            Metadata: { type: "a{sv}", data: metadata },
            ...extra
        }]
    });
}

const trackMeta = {
    "mpris:trackid": { type: "o", data: "/org/mpris/MediaPlayer2/sidra/track/1" },
    "mpris:length": { type: "x", data: 769041000 },
    "xesam:title": { type: "s", data: "Stay" },
    "xesam:artist": { type: "as", data: ["The Kid LAROI", "Justin Bieber"] },
    "xesam:album": { type: "s", data: "F*CK LOVE 3" }
};

// Playing track
const s = sessionFromMpris(unwrapGetAll(reply("Playing", trackMeta)));
check("found", s.found === true);
check("source", s.sourceAppId === "org.mpris.MediaPlayer2.sidra");
check("status", s.status === "Playing");
check("title", s.title === "Stay");
check("artists joined", s.artist === "The Kid LAROI, Justin Bieber", s.artist);
check("album", s.albumTitle === "F*CK LOVE 3");
check("duration seconds", s.duration === 769.041, String(s.duration));
check("position seconds", Math.abs(s.position - 557.907975) < 1e-6, String(s.position));
check("controls track", s.controls.next && s.controls.previous && s.controls.playPause && !s.controls.play && s.controls.pause, JSON.stringify(s.controls));

// Paused
const paused = sessionFromMpris(unwrapGetAll(reply("Paused", trackMeta)));
check("paused status", paused.status === "Paused");
check("paused controls", paused.controls.play === true && paused.controls.pause === false);

// Stream: Sidra still advertises CanGoNext, but no length means a station
const { "mpris:length": _, ...streamMeta } = trackMeta;
const stream = sessionFromMpris(unwrapGetAll(reply("Playing", streamMeta)));
check("stream duration 0", stream.duration === 0, String(stream.duration));
check("stream no skip", stream.controls.next === false && stream.controls.previous === false);
check("stream still found", stream.found === true);

// Nothing loaded (Sidra idle: exactly what a fresh Sidra reports)
const idle = sessionFromMpris(unwrapGetAll(reply("Stopped", { "mpris:trackid": { type: "o", data: NO_TRACK } })));
check("no track", idle.found === false);
const noTrackButPlaying = sessionFromMpris(unwrapGetAll(reply("Playing", { "mpris:trackid": { type: "o", data: NO_TRACK } })));
check("no track id wins", noTrackButPlaying.found === false);

// Stopped with metadata
check("stopped", sessionFromMpris(unwrapGetAll(reply("Stopped", trackMeta))).found === false);

// Sparse metadata
const sparse = sessionFromMpris(unwrapGetAll(reply("Playing", {
    "mpris:trackid": { type: "o", data: "/org/mpris/MediaPlayer2/sidra/track/2" },
    "xesam:title": { type: "s", data: "Only A Title" }
})));
check("sparse found", sparse.found === true);
check("sparse artist", sparse.artist === "");
check("sparse album", sparse.albumTitle === "");

// Empty artist array
const noArtist = sessionFromMpris(unwrapGetAll(reply("Playing", { ...trackMeta, "xesam:artist": { type: "as", data: [] } })));
check("empty artist array", noArtist.artist === "");

// Missing Position property entirely
const noPos = JSON.parse(reply("Playing", trackMeta));
delete noPos.data[0].Position;
check("missing position", sessionFromMpris(unwrapGetAll(JSON.stringify(noPos))).position === 0);

// ListNames
const names = mprisNamesFrom('{"type":"as","data":[["org.freedesktop.DBus",":1.5","org.mpris.MediaPlayer2.sidra","org.mpris.MediaPlayer2.chromium.instance1"]]}');
check("list names", JSON.stringify(names) === JSON.stringify(["org.mpris.MediaPlayer2.sidra", "org.mpris.MediaPlayer2.chromium.instance1"]), JSON.stringify(names));

// Garbage
let threw = false;
try { unwrapGetAll("not json"); } catch { threw = true; }
check("garbage throws", threw);

finish();
