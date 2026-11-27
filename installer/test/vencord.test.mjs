import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
    buildVencord, copyPlugin, ensureClone, ensurePnpm, findOldPluginCopies,
    isVencordCheckout, pnpmVersion, removePlugin, VENCORD_REPO
} from "../lib/vencord.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "amdrp-vencord-"));

function fakeCheckout(dir, name = "vencord") {
    mkdirSync(join(dir, "src", "userplugins"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, packageManager: "pnpm@12.15.0+sha512.abc" }));
    return dir;
}

function fakePlugin() {
    const dir = join(tmp(), "appleMusicDRP.desktop");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.tsx"), 'export default definePlugin({ name: "AppleMusicDRP" });');
    writeFileSync(join(dir, "native.ts"), "// native");
    return dir;
}

/** Records calls; `onCall` can fake side effects and return an exit code. */
function fakeRun(onCall = () => 0) {
    const calls = [];
    const run = async (cmd, args = [], opts = {}) => {
        calls.push([cmd, args, opts]);
        const code = await onCall(cmd, args, opts);
        return { code: code ?? 0, stdout: "", stderr: code ? "boom" : "" };
    };
    return { run, calls };
}

test("repo url", () => assert.equal(VENCORD_REPO, "https://github.com/Vendicated/Vencord.git"));

test("checkout detection", () => {
    assert.equal(isVencordCheckout(fakeCheckout(tmp())), true);
    assert.equal(isVencordCheckout(fakeCheckout(tmp(), "equicord")), false);
    assert.equal(isVencordCheckout(tmp()), false);
});

test("clone when missing", async () => {
    const dir = join(tmp(), "vencord");
    const { run, calls } = fakeRun();
    await ensureClone(dir, null, run);
    assert.deepEqual(calls.map(c => [c[0], c[1]]), [["git", ["clone", VENCORD_REPO, dir]]]);
});

test("update when present", async () => {
    const dir = fakeCheckout(tmp());
    mkdirSync(join(dir, ".git"));
    const { run, calls } = fakeRun();
    await ensureClone(dir, null, run);
    assert.deepEqual(calls.map(c => [c[0], c[1]]), [
        ["git", ["-C", dir, "fetch", "origin"]],
        ["git", ["-C", dir, "checkout", "main"]],
        ["git", ["-C", dir, "pull", "--ff-only"]]
    ]);
});

test("pinned ref", async () => {
    const dir = join(tmp(), "vencord");
    const { run, calls } = fakeRun();
    await ensureClone(dir, "v1.2.3", run);
    assert.deepEqual(calls.map(c => [c[0], c[1]]), [
        ["git", ["clone", VENCORD_REPO, dir]],
        ["git", ["-C", dir, "checkout", "v1.2.3"]]
    ]);
});

test("git failure throws", async () => {
    const { run } = fakeRun(() => 128);
    await assert.rejects(ensureClone(join(tmp(), "v"), null, run), /git clone/);
});

test("pnpm version from packageManager", () => assert.equal(pnpmVersion(fakeCheckout(tmp())), "12.15.0"));

/** A fake `npm install` that lays down a pnpm package with the given bin files. */
const installsPnpm = (prefix, files) => () => {
    const bin = join(prefix, "lib", "node_modules", "pnpm", "bin");
    mkdirSync(bin, { recursive: true });
    for (const f of files) writeFileSync(join(bin, f), "#!/usr/bin/env node");
    return 0;
};

test("ensurePnpm installs exact version with private npm", async () => {
    const nodeDir = tmp();
    const { run, calls } = fakeRun(installsPnpm(nodeDir, ["pnpm.mjs"]));
    const pnpm = await ensurePnpm(nodeDir, "12.15.0", run, "linux");
    assert.equal(pnpm, join(nodeDir, "lib", "node_modules", "pnpm", "bin", "pnpm.mjs"));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0][1], [join(nodeDir, "lib", "node_modules", "npm", "bin", "npm-cli.js"), "install", "--global", "--prefix", nodeDir, "pnpm@12.15.0"]);
});

test("ensurePnpm falls back to bin/pnpm.cjs for pnpm before 11", async () => {
    const nodeDir = tmp();
    const { run } = fakeRun(installsPnpm(nodeDir, ["pnpm.cjs"]));
    assert.equal(await ensurePnpm(nodeDir, "9.15.0", run, "linux"), join(nodeDir, "lib", "node_modules", "pnpm", "bin", "pnpm.cjs"));
});

test("ensurePnpm skips when already that version", async () => {
    const nodeDir = tmp();
    const pkg = join(nodeDir, "lib", "node_modules", "pnpm");
    mkdirSync(join(pkg, "bin"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ version: "12.15.0" }));
    writeFileSync(join(pkg, "bin", "pnpm.mjs"), "");
    const { run, calls } = fakeRun();
    assert.equal(await ensurePnpm(nodeDir, "12.15.0", run, "linux"), join(pkg, "bin", "pnpm.mjs"));
    assert.equal(calls.length, 0);
});

