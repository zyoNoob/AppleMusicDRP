import assert from "node:assert/strict";
import { test } from "node:test";

import { chooseTargets, planInstall, planUninstall } from "../lib/plan.mjs";

const PRIVATE_DIR = "/d/vencord";
const PRIVATE_DIST = "/d/vencord/dist";
const STATE_PATH = "/h/.config/vesktop/state.json";

const vesktop = (kind, extra = {}, more = {}) => ({
    id: "vesktop", client: "vesktop", classification: { kind, ...extra },
    flatpak: false, needsRoot: false, statePath: STATE_PATH, oldCopies: [], ...more
});
const discord = (kind, extra = {}, more = {}) => ({
    id: "stable", client: "discord", branch: "stable", classification: { kind, ...extra },
    flatpak: false, needsRoot: false, location: "/h/.config/discord", oldCopies: [], ...more
});
const plan = (detected, { options = {}, state = null } = {}) =>
    planInstall({ detected, options: { allowOldPlugin: false, ...options }, state, privateDir: PRIVATE_DIR, privateDist: PRIVATE_DIST });

const PRIVATE_BUILD = [{ type: "ensurePrivate" }, { type: "copyPlugin", dir: PRIVATE_DIR }, { type: "build", dir: PRIVATE_DIR }];

test("checkout: add only", () => {
    const p = plan([vesktop("checkout", { checkoutDir: "/h/My Vencord" })]);
    assert.deepEqual(p.actions, [
        { type: "copyPlugin", dir: "/h/My Vencord" },
        { type: "build", dir: "/h/My Vencord" },
        { type: "recordTarget", target: "vesktop", record: { client: "vesktop", mode: "checkout", checkoutDir: "/h/My Vencord", statePath: STATE_PATH, previous: { kind: "checkout", vencordDir: "/h/My Vencord/dist" } } }
    ]);
    assert.ok(!p.actions.some(a => a.type === "setVencordDir" || a.type === "inject"));
    assert.deepEqual(p.needsClientClosed, []);
    assert.deepEqual(p.refusals, []);
});

test("stock vesktop", () => {
    const p = plan([vesktop("stock")]);
    assert.deepEqual(p.actions, [
        ...PRIVATE_BUILD,
        { type: "recordTarget", target: "vesktop", record: { client: "vesktop", mode: "private", statePath: STATE_PATH, previous: { kind: "stock" } } },
        { type: "setVencordDir", target: "vesktop", statePath: STATE_PATH, value: PRIVATE_DIST }
    ]);
    assert.deepEqual(p.needsClientClosed, ["vesktop"]);
});

test("already ours: no state write, previous kept from state", () => {
    const state = { version: 1, vencordRef: null, targets: { vesktop: { client: "vesktop", mode: "private", statePath: STATE_PATH, previous: { kind: "stock" } } } };
    const p = plan([vesktop("ours")], { state });
    assert.deepEqual(p.actions, [
        ...PRIVATE_BUILD,
        { type: "recordTarget", target: "vesktop", record: state.targets.vesktop }
    ]);
    assert.deepEqual(p.needsClientClosed, []);
});

test("plain discord", () => {
    const p = plan([discord("none")]);
    assert.deepEqual(p.actions, [
        ...PRIVATE_BUILD,
        { type: "recordTarget", target: "stable", record: { client: "discord", branch: "stable", location: "/h/.config/discord", needsRoot: false, mode: "private", previous: { kind: "none" } } },
        { type: "inject", target: "stable", location: "/h/.config/discord", needsRoot: false }
    ]);
    assert.deepEqual(p.needsClientClosed, []);
});

test("stock discord remembers stock", () => {
    const p = plan([discord("stock", {}, { needsRoot: true, location: "/usr/share/discord" })]);
    const rec = p.actions.find(a => a.type === "recordTarget");
    assert.deepEqual(rec.record.previous, { kind: "stock" });
    assert.deepEqual(p.actions.at(-1), { type: "inject", target: "stable", location: "/usr/share/discord", needsRoot: true });
});

test("discord already ours: no inject", () => {
    const p = plan([discord("ours")]);
    assert.ok(!p.actions.some(a => a.type === "inject"));
});

test("two private targets build once", () => {
    const p = plan([vesktop("stock"), discord("none")]);
    assert.equal(p.actions.filter(a => a.type === "build").length, 1);
    assert.equal(p.actions.filter(a => a.type === "ensurePrivate").length, 1);
    assert.deepEqual(p.actions.slice(0, 3), PRIVATE_BUILD);
});

test("other mod refused", () => {
    const p = plan([vesktop("other", { dir: "/x/equicord/dist" })]);
    assert.deepEqual(p.actions, []);
    assert.equal(p.refusals.length, 1);
    assert.match(p.refusals[0], /vesktop/);
    assert.match(p.refusals[0], /\/x\/equicord\/dist/);
});

