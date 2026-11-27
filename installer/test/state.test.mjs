import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createRunner, EXIT } from "../lib/run.mjs";
import { readState, writeState } from "../lib/state.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "amdrp-state-"));

const sample = {
    version: 1,
    vencordRef: null,
    targets: {
        vesktop: { client: "vesktop", mode: "private", previous: { kind: "stock" } },
        stable: { client: "discord", branch: "stable", location: "/opt/discord", mode: "checkout", checkoutDir: "/home/a/My Vencord", previous: { kind: "checkout", vencordDir: "/home/a/My Vencord/dist" } }
    }
};

test("state roundtrip", () => {
    const dir = tmp();
    writeState(dir, sample);
    assert.deepEqual(readState(dir), sample);
});

test("write creates data dir", () => {
    const dir = join(tmp(), "nested", "AppleMusicDRP");
    writeState(dir, sample);
    assert.deepEqual(readState(dir), sample);
});

test("atomic write leaves no temp file", () => {
    const dir = tmp();
    writeState(dir, sample);
    assert.deepEqual(readdirSync(dir), ["state.json"]);
});

test("missing state", () => assert.equal(readState(tmp()), null));

test("exit codes", () => assert.deepEqual(EXIT, { OK: 0, ERROR: 1, USAGE: 2, CLIENT_RUNNING: 3, REFUSED: 4 }));

test("dry-run records, runs nothing", async () => {
    const r = createRunner({ dryRun: true, log() {} });
    const marker = join(tmp(), "should-not-exist");
    const res = await r.run(process.execPath, ["-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "x")`]);
    assert.deepEqual(res, { code: 0, stdout: "", stderr: "" });
    assert.equal(existsSync(marker), false);
    assert.equal(r.steps.length, 1);
    assert.ok(r.steps[0].startsWith(process.execPath));
});

test("args with spaces survive", async () => {
    const r = createRunner({ dryRun: false, log() {} });
    const res = await r.run(process.execPath, ["-e", "process.stdout.write(process.argv[1])", "a b c"]);
    assert.equal(res.stdout, "a b c");
    assert.equal(res.code, 0);
});

test("non-zero exit is reported, not thrown", async () => {
    const r = createRunner({ dryRun: false, log() {} });
    const res = await r.run(process.execPath, ["-e", "process.exit(7)"]);
    assert.equal(res.code, 7);
});

test("cwd and env are passed", async () => {
    const dir = tmp();
    const r = createRunner({ dryRun: false, log() {} });
    const res = await r.run(process.execPath, ["-e", "process.stdout.write(process.cwd() + '|' + process.env.AMDRP_T)"], { cwd: dir, env: { AMDRP_T: "yes" } });
    assert.equal(res.stdout, `${dir}|yes`);
});

test("env vars set to undefined are removed, not passed as 'undefined'", async () => {
    process.env.AMDRP_UNSET_ME = "present";
    const r = createRunner({ dryRun: false, log() {} });
    const res = await r.run(process.execPath, ["-e", "process.stdout.write(String(process.env.AMDRP_UNSET_ME))"], { env: { AMDRP_UNSET_ME: undefined } });
    delete process.env.AMDRP_UNSET_ME;
    assert.equal(res.stdout, "undefined"); // String(undefined): the variable is absent in the child
    const res2 = await r.run(process.execPath, ["-e", "process.stdout.write(JSON.stringify('AMDRP_UNSET_ME' in process.env))"], { env: { AMDRP_UNSET_ME: undefined } });
    assert.equal(res2.stdout, "false");
});
