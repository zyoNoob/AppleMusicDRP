import assert from "node:assert/strict";
import { test } from "node:test";

import { parseArgs, UsageError } from "../lib/args.mjs";
import { vesktopStatePath } from "../lib/paths.mjs";

test("defaults", () => assert.deepEqual(parseArgs([]), {
    targets: [], yes: false, uninstall: false, dryRun: false, buildOnly: false,
    vencordRef: null, allowOldPlugin: false, help: false
}));

test("targets repeatable", () =>
    assert.deepEqual(parseArgs(["--target", "vesktop", "--target", "stable"]).targets, ["vesktop", "stable"]));

test("all flags", () => assert.deepEqual(
    parseArgs(["--yes", "--uninstall", "--dry-run", "--build-only", "--vencord-ref", "v1.2.3", "--allow-old-plugin", "--help"]),
    { targets: [], yes: true, uninstall: true, dryRun: true, buildOnly: true, vencordRef: "v1.2.3", allowOldPlugin: true, help: true }));

test("duplicate target kept once", () => assert.deepEqual(parseArgs(["--target", "ptb", "--target", "ptb"]).targets, ["ptb"]));

test("bad target", () => assert.throws(() => parseArgs(["--target", "flatpak"]), UsageError));
test("target without value", () => assert.throws(() => parseArgs(["--target"]), UsageError));
test("ref without value", () => assert.throws(() => parseArgs(["--vencord-ref"]), UsageError));
test("unknown flag", () => assert.throws(() => parseArgs(["--nope"]), UsageError));
test("stray positional", () => assert.throws(() => parseArgs(["vesktop"]), UsageError));

test("vesktop state path linux", () =>
    assert.equal(vesktopStatePath({ platform: "linux", env: {}, home: "/home/a" }), "/home/a/.config/vesktop/state.json"));
test("vesktop state path linux XDG_CONFIG_HOME", () =>
    assert.equal(vesktopStatePath({ platform: "linux", env: { XDG_CONFIG_HOME: "/c" }, home: "/home/a" }), "/c/vesktop/state.json"));
test("vesktop state path mac", () =>
    assert.equal(vesktopStatePath({ platform: "darwin", env: {}, home: "/Users/a" }), "/Users/a/Library/Application Support/vesktop/state.json"));
test("vesktop state path win", () =>
    assert.equal(vesktopStatePath({ platform: "win32", env: { APPDATA: "C:\\U\\A" }, home: "C:\\U" }), "C:\\U\\A\\vesktop\\state.json"));