test("flatpak refused", () => {
    const p = plan([discord("none", {}, { flatpak: true })]);
    assert.deepEqual(p.actions, []);
    assert.match(p.refusals[0], /Flatpak/);
});

test("old plugin blocks build of that checkout only", () => {
    const old = vesktop("checkout", { checkoutDir: "/h/vc" }, { oldCopies: ["/h/vc/src/userplugins/appleMusicWindows.desktop"] });
    const p = plan([old, discord("none")]);
    assert.ok(!p.actions.some(a => a.dir === "/h/vc"));
    assert.ok(p.actions.some(a => a.type === "inject"));
    assert.match(p.refusals[0], /appleMusicWindows\.desktop/);
    assert.match(p.refusals[0], /--allow-old-plugin/);

    const allowed = plan([old], { options: { allowOldPlugin: true } });
    assert.deepEqual(allowed.actions.slice(0, 2), [{ type: "copyPlugin", dir: "/h/vc" }, { type: "build", dir: "/h/vc" }]);
});

test("malformed vesktop state refused", () => {
    const p = plan([vesktop("malformed", { error: "state.json is not valid JSON" })]);
    assert.deepEqual(p.actions, []);
    assert.match(p.refusals[0], /not valid JSON/);
});

test("uninstall restores", () => {
    const state = {
        version: 1, vencordRef: null, targets: {
            vesktop: { client: "vesktop", mode: "private", statePath: STATE_PATH, previous: { kind: "stock" } },
            stable: { client: "discord", branch: "stable", location: "/usr/share/discord", needsRoot: true, mode: "private", previous: { kind: "stock" } },
            ptb: { client: "discord", branch: "ptb", location: "/h/.config/discordptb", needsRoot: false, mode: "private", previous: { kind: "none" } },
            canary: { client: "discord", branch: "canary", location: "/h/.config/discordcanary", needsRoot: false, mode: "checkout", checkoutDir: "/h/vc", previous: { kind: "checkout", vencordDir: "/h/vc/dist" } }
        }
    };
    const { actions, needsClientClosed } = planUninstall({ state });
    assert.deepEqual(actions, [
        { type: "clearVencordDir", target: "vesktop", statePath: STATE_PATH },
        { type: "restoreStock", target: "stable", location: "/usr/share/discord", needsRoot: true },
        { type: "uninject", target: "ptb", location: "/h/.config/discordptb", needsRoot: false },
        { type: "removePlugin", dir: "/h/vc" },
        { type: "build", dir: "/h/vc" },
        { type: "deleteDataDir" }
    ]);
    assert.deepEqual(needsClientClosed, ["vesktop"]);
});

test("uninstall builds a shared checkout once", () => {
    const rec = id => ({ client: "discord", branch: id, location: `/l/${id}`, needsRoot: false, mode: "checkout", checkoutDir: "/h/vc", previous: { kind: "checkout", vencordDir: "/h/vc/dist" } });
    const { actions } = planUninstall({ state: { version: 1, targets: { stable: rec("stable"), ptb: rec("ptb") } } });
    assert.deepEqual(actions, [{ type: "removePlugin", dir: "/h/vc" }, { type: "build", dir: "/h/vc" }, { type: "deleteDataDir" }]);
});

// --- target selection ---------------------------------------------------------

const cand = id => ({ id });

test("explicit target", () => {
    const r = chooseTargets({ options: { targets: ["vesktop"], yes: false }, state: null, candidates: [cand("vesktop"), cand("stable")] });
    assert.deepEqual(r, { targets: [cand("vesktop")], refusals: [] });
});

test("explicit target not installed", () => {
    const r = chooseTargets({ options: { targets: ["stable"], yes: true }, state: null, candidates: [cand("vesktop")] });
    assert.deepEqual(r.targets, []);
    assert.match(r.refusals[0], /stable.*not installed/);
});

test("rerun reuses state targets", () => {
    const state = { version: 1, targets: { vesktop: {} } };
    const r = chooseTargets({ options: { targets: [], yes: true }, state, candidates: [cand("vesktop"), cand("stable")] });
    assert.deepEqual(r, { targets: [cand("vesktop")], refusals: [] });
});

test("single candidate used", () => {
    assert.deepEqual(chooseTargets({ options: { targets: [], yes: true }, state: null, candidates: [cand("stable")] }), { targets: [cand("stable")], refusals: [] });
});

test("several with --yes and no --target is a usage error", () => {
    const r = chooseTargets({ options: { targets: [], yes: true }, state: null, candidates: [cand("vesktop"), cand("stable")] });
    assert.match(r.usageError, /--target/);
});

test("several interactive asks", () => {
    const r = chooseTargets({ options: { targets: [], yes: false }, state: null, candidates: [cand("vesktop"), cand("stable")] });
    assert.equal(r.needPrompt, true);
});

test("nothing found", () => {
    const r = chooseTargets({ options: { targets: [], yes: true }, state: null, candidates: [] });
    assert.deepEqual(r.targets, []);
    assert.match(r.refusals[0], /No Vesktop or Discord/);
});
