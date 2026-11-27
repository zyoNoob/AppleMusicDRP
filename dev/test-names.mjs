// Guards the AppleMusicDRP rename: the old folder and identifiers are gone and
// the plugin is registered under its new name everywhere Vencord looks.
//   node dev/test-names.mjs

import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = join(ROOT, "appleMusicDRP.desktop");
const SKIP = new Set([".git", "Vencord", "node_modules", "docs", ".superpowers", "assets"]);
const OLD = /AppleMusicWindows|appleMusicWindows/;

let failed = false;
function check(name, ok, detail = "") {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` - ${detail}` : ""}`);
    if (!ok) failed = true;
}

function walk(dir, out = []) {
    for (const entry of readdirSync(dir)) {
        if (SKIP.has(entry)) continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
}

const read = file => existsSync(file) ? readFileSync(file, "utf8") : "";
const indexSrc = read(join(PLUGIN, "index.tsx"));
const nativeSrc = read(join(PLUGIN, "native.ts"));
const self = fileURLToPath(import.meta.url);
const offenders = walk(ROOT)
    .filter(file => file !== self && OLD.test(read(file)))
    .map(file => relative(ROOT, file));

check("old folder gone", !existsSync(join(ROOT, "appleMusicWindows.desktop")));
check("new folder exists", existsSync(join(PLUGIN, "index.tsx")));
check("no old identifiers", offenders.length === 0, offenders.join(", "));
check("plugin name", /name:\s*"AppleMusicDRP"/.test(indexSrc));
check("native key", indexSrc.includes("VencordNative.pluginHelpers.AppleMusicDRP"));
check("socket id", indexSrc.includes('socketId: "AppleMusicDRP"'));
check("log prefix", nativeSrc.includes('const LOG_PREFIX = "[AppleMusicDRP]"'));
check("description", indexSrc.includes('"Discord rich presence & player controls for Apple Music on Windows, macOS and Linux."'));

// Linux (Task 5)
check("unhidden on linux", /hidden:\s*!IS_WINDOWS && !IS_MAC && !IS_LINUX/.test(indexSrc));
check("linux about", indexSrc.includes("Reads what Sidra reports over MPRIS, then looks the track up on the iTunes Search API to get artwork and links. Nothing is sent anywhere except that public search request."));
check("linux help", indexSrc.includes("Not showing up? Make sure Sidra is running and playing, and leave Sidra's own Discord presence off in its Settings so you don't get two activities. This checks whether Sidra is on the session bus:"));
check("linux empty", indexSrc.includes("Sidra isn't on the session bus. Start Sidra and play something, then try again."));

process.exit(failed ? 1 : 0);
