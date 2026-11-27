import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { test } from "node:test";

import {
    classifyDiscord, fetchInstallerCliArgs, findDiscordInstalls, injectArgs, installerCliPath,
    readInjection, restoreStockArgs, stockVencordDist, withSudo
} from "../lib/discord.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "amdrp-discord-"));

/** Write a tiny patched app.asar the way Vencord's installer does: index.js = require(<json path>). */
function patchedResources(patcherPath, { bigAsar = false } = {}) {
    const resources = join(tmp(), "resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "_app.asar"), "original discord asar");
    const index = `require(${JSON.stringify(patcherPath)})`;
    const header = JSON.stringify({ files: { "index.js": { size: index.length, offset: "0" }, "package.json": { size: 40, offset: String(index.length) } } });
    writeFileSync(join(resources, "app.asar"), bigAsar ? "x".repeat(70 * 1024) : `\u0004\u0000\u0000\u0000${header}${index}{"name":"discord","main":"index.js"}`);
    return resources;
}

function vencordCheckout(name = "vencord") {
    const dir = join(tmp(), "My Vencord");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name }));
    return dir;
}

const PRIVATE = "/home/a/.local/share/AppleMusicDRP/vencord/dist";
const STOCK = "/home/a/.config/Vencord/dist";

test("not patched", () => {
    const resources = join(tmp(), "resources");
    mkdirSync(resources);
    writeFileSync(join(resources, "app.asar"), "real discord");
    assert.deepEqual(readInjection(resources), { patched: false });
    assert.deepEqual(classifyDiscord({ patched: false }, PRIVATE, STOCK, "linux"), { kind: "none" });
});

test("stock injection", () => {
    const inj = readInjection(patchedResources(`${STOCK}/patcher.js`));
    assert.deepEqual(inj, { patched: true, patcherPath: `${STOCK}/patcher.js` });
    assert.deepEqual(classifyDiscord(inj, PRIVATE, STOCK, "linux"), { kind: "stock" });
});

test("our injection", () => {
    const inj = readInjection(patchedResources(`${PRIVATE}/patcher.js`));
    assert.deepEqual(classifyDiscord(inj, PRIVATE, STOCK, "linux"), { kind: "ours" });
});

test("own checkout injection", () => {
    const own = vencordCheckout();
    const inj = readInjection(patchedResources(join(own, "dist", "patcher.js")));
    assert.deepEqual(classifyDiscord(inj, PRIVATE, STOCK, "linux"), { kind: "checkout", checkoutDir: own });
});

test("windows path in patched asar", () => {
    // Vencord's installer joins with Go's path.Join, so the tail uses forward slashes.
    const patcher = "C:\\Users\\Jane Doe\\AppData\\Roaming/Vencord/dist/patcher.js";
    const inj = readInjection(patchedResources(patcher));
    assert.deepEqual(inj, { patched: true, patcherPath: patcher });
    const stock = stockVencordDist({ platform: "win32", env: { APPDATA: "C:\\Users\\Jane Doe\\AppData\\Roaming" }, home: "C:\\Users\\Jane Doe" });
    assert.equal(stock, "C:\\Users\\Jane Doe\\AppData\\Roaming\\Vencord\\dist");
    assert.deepEqual(classifyDiscord(inj, "C:\\Users\\Jane Doe\\AppData\\Local\\AppleMusicDRP\\vencord\\dist", stock, "win32"), { kind: "stock" });
    // and case differences don't matter on Windows
    const lower = { patched: true, patcherPath: patcher.toLowerCase() };
    assert.deepEqual(classifyDiscord(lower, "C:\\x", stock, "win32"), { kind: "stock" });
});

test("equicord is other", () => {
    const eq = vencordCheckout("equicord");
    const inj = readInjection(patchedResources(join(eq, "dist", "patcher.js")));
    assert.deepEqual(classifyDiscord(inj, PRIVATE, STOCK, "linux"), { kind: "other" });
});

test("big or unreadable app.asar is other", () => {
    const inj = readInjection(patchedResources("/x/patcher.js", { bigAsar: true }));
    assert.deepEqual(inj, { patched: true, other: true });
    assert.deepEqual(classifyDiscord(inj, PRIVATE, STOCK, "linux"), { kind: "other" });
});

test("betterdiscord is other", () => {
    const resources = join(tmp(), "resources");
    mkdirSync(resources);
    writeFileSync(join(resources, "app.asar"), "real discord");
    const core = join(tmp(), "index.js");
    writeFileSync(core, 'require("C:/Users/a/AppData/Roaming/BetterDiscord/data/betterdiscord.asar");\nmodule.exports = require("./core.asar");');
    assert.deepEqual(readInjection(resources, [core]), { patched: true, other: true });
});

test("stock dist per OS", () => {
    assert.equal(stockVencordDist({ platform: "linux", env: {}, home: "/home/a" }), "/home/a/.config/Vencord/dist");
    assert.equal(stockVencordDist({ platform: "linux", env: { XDG_CONFIG_HOME: "/c" }, home: "/home/a" }), "/c/Vencord/dist");
    assert.equal(stockVencordDist({ platform: "darwin", env: {}, home: "/Users/a" }), "/Users/a/Library/Application Support/Vencord/dist");
});

