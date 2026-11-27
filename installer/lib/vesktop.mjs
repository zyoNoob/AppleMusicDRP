// Vesktop: detection, what Vencord it loads, and the vencordDir setting in its
// state.json. Writes always merge, so Vesktop's other state survives.

import { existsSync as fsExists, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { pathFor, userDataDir, vesktopStatePath } from "./paths.mjs";
import { isVencordCheckout } from "./vencord.mjs";

export class MalformedStateError extends Error {}

function readStateFile(statePath) {
    if (!fsExists(statePath)) return null;
    try {
        return JSON.parse(readFileSync(statePath, "utf8"));
    } catch {
        throw new MalformedStateError(`${statePath} is not valid JSON; not touching it. Fix or delete it, then rerun.`);
    }
}

function writeStateFile(statePath, state) {
    mkdirSync(dirname(statePath), { recursive: true });
    const tmp = `${statePath}.amdrp-tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 4));
    renameSync(tmp, statePath);
}

export function readVencordDir(statePath) {
    return readStateFile(statePath)?.vencordDir ?? null;
}

export function setVencordDir(statePath, dir) {
    const state = readStateFile(statePath) ?? {};
    writeStateFile(statePath, { ...state, vencordDir: dir });
}

export function clearVencordDir(statePath) {
    const state = readStateFile(statePath);
    if (!state || !("vencordDir" in state)) return;
    delete state.vencordDir;
    writeStateFile(statePath, state);
}

export function classifyVesktop(vencordDir, privateDist) {
    if (!vencordDir) return { kind: "stock" };
    if (resolve(vencordDir) === resolve(privateDist)) return { kind: "ours" };
    const parent = dirname(resolve(vencordDir));
    if (isVencordCheckout(parent)) return { kind: "checkout", checkoutDir: parent };
    return { kind: "other", dir: vencordDir };
}

export function detectVesktop({ platform, env, home, exists = fsExists }) {
    const p = pathFor(platform);
    const statePath = vesktopStatePath({ platform, env, home });
    let native = [];
    let flatpakDirs = [];
    if (platform === "linux") {
        native = ["/usr/bin/vesktop", "/opt/Vesktop/vesktop", "/usr/local/bin/vesktop", p.join(home, ".local", "bin", "vesktop")];
        flatpakDirs = [
            p.join(home, ".var", "app", "dev.vencord.Vesktop"),
            "/var/lib/flatpak/app/dev.vencord.Vesktop",
            p.join(home, ".local", "share", "flatpak", "app", "dev.vencord.Vesktop")
        ];
    } else if (platform === "darwin") {
        native = ["/Applications/Vesktop.app", p.join(home, "Applications", "Vesktop.app")];
    } else if (platform === "win32") {
        native = [p.join(env.LOCALAPPDATA || p.join(home, "AppData", "Local"), "Programs", "vesktop", "Vesktop.exe")];
    }

    const hasNative = native.some(exists) || exists(userDataDir({ platform, env, home }, "vesktop"));
    const hasFlatpak = flatpakDirs.some(exists);
    // A Flatpak-only install is refused later: its sandbox blocks the plugin's
    // session-bus calls and can't see the private build.
    return { installed: hasNative || hasFlatpak, flatpak: !hasNative && hasFlatpak, statePath };
}

export async function isVesktopRunning(platform, run) {
    if (platform === "win32") {
        const res = await run("tasklist", ["/FI", "IMAGENAME eq Vesktop.exe", "/NH"]);
        return /vesktop\.exe/i.test(res.stdout);
    }
    const res = await run("pgrep", ["-x", platform === "darwin" ? "Vesktop" : "vesktop"]);
    return res.code === 0;
}
