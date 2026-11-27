// Shared test helpers: bundle a plugin module with esbuild (taken from a Vencord
// checkout, like test-native.mjs) with the Vencord/Electron imports stubbed,
// then import it. Plus the check()/finish() reporting used by the dev tests.

import { createRequire } from "module";
import { existsSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { basename, dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PLUGIN = join(ROOT, "appleMusicDRP.desktop");

function findVencord() {
    if (process.env.VENCORD_DIR) return resolve(process.env.VENCORD_DIR);
    return existsSync(join(ROOT, "Vencord")) ? join(ROOT, "Vencord") : join(ROOT, "..", "Vencord");
}

const stubs = {
    name: "stubs",
    setup(build) {
        build.onResolve({ filter: /^@shared\/vencordUserAgent$/ }, () => ({ path: "vencord-ua", namespace: "stub" }));
        build.onResolve({ filter: /^@main\/csp$/ }, () => ({ path: "csp", namespace: "stub" }));
        build.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
        build.onLoad({ filter: /.*/, namespace: "stub" }, args => ({
            contents: args.path === "vencord-ua"
                ? 'export const VENCORD_USER_AGENT = "Vencord/dev (dev tests)";'
                : args.path === "csp"
                    ? 'export const CspPolicies = {}; export const ImageSrc = "img-src";'
                    : "export const shell = { openExternal: async url => { (globalThis.__openedExternal ??= []).push(url); } }; export default {};",
            loader: "js"
        }));
    }
};

/** Bundle appleMusicDRP.desktop/<relPath> and import the result. */
export async function bundleModule(relPath) {
    const vencord = findVencord();
    const esbuild = createRequire(join(vencord, "package.json"))("esbuild");
    const outfile = join(mkdtempSync(join(tmpdir(), "amdrp-test-")), basename(relPath).replace(/\.tsx?$/, ".mjs"));
    await esbuild.build({
        entryPoints: [join(PLUGIN, relPath)],
        outfile,
        bundle: true,
        format: "esm",
        platform: "node",
        target: "node22",
        plugins: [stubs],
        logLevel: "warning"
    });
    return import(pathToFileURL(outfile).href);
}

let failed = false;

export function check(name, ok, detail = "") {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` - ${detail}` : ""}`);
    if (!ok) failed = true;
}

export function finish() {
    process.exit(failed ? 1 : 0);
}
