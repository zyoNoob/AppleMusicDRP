#!/usr/bin/env node
// AppleMusicDRP installer core. Started by install.sh / install.ps1 with the
// installer's private Node; can also be run directly: node installer/cli.mjs --help

import { existsSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseArgs, USAGE, UsageError } from "./lib/args.mjs";
import {
    classifyDiscord, fetchInstallerCliArgs, findDiscordInstalls, injectArgs, installerCliPath,
    readInjection, restoreStockArgs, stockVencordDist, withSudo
} from "./lib/discord.mjs";
import { dataDir as dataDirFor, pathFor } from "./lib/paths.mjs";
import { chooseTargets, planInstall, planUninstall } from "./lib/plan.mjs";
import { createRunner, EXIT } from "./lib/run.mjs";
import { readState, writeState } from "./lib/state.mjs";
import { buildVencord, copyPlugin, ensureClone, ensurePnpm, findOldPluginCopies, PLUGIN_DIR, pnpmVersion, removePlugin } from "./lib/vencord.mjs";
import { classifyVesktop, clearVencordDir, detectVesktop, isVesktopRunning, MalformedStateError, readVencordDir, setVencordDir } from "./lib/vesktop.mjs";

const PLUGIN_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", PLUGIN_DIR);

async function defaultPrompt(question) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return await rl.question(question);
    } finally {
        rl.close();
    }
}

