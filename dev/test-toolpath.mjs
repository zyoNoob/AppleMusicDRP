// The plugin's PATH shim and the installer must agree on where the installer
// keeps its private node/git, on every OS, or Vencord's updater can't find them.
//   node dev/test-toolpath.mjs

import { dataDir } from "../installer/lib/paths.mjs";
import { bundleModule, check, finish } from "./lib/bundle.mjs";

const tp = await bundleModule("toolPath.ts");

const cases = [
    ["linux", { XDG_DATA_HOME: "" }, "/home/a", "/home/a/.local/share/AppleMusicDRP"],
    ["linux", {}, "/home/a", "/home/a/.local/share/AppleMusicDRP"],
    ["linux", { XDG_DATA_HOME: "/x/data" }, "/home/a", "/x/data/AppleMusicDRP"],
    ["darwin", {}, "/Users/a", "/Users/a/Library/Application Support/AppleMusicDRP"],
    ["win32", { LOCALAPPDATA: "C:\\Users\\Jane Doe\\AppData\\Local" }, "C:\\Users\\Jane Doe", "C:\\Users\\Jane Doe\\AppData\\Local\\AppleMusicDRP"],
];
for (const [platform, env, home, want] of cases) {
    const got = tp.installerDataDir(platform, env, home);
    check(`plugin ${platform} ${JSON.stringify(env)}`, got === want, got);
    const agreed = dataDir({ platform, env, home });
    check(`installer ${platform} agrees`, agreed === want, agreed);
}

check("linux entries", JSON.stringify(tp.toolPathEntries("linux", "/d")) === JSON.stringify(["/d/node/bin"]));
check("darwin entries", JSON.stringify(tp.toolPathEntries("darwin", "/d")) === JSON.stringify(["/d/node/bin"]));
check("win entries", JSON.stringify(tp.toolPathEntries("win32", "C:\\d")) === JSON.stringify(["C:\\d\\node", "C:\\d\\git\\cmd"]));

// prependToolPaths: only existing dirs, at the front, never twice
const linuxEnv = { PATH: "/usr/bin", XDG_DATA_HOME: "/d" };
const onlyNode = p => p === "/d/AppleMusicDRP/node/bin";
tp.prependToolPaths(onlyNode, "linux", linuxEnv, "/home/a");
check("linux prepended", linuxEnv.PATH === "/d/AppleMusicDRP/node/bin:/usr/bin", linuxEnv.PATH);
tp.prependToolPaths(onlyNode, "linux", linuxEnv, "/home/a");
check("linux not duplicated", linuxEnv.PATH === "/d/AppleMusicDRP/node/bin:/usr/bin", linuxEnv.PATH);

const noneEnv = { PATH: "/usr/bin" };
tp.prependToolPaths(() => false, "linux", noneEnv, "/home/a");
check("nothing installed, PATH untouched", noneEnv.PATH === "/usr/bin");

const winEnv = { Path: "C:\\Windows", LOCALAPPDATA: "C:\\L" };
tp.prependToolPaths(() => true, "win32", winEnv, "C:\\Users\\a");
check("win prepended to existing Path key", winEnv.Path === "C:\\L\\AppleMusicDRP\\node;C:\\L\\AppleMusicDRP\\git\\cmd;C:\\Windows", winEnv.Path);
check("win no second PATH key", !("PATH" in winEnv));

finish();
