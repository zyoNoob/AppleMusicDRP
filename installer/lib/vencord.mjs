// The Vencord side: the private git clone, pnpm, copying the plugin in, and a
// build that never leaves a half-written dist/ behind.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export const VENCORD_REPO = "https://github.com/Vendicated/Vencord.git";
export const PLUGIN_DIR = "appleMusicDRP.desktop";

const OLD_NAMES = /name:\s*"(AppleMusicWindowsRichPresence|AppleMusicDRP)"/;
const readJson = file => JSON.parse(readFileSync(file, "utf8"));
const tail = text => text.trim().split("\n").slice(-15).join("\n");

async function must(run, what, cmd, args, opts) {
    const res = await run(cmd, args, opts);
    if (res.code !== 0) throw new Error(`${what} failed (exit ${res.code})${res.stderr ? `:\n${tail(res.stderr)}` : ""}`);
    return res;
}

export function isVencordCheckout(dir) {
    try {
        return readJson(join(dir, "package.json")).name === "vencord" && existsSync(join(dir, "src"));
    } catch {
        return false;
    }
}

/**
 * Clone or update the private Vencord. A real clone keeps Vencord's own
 * updater (git pull + rebuild) working. A pinned ref leaves it detached.
 */
export async function ensureClone(dir, ref, run) {
    if (!existsSync(dir)) {
        await must(run, "git clone", "git", ["clone", VENCORD_REPO, dir]);
    } else {
        if (!existsSync(join(dir, ".git"))) throw new Error(`${dir} exists but is not a git clone; delete it and rerun`);
        await must(run, "git fetch", "git", ["-C", dir, "fetch", "origin"]);
        if (!ref) {
            await must(run, "git checkout main", "git", ["-C", dir, "checkout", "main"]);
            await must(run, "git pull", "git", ["-C", dir, "pull", "--ff-only"]);
        }
    }
    if (ref) await must(run, `git checkout ${ref}`, "git", ["-C", dir, "checkout", ref]);
}

export function pnpmVersion(checkoutDir) {
    const pm = readJson(join(checkoutDir, "package.json")).packageManager ?? "";
    const match = /^pnpm@([^+]+)/.exec(pm);
    if (!match) throw new Error(`Vencord's package.json has no pnpm packageManager entry (got "${pm}")`);
    return match[1];
}

/** Node's global module dir inside a Node install. */
const globalModules = (nodeDir, platform) =>
    platform === "win32" ? join(nodeDir, "node_modules") : join(nodeDir, "lib", "node_modules");

/**
 * Install the exact pnpm Vencord asks for under nodeDir (a --global --prefix),
 * using npmCli or else nodeDir's own npm (Node 25+ no longer ships Corepack).
 * Returns pnpm's JS entry (see pnpmEntry), run as `node <entry>` so Windows
 * needs no shell for .cmd shims.
 */
export async function ensurePnpm(nodeDir, version, run, platform = process.platform, node = process.execPath, npmCli = null) {
    const modules = globalModules(nodeDir, platform);
    const pnpmPkg = join(modules, "pnpm", "package.json");
    let installed = null;
    try {
        installed = readJson(pnpmPkg).version;
    } catch { /* not installed yet */ }
    if (installed !== version) {
        const npm = npmCli ?? join(modules, "npm", "bin", "npm-cli.js");
        await must(run, `installing pnpm@${version}`, node, [npm, "install", "--global", "--prefix", nodeDir, `pnpm@${version}`]);
    }
    return pnpmEntry(join(modules, "pnpm"));
}

/**
 * The JS entry Node can run. pnpm >= 11 is a native binary whose Node entry is
 * bin/pnpm.mjs (the path Corepack hardcodes); older pnpm ships bin/pnpm.cjs.
 */
export function pnpmEntry(pnpmDir) {
    for (const file of ["pnpm.mjs", "pnpm.cjs"]) {
        const entry = join(pnpmDir, "bin", file);
        if (existsSync(entry)) return entry;
    }
    throw new Error(`pnpm installed at ${pnpmDir} has no bin/pnpm.mjs or bin/pnpm.cjs`);
}

export function copyPlugin(pluginSrc, checkoutDir) {
    const userplugins = join(checkoutDir, "src", "userplugins");
    const dest = join(userplugins, PLUGIN_DIR);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(userplugins, { recursive: true });
    cpSync(pluginSrc, dest, { recursive: true });
    return dest;
}

export function removePlugin(checkoutDir) {
    const dest = join(checkoutDir, "src", "userplugins", PLUGIN_DIR);
    if (!existsSync(dest)) return false;
    rmSync(dest, { recursive: true, force: true });
    return true;
}

/** Earlier copies of this plugin that would load alongside the new one. */
export function findOldPluginCopies(checkoutDir) {
    const userplugins = join(checkoutDir, "src", "userplugins");
    if (!existsSync(userplugins)) return [];
    return readdirSync(userplugins, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && entry.name !== PLUGIN_DIR)
        .map(entry => join(userplugins, entry.name))
        .filter(dir => {
            if (dir.endsWith("appleMusicWindows.desktop")) return true;
            return ["index.tsx", "index.ts"].some(file => {
                try {
                    return OLD_NAMES.test(readFileSync(join(dir, file), "utf8"));
                } catch {
                    return false;
                }
            });
        });
}

/**
 * pnpm install + build. dist/ is backed up first and put back exactly if the
 * build fails, so a broken update never takes out a working Vencord.
 */
export async function buildVencord(checkoutDir, pnpm, run, node = process.execPath) {
    await must(run, "pnpm install", node, [pnpm, "install", "--frozen-lockfile"], { cwd: checkoutDir });

    const dist = join(checkoutDir, "dist");
    const backup = join(checkoutDir, "dist.amdrp-backup");
    rmSync(backup, { recursive: true, force: true });
    if (existsSync(dist)) cpSync(dist, backup, { recursive: true });

    try {
        await must(run, "pnpm build", node, [pnpm, "build"], { cwd: checkoutDir });
    } catch (error) {
        if (existsSync(backup)) {
            rmSync(dist, { recursive: true, force: true });
            cpSync(backup, dist, { recursive: true });
        }
        throw error;
    } finally {
        rmSync(backup, { recursive: true, force: true });
    }
}
