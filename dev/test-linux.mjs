// The real native.ts / linux.ts against a fake Sidra on a private session bus.
//   dbus-run-session -- node dev/test-linux.mjs
// Exits 2 (skipped) when not on Linux or without a session bus.

import { spawn } from "child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { bundleModule, check, finish, ROOT } from "./lib/bundle.mjs";

if (process.platform !== "linux" || !process.env.DBUS_SESSION_BUS_ADDRESS) {
    console.log("SKIP  needs Linux and a session bus (run under dbus-run-session)");
    process.exit(2);
}

const native = await bundleModule("native.ts");
const linux = await bundleModule("linux.ts");

const dir = mkdtempSync(join(tmpdir(), "amdrp-fake-mpris-"));
const statePath = join(dir, "state.json");
const callsPath = join(dir, "calls.log");
writeFileSync(callsPath, "");
const lastCall = () => readFileSync(callsPath, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).at(-1) ?? {};

// --- Sidra absent -----------------------------------------------------------
check("absent get", (await linux.sendLinuxRequest({ op: "get" }))?.found === false);
check("absent sources", Array.isArray(await native.listMediaSources(null)));
check("absent cmd", (await native.sendCommand(null, "", "next")) === false);
check("absent station falls back to itms", (await native.openAppleMusicUrl(null, "music://music.apple.com/us/radio")) === true
    && globalThis.__openedExternal?.at(-1) === "itms://music.apple.com/us/radio", JSON.stringify(globalThis.__openedExternal));

const savedPath = process.env.PATH;
process.env.PATH = "/nonexistent";
let rejected = false;
try { await linux.sendLinuxRequest({ op: "get" }); } catch { rejected = true; }
check("missing busctl rejects", rejected);
check("missing busctl -> sendRequest null", (await native.listMediaSources(null)) === null);
process.env.PATH = savedPath;

// --- Sidra present ----------------------------------------------------------
writeFileSync(statePath, JSON.stringify({
    PlaybackStatus: { type: "s", data: "Playing" },
    Position: { type: "x", data: 557907975 },
    CanGoNext: { type: "b", data: true },
    CanGoPrevious: { type: "b", data: true },
    CanPlay: { type: "b", data: true },
    CanPause: { type: "b", data: true },
    CanSeek: { type: "b", data: true },
    Metadata: {
        type: "a{sv}", data: {
            "mpris:trackid": { type: "o", data: "/org/mpris/MediaPlayer2/sidra/track/1" },
            "mpris:length": { type: "x", data: 769041000 },
            "xesam:title": { type: "s", data: "Stay" },
            "xesam:artist": { type: "as", data: ["The Kid LAROI", "Justin Bieber"] },
            "xesam:album": { type: "s", data: "F*CK LOVE 3" }
        }
    }
}));

const fake = spawn("python3", [join(ROOT, "dev", "fake-mpris.py"), statePath, callsPath], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("fake-mpris did not become ready")), 10000);
    fake.stdout.on("data", chunk => { if (String(chunk).includes("ready")) { clearTimeout(timer); resolve(); } });
    fake.on("exit", code => { clearTimeout(timer); reject(new Error(`fake-mpris exited ${code}`)); });
});

try {
    const got = await linux.sendLinuxRequest({ op: "get" });
    check("live get", got.found && got.title === "Stay" && got.status === "Playing", JSON.stringify(got));
    check("sources lists sidra", (await native.listMediaSources(null)).includes("org.mpris.MediaPlayer2.sidra"));
    check("cmd delivered", (await native.sendCommand(null, "", "playpause")) === true);
    check("cmd reached fake", lastCall().method === "PlayPause", JSON.stringify(lastCall()));
    check("state toggled", (await linux.sendLinuxRequest({ op: "get" })).status === "Paused");
    check("station via OpenUri", (await native.openAppleMusicUrl(null, "music://music.apple.com/us/station/apple-music-hits/ra.1498155548")) === true);
    check("OpenUri got https", lastCall().method === "OpenUri" && lastCall().args?.[0] === "https://music.apple.com/us/station/apple-music-hits/ra.1498155548", JSON.stringify(lastCall()));
    check("non-apple url refused", (await native.openAppleMusicUrl(null, "https://evil.example/x")) === false);
} finally {
    fake.kill();
}

finish();