/** npm that ships with the running node (the installer's private one when started by install.sh/ps1). */
function npmCliFor(node, platform) {
    const path = pathFor(platform);
    return platform === "win32"
        ? path.join(path.dirname(node), "node_modules", "npm", "bin", "npm-cli.js")
        : path.join(path.dirname(node), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
}

function detectCandidates(ctx) {
    const candidates = [];
    const vesktop = detectVesktop(ctx);
    if (vesktop.installed) candidates.push({ id: "vesktop", client: "vesktop", statePath: vesktop.statePath, flatpak: vesktop.flatpak, needsRoot: false });
    for (const d of findDiscordInstalls(ctx)) {
        if (candidates.some(c => c.id === d.branch)) continue; // first install of a branch wins
        candidates.push({ id: d.branch, client: "discord", ...d });
    }
    return candidates;
}

function classify(c, ex) {
    let classification;
    if (c.client === "vesktop") {
        try {
            classification = classifyVesktop(readVencordDir(c.statePath), ex.privateDist);
        } catch (error) {
            if (!(error instanceof MalformedStateError)) throw error;
            classification = { kind: "malformed", error: error.message };
        }
    } else {
        classification = classifyDiscord(readInjection(c.resourcesDir, c.coreIndexFiles), ex.privateDist, stockVencordDist(ex), ex.platform);
    }
    const oldCopies = classification.kind === "checkout" ? findOldPluginCopies(classification.checkoutDir) : [];
    return { ...c, classification, oldCopies };
}

async function promptTargets(candidates, prompt, log) {
    log("Found these clients:");
    candidates.forEach((c, i) => log(`  ${i + 1}) ${c.id}${c.location ? `  (${c.location})` : ""}`));
    const answer = (await prompt("Install into which? Numbers separated by spaces (Enter = all): ")).trim();
    if (!answer) return candidates;
    return [...new Set(answer.split(/[\s,]+/).map(n => candidates[Number(n) - 1]).filter(Boolean))];
}

async function pnpmFor(dir, ex) {
    const path = pathFor(ex.platform);
    const version = ex.dryRun && !existsSync(path.join(dir, "package.json")) ? "<Vencord's pinned version>" : pnpmVersion(dir);
    if (!ex.pnpm.has(version)) {
        const tools = path.join(ex.data, "tools");
        const npmCli = npmCliFor(ex.node, ex.platform);
        if (ex.dryRun) {
            // Nothing gets installed in a dry run, so there is no entry to look up yet.
            await ex.run(ex.node, [npmCli, "install", "--global", "--prefix", tools, `pnpm@${version}`]);
            const modules = ex.platform === "win32" ? path.join(tools, "node_modules") : path.join(tools, "lib", "node_modules");
            ex.pnpm.set(version, path.join(modules, "pnpm", "bin", "pnpm.mjs"));
        } else {
            ex.pnpm.set(version, await ensurePnpm(tools, version, ex.run, ex.platform, ex.node, npmCli));
        }
    }
    return ex.pnpm.get(version);
}

async function ensureInstallerCli(ex) {
    const cli = installerCliPath(ex.privateDir, ex.platform);
    if (existsSync(cli)) return;
    const { cmd, args, cwd } = fetchInstallerCliArgs({ vencordDir: ex.privateDir, node: ex.node });
    await ex.run(cmd, args, { cwd });
    if (!ex.dryRun && !existsSync(cli)) throw new Error(`could not download Vencord's installer to ${cli}`);
}

/** Inject, uninject or restore stock, then check the install really changed. */
async function runInstallerCli(a, ex) {
    await ensureInstallerCli(ex);
    const base = { vencordDir: ex.privateDir, location: a.location, platform: ex.platform };
    let command = a.type === "restoreStock" ? restoreStockArgs(base) : injectArgs({ ...base, uninstall: a.type === "uninject" });
    if (a.needsRoot && ex.platform === "linux") command = withSudo(command);
    const res = await ex.run(command.cmd, command.args, { env: command.env });
    if (res.code !== 0) throw new Error(`Vencord's installer failed for ${a.location} (exit ${res.code})${res.stderr ? `:\n${res.stderr.trim()}` : ""}`);
    if (ex.dryRun) return;

    const expected = { inject: "ours", uninject: "none", restoreStock: "stock" }[a.type];
    const install = findDiscordInstalls(ex).find(d => d.location === a.location);
    const got = install
        ? classifyDiscord(readInjection(install.resourcesDir, install.coreIndexFiles), ex.privateDist, stockVencordDist(ex), ex.platform).kind
        : "missing";
    if (got !== expected) throw new Error(`Vencord's installer finished, but ${a.location} is "${got}" instead of "${expected}"`);
}

function deleteDataDir(ex) {
    if (ex.platform !== "win32") {
        rmSync(ex.data, { recursive: true, force: true });
        return;
    }
    // Windows can't delete the node.exe running this script.
    for (const entry of readdirSync(ex.data)) {
        if (entry !== "node") rmSync(pathFor("win32").join(ex.data, entry), { recursive: true, force: true });
    }
    ex.log(`Delete ${ex.data} by hand to remove the installer's private Node too.`);
}

async function execute(a, ex) {
    const dry = what => ex.log(`[dry-run] ${what}`);
    switch (a.type) {
        case "ensurePrivate":
            return ensureClone(ex.privateDir, ex.ref, ex.run);
        case "copyPlugin":
            if (ex.dryRun) return dry(`copy ${PLUGIN_SRC} -> ${pathFor(ex.platform).join(a.dir, "src", "userplugins", PLUGIN_DIR)}`);
            copyPlugin(PLUGIN_SRC, a.dir);
            return ex.log(`Copied the plugin into ${a.dir}`);
        case "removePlugin":
            if (ex.dryRun) return dry(`remove ${PLUGIN_DIR} from ${a.dir}`);
            removePlugin(a.dir);
            return ex.log(`Removed the plugin from ${a.dir}`);
        case "build": {
            const pnpm = await pnpmFor(a.dir, ex);
            if (!ex.dryRun) return buildVencord(a.dir, pnpm, ex.run, ex.node);
            await ex.run(ex.node, [pnpm, "install", "--frozen-lockfile"], { cwd: a.dir });
            return ex.run(ex.node, [pnpm, "build"], { cwd: a.dir });
        }
        case "recordTarget":
            ex.state ??= { version: 1, vencordRef: null, targets: {} };
            ex.state.vencordRef = ex.ref;
            ex.state.targets[a.target] = a.record;
            if (ex.dryRun) return dry(`record ${a.target} in ${ex.data}/state.json`);
            return writeState(ex.data, ex.state);
        case "setVencordDir":
            if (ex.dryRun) return dry(`setVencordDir ${a.statePath} = ${a.value}`);
            setVencordDir(a.statePath, a.value);
            return ex.log(`setVencordDir ${a.statePath} = ${a.value}`);
        case "clearVencordDir":
            if (ex.dryRun) return dry(`clearVencordDir ${a.statePath}`);
            clearVencordDir(a.statePath);
            return ex.log(`Vesktop is back on its bundled Vencord (${a.statePath})`);
        case "inject":
        case "uninject":
        case "restoreStock":
            return runInstallerCli(a, ex);
        case "deleteDataDir":
            if (ex.dryRun) return dry(`delete ${ex.data}`);
            return deleteDataDir(ex);
        default:
            throw new Error(`unknown action ${a.type}`);
    }
}

async function executeAll(actions, ex) {
    for (const action of actions) {
        try {
            await execute(action, ex);
        } catch (error) {
            ex.log(`Error: ${error.message}`);
            ex.log("Nothing after this step was changed. Fix the problem and rerun; rerunning is safe.");
            return false;
        }
    }
    return true;
}

function summary(ex, wired) {
    ex.log("");
    ex.log(ex.dryRun ? "Dry run finished; nothing was changed." : "Done.");
    if (wired.length) ex.log(`AppleMusicDRP is in: ${wired.join(", ")}. Restart the client, then enable AppleMusicDRP in Settings → Vencord → Plugins.`);
    ex.log("Vencord keeps updating itself as usual. If an update ever fails to build, rerun this installer: rerunning repairs and updates.");
    if (ex.ref) ex.log(`Vencord is pinned to ${ex.ref}, so Vencord's own updater can't move it. Rerun without --vencord-ref to unpin.`);
}

export async function main(argv, deps = {}) {
    const platform = deps.platform ?? process.platform;
    const env = deps.env ?? process.env;
    const home = deps.home ?? homedir();
    const log = deps.log ?? (line => console.log(line));
    const prompt = deps.prompt ?? defaultPrompt;

    let options;
    try {
        options = parseArgs(argv);
    } catch (error) {
        if (!(error instanceof UsageError)) throw error;
        log(error.message);
        log(USAGE);
        return EXIT.USAGE;
    }
    if (options.help) {
        log(USAGE);
        return EXIT.OK;
    }

    const ctx = { platform, env, home };
    const data = dataDirFor(ctx);
    const path = pathFor(platform);
    const privateDir = path.join(data, "vencord");
    const runner = createRunner({ dryRun: options.dryRun, log });
    const quiet = createRunner({ dryRun: false, log() {} });
    const isRunning = deps.isRunning ?? (() => isVesktopRunning(platform, quiet.run));
    const ex = {
        ...ctx, data, privateDir, privateDist: path.join(privateDir, "dist"),
        run: runner.run, log, dryRun: options.dryRun, ref: options.vencordRef,
        node: deps.node ?? process.execPath, pnpm: new Map(), state: readState(data)
    };

    async function mustClose(ids) {
        if (!ids.includes("vesktop")) return false;
        if (options.dryRun) {
            log("[dry-run] the real run needs Vesktop closed (it rewrites its settings when it quits)");
            return false;
        }
        if (!(await isRunning())) return false;
        log("Vesktop is running. Close Vesktop and rerun (it rewrites its settings when it quits).");
        return true;
    }

    try {
        if (options.uninstall) {
            if (!ex.state) {
                log(`Nothing to uninstall: no earlier install is recorded in ${data}.`);
                return EXIT.OK;
            }
            const { actions, needsClientClosed } = planUninstall({ state: ex.state });
            if (await mustClose(needsClientClosed)) return EXIT.CLIENT_RUNNING;
            if (!(await executeAll(actions, ex))) return EXIT.ERROR;
            log(options.dryRun ? "Dry run finished; nothing was changed." : "AppleMusicDRP is uninstalled; restart your clients.");
            return EXIT.OK;
        }

        if (options.buildOnly) {
            const actions = [{ type: "ensurePrivate" }, { type: "copyPlugin", dir: privateDir }, { type: "build", dir: privateDir }];
            if (!(await executeAll(actions, ex))) return EXIT.ERROR;
            summary(ex, []);
            return EXIT.OK;
        }

        const candidates = detectCandidates(ctx);
        let choice = chooseTargets({ options, state: ex.state, candidates });
        if (choice.usageError) {
            log(choice.usageError);
            return EXIT.USAGE;
        }
        if (choice.needPrompt) choice = { targets: await promptTargets(candidates, prompt, log), refusals: [] };

        const detected = choice.targets.map(c => classify(c, ex));
        const plan = planInstall({ detected, options, state: ex.state, privateDir, privateDist: ex.privateDist });
        const refusals = [...choice.refusals, ...plan.refusals];
        for (const refusal of refusals) log(`Skipped: ${refusal}`);
        if (!plan.actions.length) return refusals.length ? EXIT.REFUSED : EXIT.OK;
        if (await mustClose(plan.needsClientClosed)) return EXIT.CLIENT_RUNNING;
        if (!(await executeAll(plan.actions, ex))) return EXIT.ERROR;
        summary(ex, plan.actions.filter(a => a.type === "recordTarget").map(a => a.target));
        return EXIT.OK;
    } catch (error) {
        log(`Error: ${error.message}`);
        return EXIT.ERROR;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}
