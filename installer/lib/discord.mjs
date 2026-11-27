// The official Discord app: finding installs (same places Vencord's installer
// looks), reading what an install is injected with, and building the commands
// that inject, uninject or restore stock Vencord.
//
// Injection uses VencordInstallerCli directly. Vencord's scripts/runInstaller.mjs
// is only used to download that binary: it swallows the CLI's failures (exits
// 0) and always forces the dev-install variables, which would make restoring
// stock Vencord impossible.

import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";

import { pathFor, userDataDir } from "./paths.mjs";
import { isVencordCheckout } from "./vencord.mjs";

const MAX_PATCH_ASAR = 64 * 1024;
const REQUIRE = /require\(("(?:[^"\\]|\\.)*")\)/;
const BETTERDISCORD = /betterdiscord/i;

const defaultFs = {
    exists: existsSync,
    readdir: dir => { try { return readdirSync(dir); } catch { return []; } },
    writable: p => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } }
};

const branchOf = name => {
    const n = name.toLowerCase();
    if (n.includes("development")) return null;
    if (n.includes("canary")) return "canary";
    if (n.includes("ptb")) return "ptb";
    return "stable";
};

/** The newest app-*\/resources under p (Windows, Linux new-style, macOS support dir). */
function newestAppResources(p, fs, path, inner = ["resources"]) {
    const versions = fs.readdir(p).filter(name => name.startsWith("app-")).sort();
    for (const version of versions.reverse()) {
        const resources = path.join(p, version, ...inner);
        if (fs.exists(path.join(resources, "app.asar"))) return resources;
    }
    return null;
}

export function findDiscordInstalls({ platform, env, home, ...overrides }) {
    const fs = { ...defaultFs, ...overrides };
    const path = pathFor(platform);
    const found = [];
    const add = (location, resourcesDir, name, flatpak = false) => {
        const branch = branchOf(name);
        if (!branch || !resourcesDir || found.some(d => d.resourcesDir === resourcesDir)) return;
        found.push({ branch, location, resourcesDir, flatpak, needsRoot: !fs.writable(resourcesDir), coreIndexFiles: [] });
    };

    if (platform === "linux") {
        for (const base of ["/usr/share", "/usr/lib64", "/opt", path.join(home, ".local", "share"), path.join(home, ".dvm")]) {
            for (const name of fs.readdir(base).filter(n => n.toLowerCase().startsWith("discord"))) {
                const p = path.join(base, name);
                const resources = path.join(p, "resources");
                add(p, fs.exists(path.join(resources, "app.asar")) ? resources : newestAppResources(p, fs, path), name);
            }
        }
        for (const name of ["discord", "discordptb", "discordcanary"]) {
            const p = path.join(userDataDir({ platform, env, home }, name));
            add(p, newestAppResources(p, fs, path), name);
        }
        for (const base of ["/var/lib/flatpak/app", path.join(home, ".local", "share", "flatpak", "app")]) {
            for (const name of fs.readdir(base).filter(n => n.startsWith("com.discordapp."))) {
                const short = name.slice("com.discordapp.".length).toLowerCase();
                const dir = short === "discord" ? "discord" : `${short.slice(0, 7)}-${short.slice(7)}`;
                const p = path.join(base, name, "current", "active", "files", dir);
                const resources = path.join(p, "resources");
                add(p, fs.exists(path.join(resources, "app.asar")) ? resources : null, name, true);
            }
        }
    } else if (platform === "darwin") {
        for (const base of ["/Applications", path.join(home, "Applications")]) {
            for (const app of ["Discord.app", "Discord PTB.app", "Discord Canary.app"]) {
                const p = path.join(base, app);
                const resources = path.join(p, "Contents", "Resources");
                if (fs.exists(path.join(resources, "app.asar"))) add(p, resources, app);
            }
        }
    } else if (platform === "win32") {
        const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
        for (const name of ["Discord", "DiscordPTB", "DiscordCanary"]) {
            const p = path.join(local, name);
            const resources = newestAppResources(p, fs, path);
            add(p, resources, name);
            if (resources) {
                const app = path.dirname(resources);
                const modules = path.join(app, "modules");
                found.at(-1).coreIndexFiles = fs.readdir(modules)
                    .filter(m => m.startsWith("discord_desktop_core"))
                    .map(m => path.join(modules, m, "discord_desktop_core", "index.js"));
            }
        }
    }
    return found;
}

