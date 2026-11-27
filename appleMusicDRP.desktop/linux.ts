/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Brian Simmons
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Linux backend: reads Sidra (https://github.com/wimpysworld/sidra) over MPRIS.
// D-Bus is reached through `busctl --user --json=short`, which ships with
// systemd and prints JSON, so the plugin needs no npm dependency.

import { execFile } from "child_process";

import type { TransportCommand } from ".";
import type { HelperRequest, RawSession } from "./native";

export const SIDRA_BUS = "org.mpris.MediaPlayer2.sidra";
export const MPRIS_PATH = "/org/mpris/MediaPlayer2";
export const NO_TRACK = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

const PLAYER_IFACE = "org.mpris.MediaPlayer2.Player";
const REQUEST_TIMEOUT_MS = 6000;

const METHODS: Record<TransportCommand, string> = {
    playpause: "PlayPause",
    play: "Play",
    pause: "Pause",
    next: "Next",
    previous: "Previous"
};

/** One D-Bus value as busctl's JSON prints it. */
export interface BusVariant {
    type: string;
    data: unknown;
}

/** Unwrap a `Properties.GetAll` reply: `{"type":"a{sv}","data":[{...}]}`. */
export function unwrapGetAll(stdout: string): Record<string, BusVariant> {
    const reply = JSON.parse(stdout);
    const props = reply?.data?.[0];
    if (!props || typeof props !== "object") throw new Error("unexpected GetAll reply");
    return props;
}

function value<T>(variant: BusVariant | undefined, fallback: T): T {
    return variant && variant.data !== undefined && variant.data !== null ? variant.data as T : fallback;
}

/** MPRIS times are microseconds; the rest of the plugin works in seconds. */
const toSeconds = (us: number) => us / 1e6;

export function sessionFromMpris(props: Record<string, BusVariant>): RawSession {
    const status = value<string>(props.PlaybackStatus, "Stopped");
    const metadata = value<Record<string, BusVariant>>(props.Metadata, {});
    const trackId = value(metadata["mpris:trackid"], NO_TRACK);

    if ((status !== "Playing" && status !== "Paused") || trackId === NO_TRACK) return { found: false };

    const isPlaying = status === "Playing";
    const lengthUs = Number(value(metadata["mpris:length"], 0));
    // Sidra advertises CanGoNext/CanGoPrevious even on a radio station, so a
    // missing length is the station signal, as on macOS.
    const isStream = !(lengthUs > 0);
    const positionUs = Number(value(props.Position, 0));

    return {
        found: true,
        sourceAppId: SIDRA_BUS,
        status,
        title: String(value(metadata["xesam:title"], "")),
        artist: value<string[]>(metadata["xesam:artist"], []).join(", "),
        albumTitle: String(value(metadata["xesam:album"], "")),
        duration: isStream ? 0 : toSeconds(lengthUs),
        position: positionUs > 0 ? toSeconds(positionUs) : 0,
        controls: {
            play: !isPlaying,
            pause: isPlaying,
            playPause: true,
            next: !isStream,
            previous: !isStream
        }
    };
}

/** MPRIS player names from a `ListNames` reply: `{"type":"as","data":[[...]]}`. */
export function mprisNamesFrom(stdout: string): string[] {
    const names: unknown = JSON.parse(stdout)?.data?.[0];
    if (!Array.isArray(names)) return [];
    return names.filter((name): name is string => typeof name === "string" && name.startsWith("org.mpris.MediaPlayer2."));
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/**
 * Run busctl. Resolves with stdout, or null when busctl ran but the call failed
 * (most often: Sidra is not on the bus, i.e. not running - a normal state, like
 * Music.app being closed on macOS). Rejects when busctl itself could not run
 * (missing or timed out), so sendRequest's failure logging and cooldown apply.
 */
function busctl(args: string[]): Promise<string | null> {
    return new Promise((resolve, reject) => {
        execFile(
            "busctl",
            ["--user", "--json=short", ...args],
            { timeout: REQUEST_TIMEOUT_MS, encoding: "utf8" },
            (error, stdout) => {
                if (!error) resolve(stdout.trim());
                else if (typeof error.code === "number" && !error.killed) resolve(null);
                else reject(error);
            }
        );
    });
}

const callSidra = (iface: string, method: string, ...signatureAndArgs: string[]) =>
    busctl(["call", SIDRA_BUS, MPRIS_PATH, iface, method, ...signatureAndArgs]);

export async function sendLinuxRequest(
    request: HelperRequest
): Promise<RawSession | { found: boolean; delivered: boolean; } | { ok: true; sources: string[]; }> {
    switch (request.op) {
        case "get": {
            const out = await callSidra("org.freedesktop.DBus.Properties", "GetAll", "s", PLAYER_IFACE);
            return out ? sessionFromMpris(unwrapGetAll(out)) : { found: false };
        }
        case "cmd": {
            if (!request.command) return { found: false, delivered: false };
            // A void method prints nothing on success, so only null means failure.
            const out = await callSidra(PLAYER_IFACE, METHODS[request.command]);
            return out === null ? { found: false, delivered: false } : { found: true, delivered: true };
        }
        case "sources": {
            const out = await busctl(["call", "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames"]);
            return { ok: true, sources: out ? mprisNamesFrom(out) : [] };
        }
    }
}

/** Ask Sidra to open an Apple Music URL (used for station links). */
export async function openUriInSidra(url: string): Promise<boolean> {
    try {
        return (await callSidra(PLAYER_IFACE, "OpenUri", "s", url)) !== null;
    } catch {
        return false;
    }
}
