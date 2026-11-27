// state.json in the installer's data dir: what each run did to which client,
// and what was there before, so updates reuse it and uninstall can restore it.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FILE = "state.json";

export function readState(dataDir) {
    const file = join(dataDir, FILE);
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, "utf8"));
}

export function writeState(dataDir, state) {
    mkdirSync(dataDir, { recursive: true });
    const file = join(dataDir, FILE);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
    renameSync(tmp, file);
}