test("ensurePnpm with no usable entry after install throws", async () => {
    const { run } = fakeRun();
    await assert.rejects(ensurePnpm(tmp(), "12.15.0", run, "linux"), /no bin\/pnpm\.mjs or bin\/pnpm\.cjs/);
});

test("ensurePnpm windows layout", async () => {
    const nodeDir = tmp();
    const { run } = fakeRun(() => {
        const bin = join(nodeDir, "node_modules", "pnpm", "bin");
        mkdirSync(bin, { recursive: true });
        writeFileSync(join(bin, "pnpm.mjs"), "");
        return 0;
    });
    assert.equal(await ensurePnpm(nodeDir, "12.15.0", run, "win32"), join(nodeDir, "node_modules", "pnpm", "bin", "pnpm.mjs"));
});

test("copyPlugin into path with spaces", () => {
    const checkout = fakeCheckout(join(tmp(), "My Vencord"));
    const plugin = fakePlugin();
    const dest = copyPlugin(plugin, checkout);
    assert.equal(dest, join(checkout, "src", "userplugins", "appleMusicDRP.desktop"));
    assert.ok(existsSync(join(dest, "index.tsx")));
    // replaces a previous copy, dropping stale files
    writeFileSync(join(dest, "stale.ts"), "old");
    copyPlugin(plugin, checkout);
    assert.equal(existsSync(join(dest, "stale.ts")), false);
});

test("removePlugin removes only ours", () => {
    const checkout = fakeCheckout(tmp());
    mkdirSync(join(checkout, "src", "userplugins", "otherPlugin"));
    copyPlugin(fakePlugin(), checkout);
    assert.equal(removePlugin(checkout), true);
    assert.equal(existsSync(join(checkout, "src", "userplugins", "appleMusicDRP.desktop")), false);
    assert.ok(existsSync(join(checkout, "src", "userplugins", "otherPlugin")));
    assert.equal(removePlugin(checkout), false);
});

test("old copies found", () => {
    const checkout = fakeCheckout(tmp());
    const up = join(checkout, "src", "userplugins");
    mkdirSync(join(up, "appleMusicWindows.desktop"));
    mkdirSync(join(up, "renamedByHand"));
    writeFileSync(join(up, "renamedByHand", "index.tsx"), 'definePlugin({ name: "AppleMusicWindowsRichPresence" })');
    mkdirSync(join(up, "dupe"));
    writeFileSync(join(up, "dupe", "index.ts"), 'definePlugin({ name: "AppleMusicDRP" })');
    mkdirSync(join(up, "unrelated"));
    writeFileSync(join(up, "unrelated", "index.tsx"), 'definePlugin({ name: "SomethingElse" })');
    copyPlugin(fakePlugin(), checkout);
    assert.deepEqual(findOldPluginCopies(checkout).sort(), [join(up, "appleMusicWindows.desktop"), join(up, "dupe"), join(up, "renamedByHand")].sort());
});

test("build runs pnpm install then build through node", async () => {
    const checkout = fakeCheckout(tmp());
    const { run, calls } = fakeRun();
    await buildVencord(checkout, "/p/pnpm.cjs", run, "/n/node");
    assert.deepEqual(calls.map(c => [c[0], c[1], c[2].cwd]), [
        ["/n/node", ["/p/pnpm.cjs", "install", "--frozen-lockfile"], checkout],
        ["/n/node", ["/p/pnpm.cjs", "build"], checkout]
    ]);
});

test("failed build restores dist", async () => {
    const checkout = fakeCheckout(tmp());
    mkdirSync(join(checkout, "dist"));
    writeFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "OLD");
    const { run } = fakeRun((cmd, args) => {
        if (args.includes("build")) {
            writeFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "PARTIAL");
            writeFileSync(join(checkout, "dist", "new-file.js"), "PARTIAL");
            return 1;
        }
        return 0;
    });
    await assert.rejects(buildVencord(checkout, "/p/pnpm.cjs", run, "/n/node"), /build failed/);
    assert.equal(readFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "utf8"), "OLD");
    assert.equal(existsSync(join(checkout, "dist", "new-file.js")), false);
    assert.equal(existsSync(join(checkout, "dist.amdrp-backup")), false);
});

test("successful build drops backup", async () => {
    const checkout = fakeCheckout(tmp());
    mkdirSync(join(checkout, "dist"));
    writeFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "OLD");
    const { run } = fakeRun((cmd, args) => {
        if (args.includes("build")) writeFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "NEW");
        return 0;
    });
    await buildVencord(checkout, "/p/pnpm.cjs", run, "/n/node");
    assert.equal(readFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "utf8"), "NEW");
    assert.equal(existsSync(join(checkout, "dist.amdrp-backup")), false);
});

test("failed install leaves dist untouched", async () => {
    const checkout = fakeCheckout(tmp());
    mkdirSync(join(checkout, "dist"));
    writeFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "OLD");
    const { run } = fakeRun((cmd, args) => (args.includes("install") ? 1 : 0));
    await assert.rejects(buildVencord(checkout, "/p/pnpm.cjs", run, "/n/node"), /install failed/);
    assert.equal(readFileSync(join(checkout, "dist", "vencordDesktopMain.js"), "utf8"), "OLD");
});
