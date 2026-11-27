#!/usr/bin/env python3
"""Fake Sidra MPRIS service for the dev tests.

Usage: fake-mpris.py <state.json> <calls.log>

state.json holds the Player properties in busctl's JSON shape
({"Name": {"type": "s", "data": ...}}, Metadata as an a{sv} of the same).
Every method call is appended to calls.log as a JSON line. PlayPause toggles
PlaybackStatus. Prints "ready" once org.mpris.MediaPlayer2.sidra is owned.
"""

import json
import sys

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

BUS_NAME = "org.mpris.MediaPlayer2.sidra"
OBJECT_PATH = "/org/mpris/MediaPlayer2"
PLAYER = "org.mpris.MediaPlayer2.Player"

INTROSPECTION = f"""
<node>
  <interface name="{PLAYER}">
    <method name="PlayPause"/>
    <method name="Play"/>
    <method name="Pause"/>
    <method name="Next"/>
    <method name="Previous"/>
    <method name="OpenUri"><arg type="s" name="Uri" direction="in"/></method>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{{sv}}" access="read"/>
    <property name="Position" type="x" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
  </interface>
</node>
"""

state_path, calls_path = sys.argv[1], sys.argv[2]
with open(state_path, encoding="utf-8") as f:
    state = json.load(f)


def to_variant(entry):
    if entry["type"] == "a{sv}":
        return GLib.Variant("a{sv}", {k: to_variant(v) for k, v in entry["data"].items()})
    return GLib.Variant(entry["type"], entry["data"])


DEFAULTS = {
    "PlaybackStatus": {"type": "s", "data": "Stopped"},
    "Metadata": {"type": "a{sv}", "data": {}},
    "Position": {"type": "x", "data": 0},
    "CanGoNext": {"type": "b", "data": True},
    "CanGoPrevious": {"type": "b", "data": True},
    "CanPlay": {"type": "b", "data": True},
    "CanPause": {"type": "b", "data": True},
    "CanSeek": {"type": "b", "data": False},
}


def get_property(_conn, _sender, _path, _iface, name):
    return to_variant(state.get(name, DEFAULTS[name]))


def method_call(_conn, _sender, _path, _iface, method, params, invocation):
    with open(calls_path, "a", encoding="utf-8") as f:
        f.write(json.dumps({"method": method, "args": list(params.unpack())}) + "\n")
    if method == "PlayPause":
        playing = state.get("PlaybackStatus", DEFAULTS["PlaybackStatus"])["data"] == "Playing"
        state["PlaybackStatus"] = {"type": "s", "data": "Paused" if playing else "Playing"}
    invocation.return_value(None)


node = Gio.DBusNodeInfo.new_for_xml(INTROSPECTION)


def on_bus_acquired(conn, _name):
    conn.register_object(OBJECT_PATH, node.interfaces[0], method_call, get_property, None)


def on_name_acquired(_conn, _name):
    print("ready", flush=True)


def on_name_lost(_conn, _name):
    sys.exit(1)


Gio.bus_own_name(Gio.BusType.SESSION, BUS_NAME, Gio.BusNameOwnerFlags.NONE,
                 on_bus_acquired, on_name_acquired, on_name_lost)
GLib.MainLoop().run()
