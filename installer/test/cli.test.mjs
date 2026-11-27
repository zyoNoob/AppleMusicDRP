import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { main } from "../cli.mjs";
import { EXIT } from "../lib/run.mjs";

function home() {
    const dir = mkdtempSync(join(tmpdir(), "amdrp-cli-"));
    mkdirSync(join(dir, ".config", "vesktop"), { recursive: true });
    writeFileSync(join(dir, ".config", "vesktop", "state.json"), JSON.stringify({ firstLaunch: false }));
    return dir;
}

function deps(h, extra = {}) {
    const lines = [];
    return {
        lines,
        deps: { platform: "linux", env: {}, home: h, log: line => lines.push(String(line)), prompt: async () => "", isRunning: async () => false, ...extra }
    };
}

test("help", async () => {
    const { lines, deps: d } = deps(home());
    assert.equal(await main(["--help"], d), EXIT.OK);
    assert.match(lines.join("\n"), /--target/);
});

test("usage error", async () => {
    const { lines, deps: d } = deps(home());
    assert.equal(await main(["--nope"], d), EXIT.USAGE);
    assert.match(lines.join("\n"), /unknown option: --nope/);
});

test("dry-run plans the stock Vesktop install and writes nothing", async () => {
    const h = home();
    const { lines, deps: d } = deps(h);
    assert.equal(await main(["--dry-run", "--target", "vesktop", "--yes"], d), EXIT.OK);
    const out = lines.join("\n");
    const data = join(h, ".local", "share", "AppleMusicDRP");
    assert.match(out, new RegExp(`git clone https://github.com/Vendicated/Vencord.git ${data}/vencord`));
    assert.match(out, /install --frozen-lockfile/);
    assert.match(out, /pnpm\.(mjs|cjs) build/);
    assert.match(out, new RegExp(`setVencordDir ${h}/.config/vesktop/state.json`));
    assert.equal(existsSync(data), false);
    assert.deepEqual(JSON.parse(readFileSync(join(h, ".config", "vesktop", "state.json"), "utf8")), { firstLaunch: false });
});

test("vesktop running stops before changing anything", async () => {
    const h = home();
    const { lines, deps: d } = deps(h, { isRunning: async () => true });
    assert.equal(await main(["--target", "vesktop", "--yes"], d), EXIT.CLIENT_RUNNING);
    assert.match(lines.join("\n"), /Close Vesktop and rerun/);
    assert.equal(existsSync(join(h, ".local", "share", "AppleMusicDRP")), false);
});

test("target that isn't installed is refused", async () => {
    const { lines, deps: d } = deps(home());
    assert.equal(await main(["--target", "canary", "--yes", "--dry-run"], d), EXIT.REFUSED);
    assert.match(lines.join("\n"), /canary: not installed/);
});

test("uninstall with nothing installed", async () => {
    const { lines, deps: d } = deps(home());
    assert.equal(await main(["--uninstall", "--yes"], d), EXIT.OK);
    assert.match(lines.join("\n"), /Nothing to uninstall/);
});

test("build-only dry run touches no client", async () => {
    const h = home();
    const { lines, deps: d } = deps(h);
    assert.equal(await main(["--build-only", "--dry-run"], d), EXIT.OK);
    const out = lines.join("\n");
    assert.match(out, /git clone/);
    assert.doesNotMatch(out, /setVencordDir|inject/);
});

test("pinned ref is announced", async () => {
    const { lines, deps: d } = deps(home());
    assert.equal(await main(["--build-only", "--dry-run", "--vencord-ref", "v1.2.3"], d), EXIT.OK);
    assert.match(lines.join("\n"), /pinned to v1\.2\.3/);
});
