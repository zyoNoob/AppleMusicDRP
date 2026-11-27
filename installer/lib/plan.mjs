// Pure planning: turns what was detected into a list of actions, following the
// spec's "Existing installs" table. Nothing here touches the disk, so every row
// of the table is unit-tested.

import { posix, win32 } from "node:path";

const joinFor = (dir, ...parts) => (dir.includes("\\") ? win32 : posix).join(dir, ...parts);

const describe = d => (d.client === "vesktop" ? "Vesktop" : `Discord ${d.branch}`);

/** Which targets to work on, given flags, an earlier run's state and what's installed. */
export function chooseTargets({ options, state, candidates }) {
    const byId = id => candidates.find(c => c.id === id);
    if (options.targets.length) {
        const targets = options.targets.map(byId).filter(Boolean);
        const refusals = options.targets.filter(id => !byId(id)).map(id => `${id}: not installed on this machine`);
        return { targets, refusals };
    }
    const remembered = Object.keys(state?.targets ?? {}).map(byId).filter(Boolean);
    if (remembered.length) return { targets: remembered, refusals: [] };
    if (candidates.length === 0) return { targets: [], refusals: ["No Vesktop or Discord install found."] };
    if (candidates.length === 1) return { targets: candidates, refusals: [] };
    if (options.yes) {
        return { targets: [], refusals: [], usageError: `Found several clients (${candidates.map(c => c.id).join(", ")}). Pass --target to pick, e.g. --target ${candidates[0].id}.` };
    }
    return { targets: [], refusals: [], needPrompt: true };
}

function refusalFor(d, options) {
    const { kind } = d.classification;
    if (d.flatpak) return `${d.id}: Flatpak ${describe(d)} is not supported (its sandbox blocks the plugin). Nothing changed.`;
    if (kind === "other") return `${d.id}: ${describe(d)} runs a different client mod${d.classification.dir ? ` (${d.classification.dir})` : ""}. Not touching it.`;
    if (kind === "malformed") return `${d.id}: ${d.classification.error}`;
    if (kind === "checkout" && d.oldCopies.length && !options.allowOldPlugin) {
        return `${d.id}: an old copy of this plugin is in your Vencord checkout and would load twice:\n`
            + d.oldCopies.map(p => `    ${p}`).join("\n")
            + "\n  Remove it and rerun, or pass --allow-old-plugin.";
    }
    return null;
}

export function planInstall({ detected, options, state, privateDir, privateDist }) {
    const refusals = [];
    const prep = [];
    const wiring = [];
    const needsClientClosed = [];
    const built = new Set();
    const buildOnce = dir => {
        if (built.has(dir)) return;
        built.add(dir);
        if (dir === privateDir) prep.push({ type: "ensurePrivate" });
        prep.push({ type: "copyPlugin", dir }, { type: "build", dir });
    };

    for (const d of detected) {
        const refusal = refusalFor(d, options);
        if (refusal) {
            refusals.push(refusal);
            continue;
        }
        const { kind, checkoutDir } = d.classification;
        const base = d.client === "vesktop"
            ? { client: "vesktop" }
            : { client: "discord", branch: d.branch, location: d.location, needsRoot: d.needsRoot };
        const extra = d.client === "vesktop" ? { statePath: d.statePath } : {};

        if (kind === "checkout") {
            buildOnce(checkoutDir);
            wiring.push({ type: "recordTarget", target: d.id, record: { ...base, mode: "checkout", checkoutDir, ...extra, previous: { kind: "checkout", vencordDir: joinFor(checkoutDir, "dist") } } });
            continue;
        }

        buildOnce(privateDir);
        const previous = kind === "ours"
            ? state?.targets?.[d.id]?.previous ?? { kind: d.client === "vesktop" ? "stock" : "none" }
            : { kind };
        const record = kind === "ours" && state?.targets?.[d.id]
            ? state.targets[d.id]
            : { ...base, mode: "private", ...extra, previous };
        wiring.push({ type: "recordTarget", target: d.id, record });
        if (kind === "ours") continue;
        if (d.client === "vesktop") {
            wiring.push({ type: "setVencordDir", target: d.id, statePath: d.statePath, value: privateDist });
            needsClientClosed.push(d.id);
        } else {
            wiring.push({ type: "inject", target: d.id, location: d.location, needsRoot: d.needsRoot });
        }
    }
    return { actions: [...prep, ...wiring], refusals, needsClientClosed };
}

export function planUninstall({ state }) {
    const actions = [];
    const needsClientClosed = [];
    const rebuilt = new Set();
    for (const [target, t] of Object.entries(state?.targets ?? {})) {
        if (t.mode === "checkout") {
            if (rebuilt.has(t.checkoutDir)) continue;
            rebuilt.add(t.checkoutDir);
            actions.push({ type: "removePlugin", dir: t.checkoutDir }, { type: "build", dir: t.checkoutDir });
        } else if (t.client === "vesktop") {
            actions.push({ type: "clearVencordDir", target, statePath: t.statePath });
            needsClientClosed.push(target);
        } else if (t.previous?.kind === "stock") {
            actions.push({ type: "restoreStock", target, location: t.location, needsRoot: t.needsRoot });
        } else {
            actions.push({ type: "uninject", target, location: t.location, needsRoot: t.needsRoot });
        }
    }
    // Put clients back first (quick, and needs the private build's installer
    // CLI); rebuilding a user's own checkout is slow and can come last.
    actions.sort((a, b) => rank(a) - rank(b));
    actions.push({ type: "deleteDataDir" });
    return { actions, needsClientClosed };
}

const rank = a => (a.type === "removePlugin" || a.type === "build" ? 1 : 0);
