// Where the installer and the clients keep things, per OS. Pure: callers pass
// platform/env/home so tests can cover every OS from any host.

import { posix, win32 } from "path";

/** The installer's data dir. Keep in sync with appleMusicDRP.desktop/toolPath.ts. */
export function dataDir({ platform, env, home }) {
    if (platform === "win32") return win32.join(env.LOCALAPPDATA || win32.join(home, "AppData", "Local"), "AppleMusicDRP");
    if (platform === "darwin") return posix.join(home, "Library", "Application Support", "AppleMusicDRP");
    return posix.join(env.XDG_DATA_HOME || posix.join(home, ".local", "share"), "AppleMusicDRP");
}

/** The path module matching a platform, so joins don't depend on the host OS. */
export const pathFor = platform => (platform === "win32" ? win32 : posix);
