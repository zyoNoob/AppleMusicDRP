/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Brian Simmons
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// The AppleMusicDRP installer keeps a private node (and, on Windows, git) in its
// data directory. Vencord's built-in updater runs `git pull` and
// `node scripts/build/build.mjs` through PATH, so put those tools on this
// process's PATH. Plugin natives load at Vencord's main start, before the
// updater runs. Keep installerDataDir in sync with installer/lib/paths.mjs
// (dev/test-toolpath.mjs checks they agree).

import { existsSync } from "fs";
import { homedir } from "os";
import { posix, win32 } from "path";

type Env = Record<string, string | undefined>;

export function installerDataDir(platform: string, env: Env, home: string): string {
    if (platform === "win32") return win32.join(env.LOCALAPPDATA || win32.join(home, "AppData", "Local"), "AppleMusicDRP");
    if (platform === "darwin") return posix.join(home, "Library", "Application Support", "AppleMusicDRP");
    return posix.join(env.XDG_DATA_HOME || posix.join(home, ".local", "share"), "AppleMusicDRP");
}

export function toolPathEntries(platform: string, dataDir: string): string[] {
    if (platform === "win32") return [win32.join(dataDir, "node"), win32.join(dataDir, "git", "cmd")];
    return [posix.join(dataDir, "node", "bin")];
}

export function prependToolPaths(
    exists: (p: string) => boolean = existsSync,
    platform: string = process.platform,
    env: Env = process.env,
    home: string = homedir()
): void {
    const delimiter = platform === "win32" ? ";" : ":";
    // Windows env keys are case-insensitive ("Path"); a plain object is not.
    const key = Object.keys(env).find(k => k.toUpperCase() === "PATH") ?? "PATH";
    const current = (env[key] ?? "").split(delimiter).filter(Boolean);
    const missing = toolPathEntries(platform, installerDataDir(platform, env, home))
        .filter(dir => exists(dir) && !current.includes(dir));
    if (missing.length) env[key] = [...missing, ...current].join(delimiter);
}