/** Where the official Vencord installer keeps stock Vencord: os.UserConfigDir()/Vencord/dist. */
export function stockVencordDist(ctx) {
    return pathFor(ctx.platform).join(userDataDir(ctx, "Vencord"), "dist");
}

/** What a Discord install is injected with. coreIndexFiles are checked for BetterDiscord. */
export function readInjection(resourcesDir, coreIndexFiles = []) {
    const betterDiscord = coreIndexFiles.some(file => {
        try {
            return BETTERDISCORD.test(readFileSync(file, "utf8"));
        } catch {
            return false;
        }
    });
    if (betterDiscord) return { patched: true, other: true };

    const path = resourcesDir.includes("\\") ? pathFor("win32") : pathFor("linux");
    if (!existsSync(path.join(resourcesDir, "_app.asar"))) return { patched: false };

    try {
        const asar = path.join(resourcesDir, "app.asar");
        if (statSync(asar).size > MAX_PATCH_ASAR) return { patched: true, other: true };
        const match = REQUIRE.exec(readFileSync(asar, "latin1"));
        if (!match) return { patched: true, other: true };
        return { patched: true, patcherPath: JSON.parse(match[1]) };
    } catch {
        return { patched: true, other: true };
    }
}

export function classifyDiscord(injection, privateDist, stockDist, platform = process.platform) {
    if (!injection.patched) return { kind: "none" };
    if (injection.other) return { kind: "other" };
    const path = pathFor(platform);
    const norm = p => {
        const n = path.normalize(p).replace(/[\\/]+$/, "");
        return platform === "win32" ? n.toLowerCase() : n;
    };
    const dist = path.dirname(path.normalize(injection.patcherPath));
    if (norm(dist) === norm(privateDist)) return { kind: "ours" };
    if (norm(dist) === norm(stockDist)) return { kind: "stock" };
    const checkout = path.dirname(dist);
    if (isVencordCheckout(checkout)) return { kind: "checkout", checkoutDir: checkout };
    return { kind: "other" };
}

const CLI = { win32: "VencordInstallerCli.exe", darwin: "VencordInstallerCli-darwin", linux: "VencordInstallerCli-linux" };

export function installerCliPath(vencordDir, platform = process.platform) {
    return pathFor(platform).join(vencordDir, "dist", "Installer", CLI[platform]);
}

/** Downloads (or refreshes) VencordInstallerCli into <vencordDir>/dist/Installer, as the current user. */
export function fetchInstallerCliArgs({ vencordDir, node = process.execPath }) {
    return { cmd: node, args: ["scripts/runInstaller.mjs", "--", "--help"], cwd: vencordDir };
}

/** Inject (or uninject) a Vencord build: VENCORD_USER_DATA_DIR + VENCORD_DEV_INSTALL make Discord load <vencordDir>/dist. */
export function injectArgs({ vencordDir, location, uninstall = false, platform = process.platform }) {
    return {
        cmd: installerCliPath(vencordDir, platform),
        args: [uninstall ? "--uninstall" : "--install", "--location", location],
        env: { VENCORD_USER_DATA_DIR: vencordDir, VENCORD_DEV_INSTALL: "1" }
    };
}

/** Put stock Vencord back: the same CLI with the dev variables unset, so it uses its default dir. */
export function restoreStockArgs({ vencordDir, location, platform = process.platform }) {
    return {
        cmd: installerCliPath(vencordDir, platform),
        args: ["--install", "--location", location],
        env: { VENCORD_USER_DATA_DIR: undefined, VENCORD_DEV_INSTALL: undefined }
    };
}

/** For a Discord in a root-owned dir (Linux .deb): sudo resets the environment, so pass set vars via env(1). */
export function withSudo({ cmd, args, env = {} }) {
    const vars = Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`);
    return { cmd: "sudo", args: ["env", ...vars, cmd, ...args], env: {} };
}
