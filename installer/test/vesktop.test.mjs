import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
    classifyVesktop, clearVencordDir, detectVesktop, isVesktopRunning,
    MalformedStateError, readVencordDir, setVencordDir
} from "../lib/vesktop.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "amdrp-vesktop-"));
const readJson = f => JSON.parse(readFileSync(f, "utf8"));

test("set merges keys", () => {
    const file = join(tmp(), "state.json");
    writeFileSync(file, JSON.stringify({ firstLaunch: false, windowBounds: { x: 1, y: 2 } }));
    setVencordDir(file, "/d/vencord/dist");
    assert.deepEqual(readJson(file), { firstLaunch: false, windowBounds: { x: 1, y: 2 }, vencordDir: "/d/vencord/dist" });
});

test("set creates file and dir", () => {
    const file = join(tmp(), "vesktop", "state.json");
    setVencordDir(file, "/d/vencord/dist");
    assert.deepEqual(readJson(file), { vencordDir: "/d/vencord/dist" });
});

test("clear removes only vencordDir", () => {
    const file = join(tmp(), "state.json");
    writeFileSync(file, JSON.stringify({ firstLaunch: false, vencordDir: "/x" }));
    clearVencordDir(file);
    assert.deepEqual(readJson(file), { firstLaunch: false });
});

test("clear on missing file does nothing", () => {
    const file = join(tmp(), "state.json");
    clearVencordDir(file);
    assert.equal(existsSync(file), false);
});

test("read: missing file and missing key are null", () => {
    const dir = tmp();
    assert.equal(readVencordDir(join(dir, "state.json")), null);
    writeFileSync(join(dir, "state.json"), JSON.stringify({ firstLaunch: false }));
    assert.equal(readVencordDir(join(dir, "state.json")), null);
});

test("malformed refuses and leaves file unchanged", () => {
    const file = join(tmp(), "state.json");
    writeFileSync(file, "{oops");
    assert.throws(() => readVencordDir(file), MalformedStateError);
    assert.throws(() => setVencordDir(file, "/d"), MalformedStateError);
    assert.throws(() => clearVencordDir(file), MalformedStateError);
    assert.equal(readFileSync(file, "utf8"), "{oops");
});

test("classify", () => {
    const priv = "/home/a/.local/share/AppleMusicDRP/vencord/dist";
    assert.deepEqual(classifyVesktop(null, priv), { kind: "stock" });
    assert.deepEqual(classifyVesktop(priv, priv), { kind: "ours" });
    assert.deepEqual(classifyVesktop(priv + "/", priv), { kind: "ours" });

    const own = join(tmp(), "My Vencord");
    mkdirSync(join(own, "src"), { recursive: true });
    writeFileSync(join(own, "package.json"), JSON.stringify({ name: "vencord" }));
    assert.deepEqual(classifyVesktop(join(own, "dist"), priv), { kind: "checkout", checkoutDir: own });

    const equicord = join(tmp(), "Equicord");
    mkdirSync(join(equicord, "src"), { recursive: true });
    writeFileSync(join(equicord, "package.json"), JSON.stringify({ name: "equicord" }));
    assert.deepEqual(classifyVesktop(join(equicord, "dist"), priv), { kind: "other", dir: join(equicord, "dist") });
});

const ctx = (platform, home, paths) => ({ platform, env: {}, home, exists: p => paths.includes(p) });

test("detect native linux", () => {
    const d = detectVesktop(ctx("linux", "/home/a", ["/opt/Vesktop/vesktop"]));
    assert.deepEqual(d, { installed: true, flatpak: false, statePath: "/home/a/.config/vesktop/state.json" });
});

test("detect flatpak only", () => {
    const d = detectVesktop(ctx("linux", "/home/a", ["/home/a/.var/app/dev.vencord.Vesktop"]));
    assert.equal(d.installed, true);
    assert.equal(d.flatpak, true);
});

test("native wins over flatpak", () => {
    const d = detectVesktop(ctx("linux", "/home/a", ["/usr/bin/vesktop", "/var/lib/flatpak/app/dev.vencord.Vesktop"]));
    assert.equal(d.flatpak, false);
});

test("detect via state dir", () => {
    assert.equal(detectVesktop(ctx("linux", "/home/a", ["/home/a/.config/vesktop"])).installed, true);
});

test("not installed", () => {
    assert.deepEqual(detectVesktop(ctx("linux", "/home/a", [])), { installed: false, flatpak: false, statePath: "/home/a/.config/vesktop/state.json" });
});

test("detect mac and windows", () => {
    assert.equal(detectVesktop(ctx("darwin", "/Users/a", ["/Applications/Vesktop.app"])).installed, true);
    const win = { platform: "win32", env: { LOCALAPPDATA: "C:\\U\\L", APPDATA: "C:\\U\\R" }, home: "C:\\U", exists: p => p === "C:\\U\\L\\Programs\\vesktop\\Vesktop.exe" };
    assert.deepEqual(detectVesktop(win), { installed: true, flatpak: false, statePath: "C:\\U\\R\\vesktop\\state.json" });
});

test("running check", async () => {
    const calls = [];
    const run = code => async (cmd, args) => { calls.push([cmd, args]); return { code, stdout: code === 0 ? "Vesktop.exe  123 Console" : "INFO: No tasks", stderr: "" }; };
    assert.equal(await isVesktopRunning("linux", run(0)), true);
    assert.equal(await isVesktopRunning("linux", run(1)), false);
    assert.deepEqual(calls[0], ["pgrep", ["-x", "vesktop"]]);
    assert.equal(await isVesktopRunning("darwin", run(0)), true);
    assert.equal(await isVesktopRunning("win32", run(0)), true);
    assert.equal(await isVesktopRunning("win32", run(1)), false);
});