test("installer cli path and fetch", () => {
    assert.equal(installerCliPath("/v", "linux"), posix.join("/v", "dist", "Installer", "VencordInstallerCli-linux"));
    assert.equal(installerCliPath("/v", "darwin"), posix.join("/v", "dist", "Installer", "VencordInstallerCli-darwin"));
    assert.equal(installerCliPath("C:\\v", "win32"), win32.join("C:\\v", "dist", "Installer", "VencordInstallerCli.exe"));
    assert.deepEqual(fetchInstallerCliArgs({ vencordDir: "/v", node: "/n/node" }),
        { cmd: "/n/node", args: ["scripts/runInstaller.mjs", "--", "--help"], cwd: "/v" });
});

test("inject args", () => {
    const loc = "/home/a/My Apps/discord";
    assert.deepEqual(injectArgs({ vencordDir: "/v", location: loc, platform: "linux" }), {
        cmd: "/v/dist/Installer/VencordInstallerCli-linux",
        args: ["--install", "--location", loc],
        env: { VENCORD_USER_DATA_DIR: "/v", VENCORD_DEV_INSTALL: "1" }
    });
    assert.deepEqual(injectArgs({ vencordDir: "/v", location: loc, platform: "linux", uninstall: true }).args, ["--uninstall", "--location", loc]);
});

test("restore stock args unset the dev vars", () => {
    assert.deepEqual(restoreStockArgs({ vencordDir: "/v", location: "/opt/discord", platform: "linux" }), {
        cmd: "/v/dist/Installer/VencordInstallerCli-linux",
        args: ["--install", "--location", "/opt/discord"],
        env: { VENCORD_USER_DATA_DIR: undefined, VENCORD_DEV_INSTALL: undefined }
    });
});

test("withSudo passes only set vars through env", () => {
    assert.deepEqual(withSudo({ cmd: "/cli", args: ["--install"], env: { A: "1", B: undefined } }),
        { cmd: "sudo", args: ["env", "A=1", "/cli", "--install"], env: {} });
});

/** A virtual filesystem: a list of paths that exist (dirs implied by children). */
function vfs(files, { readonly = [] } = {}) {
    const all = new Set();
    for (const f of files) {
        let p = f;
        while (p && !all.has(p)) { all.add(p); const parent = p.includes("\\") ? win32.dirname(p) : posix.dirname(p); if (parent === p) break; p = parent; }
    }
    const sep = p => (p.includes("\\") ? "\\" : "/");
    return {
        exists: p => all.has(p),
        readdir: dir => [...all].filter(p => p !== dir && p.startsWith(dir + sep(dir)) && !p.slice(dir.length + 1).includes(sep(dir))).map(p => p.slice(dir.length + 1)),
        writable: p => !readonly.some(r => p.startsWith(r))
    };
}

test("find linux deb needs root", () => {
    const fs = vfs(["/usr/share/discord/resources/app.asar"], { readonly: ["/usr/share"] });
    assert.deepEqual(findDiscordInstalls({ platform: "linux", env: {}, home: "/home/a", ...fs }), [
        { branch: "stable", location: "/usr/share/discord", resourcesDir: "/usr/share/discord/resources", flatpak: false, needsRoot: true, coreIndexFiles: [] }
    ]);
});

test("find linux new-style picks newest app-*", () => {
    const fs = vfs([
        "/home/a/.config/discord/app-0.0.89/resources/app.asar",
        "/home/a/.config/discord/app-0.0.90/resources/app.asar",
        "/home/a/.config/discordptb/app-0.0.40/resources/app.asar"
    ]);
    const found = findDiscordInstalls({ platform: "linux", env: {}, home: "/home/a", ...fs });
    assert.deepEqual(found.map(d => [d.branch, d.resourcesDir, d.needsRoot]), [
        ["stable", "/home/a/.config/discord/app-0.0.90/resources", false],
        ["ptb", "/home/a/.config/discordptb/app-0.0.40/resources", false]
    ]);
});

test("find linux flatpak flagged", () => {
    const fs = vfs(["/var/lib/flatpak/app/com.discordapp.Discord/current/active/files/discord/resources/app.asar"]);
    const [d] = findDiscordInstalls({ platform: "linux", env: {}, home: "/home/a", ...fs });
    assert.equal(d.flatpak, true);
    assert.equal(d.branch, "stable");
});

test("find windows branches", () => {
    const L = "C:\\U\\AppData\\Local";
    const fs = vfs([`${L}\\Discord\\app-1.0.9010\\resources\\app.asar`, `${L}\\Discord\\app-1.0.9011\\resources\\app.asar`, `${L}\\DiscordCanary\\app-1.0.700\\resources\\app.asar`]);
    const found = findDiscordInstalls({ platform: "win32", env: { LOCALAPPDATA: L }, home: "C:\\U", ...fs });
    assert.deepEqual(found.map(d => [d.branch, d.location, d.resourcesDir]), [
        ["stable", `${L}\\Discord`, `${L}\\Discord\\app-1.0.9011\\resources`],
        ["canary", `${L}\\DiscordCanary`, `${L}\\DiscordCanary\\app-1.0.700\\resources`]
    ]);
});

test("find mac apps", () => {
    const fs = vfs(["/Applications/Discord.app/Contents/Resources/app.asar", "/Applications/Discord Canary.app/Contents/Resources/app.asar"]);
    const found = findDiscordInstalls({ platform: "darwin", env: {}, home: "/Users/a", ...fs });
    assert.deepEqual(found.map(d => [d.branch, d.location]), [["stable", "/Applications/Discord.app"], ["canary", "/Applications/Discord Canary.app"]]);
});

test("nothing installed", () => {
    assert.deepEqual(findDiscordInstalls({ platform: "linux", env: {}, home: "/home/a", ...vfs([]) }), []);
});
