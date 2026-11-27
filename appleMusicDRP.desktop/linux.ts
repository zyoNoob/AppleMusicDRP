/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Brian Simmons
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Linux backend: reads Sidra (https://github.com/wimpysworld/sidra) over MPRIS.
// D-Bus is reached through `busctl --user --json=short`, which ships with
// systemd and prints JSON, so the plugin needs no npm dependency.

import type { RawSession } from "./native";

export const SIDRA_BUS = "org.mpris.MediaPlayer2.sidra";
export const MPRIS_PATH = "/org/mpris/MediaPlayer2";
export const NO_TRACK = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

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
    const status = value(props.PlaybackStatus, "Stopped");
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
