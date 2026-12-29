"""Automated DuckStation test harness for Ape Escape (USA, SCUS-94423).

Design
------
* Never touches the user's DuckStation install/settings: `setup()` copies
  /Applications/DuckStation.app into a scratch dir, drops `portable.txt` next to
  the binary (DuckStation then reads settings.ini / bios / memcards from that
  folder) and writes a settings.ini derived from the user's, with harness
  overrides (GDB port 2346, achievements off, software renderer, muted audio,
  analog pad, keyboard binds).
* Talks to DuckStation's built-in GDB remote stub (stdlib sockets).
* Screenshots via macOS `screencapture -l <CGWindowID>` of the DuckStation
  window (window id found with a tiny Swift/CoreGraphics query).
* Input by overwriting the game's own decoded pad words in RAM (see
  docs/re/emulator-testing.md).

Usage:  research/.venv/bin/python research/emu.py selftest
        research/.venv/bin/python research/emu.py survey OUTDIR [hex area ids...]
"""
import os
import plistlib
import re
import shutil
import socket
import mmap
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # for aelib
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CUE = os.path.join(ROOT, "Ape Escape (USA)", "Ape Escape (USA)", "Ape Escape (USA).cue")
SRC_APP = "/Applications/DuckStation.app"
USER_SETTINGS = os.path.expanduser("~/Library/Application Support/DuckStation/settings.ini")
USER_BIOS_DIR = os.path.expanduser("~/Documents/DuckStation/Bios")
# Portable DuckStation copy + its settings live inside the project (gitignored).
WORK = os.environ.get("AE_EMU_DIR", os.path.join(ROOT, "research", ".emu"))
APP = os.path.join(WORK, "DuckStationAE.app")
BIN_DIR = os.path.join(APP, "Contents", "MacOS")
EXE = os.path.join(BIN_DIR, "DuckStation")
# Separate instances need their own AE_EMU_DIR and AE_EMU_PORT.
GDB_PORT = int(os.environ.get("AE_EMU_PORT", "2346"))
# A call in the main loop, right where it counts its passes (G+0); and memory of the kernel that stays empty.
TICK_CALL, TICK_ORIG = 0x8005C09C, 0x0C0230E4   # jal 0x8008C390
TICK_COUNT, TICK_SEEN, TICK_CODE = 0x8000FF80, 0x8000FF84, 0x8000FF88
LOOPS = 0x800EC350              # passes of the main loop so far

# ---------------------------------------------------------------- settings ---

OVERRIDES = {
    "Main": {"ConfirmPowerOff": "false", "SaveStateOnExit": "false", "PauseOnFocusLoss": "false",
             "StartPaused": "false", "InhibitScreensaver": "false", "EnableDiscordPresence": "false",
             "SetupWizardIncomplete": "false", "CreateSaveStateBackups": "false",
             # Booting takes ~90 s at 1x. Keep 1 for tests that depend on real time.
             "EmulationSpeed": os.environ.get("AE_EMU_SPEED", "1"),
             "DisableBackgroundInput": "false", "HideMainWindowWhenRunning": "false",
             "StartFullscreen": "false", "RenderToSeparateWindow": "false"},
    "AutoUpdater": {"CheckAtStartup": "false"},
    "Cheevos": {"Enabled": "false", "ChallengeMode": "false"},
    "GameList": {"RecursivePaths": ""},
    "BIOS": {"SearchDirectory": "bios", "PatchFastBoot": "true"},
    "GPU": {"Renderer": "Software", "ResolutionScale": "1", "PGXPEnable": "false"},
    "Display": {"ScreenshotMode": "InternalResolution", "ShowFPS": "false", "VSync": "false",
                "ShowOSDMessages": "false", "ShowStatusIndicators": "false"},
    # With AE_SOUND_OUT=<file> the sound goes into that file (soundtap.c); the loudspeaker stays silent either way.
    # Otherwise no audio device at all: when macOS' audio service hung (2026-12-28), every new start hung with it.
    "Audio": {"Backend": "Cubeb" if os.environ.get("AE_SOUND_OUT") else "Null",
              "OutputMuted": "false" if os.environ.get("AE_SOUND_OUT") else "true",
              "OutputVolume": os.environ.get("AE_SOUND_VOLUME", "100")},
    "InputSources": {"SDL": "false"},
    "Debug": {"EnableGDBServer": "true", "GDBServerPort": str(GDB_PORT)},
    "Logging": {"LogToFile": "true", "LogLevel": "Info"},
    "Pad1": None,  # replaced wholesale below
}
PAD1 = {"Type": "AnalogController", "ForceAnalogOnReset": "true", "AnalogDPadInDigitalMode": "true",
        "Up": "Keyboard/Up", "Down": "Keyboard/Down", "Left": "Keyboard/Left", "Right": "Keyboard/Right",
        "Cross": "Keyboard/X", "Circle": "Keyboard/C", "Square": "Keyboard/Z", "Triangle": "Keyboard/S",
        "Start": "Keyboard/Return", "Select": "Keyboard/Backspace",
        "L1": "Keyboard/Q", "R1": "Keyboard/E", "L2": "Keyboard/1", "R2": "Keyboard/3"}


def _parse_ini(text):
    secs, cur = {}, None
    for line in text.splitlines():
        m = re.match(r"^\[(.+)\]\s*$", line)
        if m:
            cur = secs.setdefault(m.group(1), {})
        elif cur is not None and " = " in line:
            k, v = line.split(" = ", 1)
            cur[k.strip()] = v
    return secs


def write_settings():
    base = _parse_ini(open(USER_SETTINGS).read()) if os.path.exists(USER_SETTINGS) else {}
    for sec, kv in OVERRIDES.items():
        if kv is None:
            base[sec] = dict(PAD1)
        else:
            base.setdefault(sec, {}).update(kv)
    out = []
    for sec, kv in base.items():
        out.append("[%s]" % sec)
        out += ["%s = %s" % (k, v) for k, v in kv.items()]
        out.append("")
    with open(os.path.join(BIN_DIR, "settings.ini"), "w") as f:
        f.write("\n".join(out))


def _mark_background():
    """Mark our private copy as a background app (no Dock icon, never made the front app on launch)."""
    plist = os.path.join(APP, "Contents", "Info.plist")
    with open(plist, "rb") as f:
        info = plistlib.load(f)
    want = os.environ.get("AE_EMU_SHOW") != "1"
    if bool(info.get("LSUIElement")) == want:
        return
    # The old signature covers Info.plist. Sign the program by itself, outside the app folder
    # (codesign refuses the settings files that a portable copy keeps next to it).
    alone = os.path.join(WORK, "DuckStation.signing")
    shutil.copy2(EXE, alone)
    subprocess.check_call(["codesign", "-f", "-s", "-", alone], stderr=subprocess.DEVNULL)
    os.replace(alone, EXE)
    info["LSUIElement"] = want
    with open(plist, "wb") as f:
        plistlib.dump(info, f)


def setup(force=False):
    """Create the portable DuckStation copy (idempotent)."""
    if force and os.path.exists(APP):
        shutil.rmtree(APP)
    if not os.path.exists(EXE):
        os.makedirs(WORK, exist_ok=True)
        subprocess.check_call(["ditto", SRC_APP, APP])
    _mark_background()
    open(os.path.join(BIN_DIR, "portable.txt"), "a").close()
    os.makedirs(os.path.join(BIN_DIR, "bios"), exist_ok=True)
    for fn in os.listdir(USER_BIOS_DIR):
        dst = os.path.join(BIN_DIR, "bios", fn)
        if not os.path.exists(dst):
            shutil.copy(os.path.join(USER_BIOS_DIR, fn), dst)
    write_settings()


# --------------------------------------------------------------- GDB client ---

class GDB:
    """Minimal GDB Remote Serial Protocol client."""

    def __init__(self, host="127.0.0.1", port=GDB_PORT, timeout=10.0):
        self.s = socket.create_connection((host, port), timeout=timeout)
        self.buf = b""
        self.noack = False
        self.running = False  # DuckStation pauses the system when a client connects

    def close(self):
        try:
            self.s.close()
        except OSError:
            pass

    def _recv_more(self):
        d = self.s.recv(65536)
        if not d:
            raise ConnectionError("gdb stub closed connection")
        self.buf += d

    def _read_packet(self):
        while True:
            # drop acks / noise before '$'
            i = self.buf.find(b"$")
            if i < 0:
                self.buf = b""
                self._recv_more()
                continue
            self.buf = self.buf[i:]
            j = self.buf.find(b"#")
            if j < 0 or len(self.buf) < j + 3:
                self._recv_more()
                continue
            body, cs = self.buf[1:j], self.buf[j + 1:j + 3]
            self.buf = self.buf[j + 3:]
            if not self.noack:
                ok = (sum(body) & 0xFF) == int(cs, 16)
                self.s.sendall(b"+" if ok else b"-")
                if not ok:
                    continue
            return body.decode("latin-1")

    def send_raw(self, data):
        if isinstance(data, str):
            data = data.encode("latin-1")
        self.s.sendall(b"$" + data + b"#%02x" % (sum(data) & 0xFF))

    def cmd(self, data, timeout=None):
        old = self.s.gettimeout()
        if timeout is not None:
            self.s.settimeout(timeout)
        try:
            self.send_raw(data)
            while True:
                r = self._read_packet()
                # a late stop reply (e.g. ^C racing a breakpoint) is never a valid
                # answer to m/M/g/P/Z/q packets; drop it
                if data != "?" and re.fullmatch(r"[ST][0-9a-fA-F]{2}.*", r):
                    continue
                return r
        finally:
            self.s.settimeout(old)

    # -- high level
    def read_mem(self, addr, size):
        out = b""
        while size > 0:
            n = min(size, 0x800)
            r = self.cmd("m%x,%x" % (addr, n))
            if r.startswith("E") and len(r) == 3:
                raise IOError("read error %s at %08x" % (r, addr))
            out += bytes.fromhex(r)
            addr += n
            size -= n
        return out

    def write_mem(self, addr, data):
        while data:
            chunk, data = data[:0x400], data[0x400:]
            r = self.cmd("M%x,%x:%s" % (addr, len(chunk), chunk.hex()))
            if r != "OK":
                raise IOError("write error %r at %08x" % (r, addr))
            addr += len(chunk)

    def r32(self, a):
        return struct.unpack("<I", self.read_mem(a, 4))[0]

    def r16(self, a):
        return struct.unpack("<H", self.read_mem(a, 2))[0]

    def w32(self, a, v):
        self.write_mem(a, struct.pack("<I", v & 0xFFFFFFFF))

    def w16(self, a, v):
        self.write_mem(a, struct.pack("<H", v & 0xFFFF))

    def regs(self):
        """MIPS registers. NB: DuckStation's 'g' reply uses the classic GDB MIPS
        order (r0-r31, sr, lo, hi, bad, cause, pc), not its target.xml order."""
        h = self.cmd("g")
        if not re.fullmatch(r"[0-9a-fA-Fx]+", h):  # stray stop packet, retry once
            h = self.cmd("g")
        if not re.fullmatch(r"[0-9a-fA-Fx]+", h):
            raise IOError("bad register reply %r" % h[:80])
        h = h.replace("x", "0")  # 'xx' = register unavailable
        vals = [struct.unpack("<I", bytes.fromhex(h[i:i + 8]))[0] for i in range(0, len(h), 8)]
        names = ["r%d" % i for i in range(32)] + ["sr", "lo", "hi", "bad", "cause", "pc"]
        return dict(zip(names, vals))

    def poll_stop(self):
        """Non-blocking: return a pending stop reply (breakpoint hit) or None."""
        old = self.s.gettimeout()
        self.s.settimeout(0.0)
        try:
            self._recv_more()
        except (BlockingIOError, socket.timeout):
            pass
        finally:
            self.s.settimeout(old)
        if b"$" in self.buf and b"#" in self.buf[self.buf.find(b"$"):]:
            self.running = False
            return self._read_packet()
        return None

    def halt(self):
        """Interrupt a running target; returns stop reply."""
        if not self.running:
            return None
        r = self.poll_stop()
        if r is not None:
            return r
        self.s.sendall(b"\x03")
        r = self._read_packet()
        self.running = False
        return r

    def cont(self):
        """Resume; does not wait for a stop reply."""
        if not self.running:
            self.send_raw("c")
            self.running = True

    def wait_stop(self, timeout=None):
        old = self.s.gettimeout()
        self.s.settimeout(timeout)
        try:
            r = self._read_packet()
            self.running = False
            return r
        finally:
            self.s.settimeout(old)

    def set_bp(self, addr, kind=0):
        """kind 0 = exec breakpoint, 2 = write watch, 3 = read watch, 4 = access watch."""
        return self.cmd("Z%d,%x,4" % (kind, addr))

    def clear_bp(self, addr, kind=0):
        return self.cmd("z%d,%x,4" % (kind, addr))


# -------------------------------------------------------------- game facts ---

VSYNC_COUNTER = 0x800A9BB0     # u32, +1 per vblank (60 Hz)
PAD_RAW1 = 0x800E52D0          # libpad receive buffer port 1: status, id(0x73), btn hi, btn lo, rx, ry, lx, ly
PAD_HELD = 0x800E5478          # u32 decoded held buttons pad 1 (active high, PADxxx layout)
PAD_EDGE = 0x800E5480          # u32 held XOR previous-held (pressed = HELD & EDGE)
DEMO_FLAG = 0x800A8A58         # nonzero while an attract-mode demo replays recorded input
PAD_PATCH = 0x800133F0         # in pad-update routine 0x8001325C
# Bytes at the very start of memory that neither the BIOS nor the game uses (0x40 on: an exception nobody raises).
PAD_WORD, STICK_BYTES = 0x54, 0x50
PAD_ORIG = bytes.fromhex("00120200" "27206200")  # sll v0,v0,8 ; nor a0,v1,v0

GAME = 0x800F4350              # 0x800EC350 + 0x8000 (global game state, second half)
AREA_ID = GAME + 0x126         # u16 current area id (index into area table 0x800A81B0)
STAGE_ID = GAME + 0x124        # u16 stage number (low half of area-table info word)
ENTRANCE = GAME + 0x12A        # u16 entrance/spawn index within the area
GAME_MODE = GAME + 0x12C       # u16; low byte = mode (3 = in gameplay), 0x6000 = flags

AREA_TABLE = 0x800A81B0       # 0x68 x {u32 recordChain, u32 info(stage | era<<16)}
SET_MODE = 0x8005D100          # SetGameMode(mode, area, entrance)
LOAD_AREA_FILES = 0x80011104   # LoadAreaFiles(kind, index, ...): kind 1 = area table, 0 = misc lists
INGAME_MAIN = 0x8005BF70       # program-table entry for gameplay; does SetGameMode(1, *AREA_ID, 0)
EXIT_CHECK = 0x80010D80        # returns (area<<8 | entrance) of the exit Spike touches, or -1
EXIT_CHECK_ORIG = bytes.fromhex("d8ffbd27" "2000b4af")  # addiu sp,sp,-0x28 ; sw s4,0x20(sp)

BUTTONS = {"L2": 0x0001, "R2": 0x0002, "L1": 0x0004, "R1": 0x0008,
           "TRIANGLE": 0x0010, "CIRCLE": 0x0020, "CROSS": 0x0040, "SQUARE": 0x0080,
           "SELECT": 0x0100, "L3": 0x0200, "R3": 0x0400, "START": 0x0800,
           "UP": 0x1000, "RIGHT": 0x2000, "DOWN": 0x4000, "LEFT": 0x8000}


def buttons_mask(b):
    if isinstance(b, int):
        return b
    if isinstance(b, str):
        b = [b]
    m = 0
    for name in b:
        m |= BUTTONS[name.upper()]
    return m


# ------------------------------------------------------------------ process ---

WINLIST_SRC = r'''
import CoreGraphics
import Foundation
let pidFilter = CommandLine.arguments.count > 1 ? Int(CommandLine.arguments[1]) : nil
let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
for w in list {
  let pid = w[kCGWindowOwnerPID as String] as! Int
  if let p = pidFilter, p != pid { continue }
  let b = w[kCGWindowBounds as String] as! [String: Any]
  let name = w[kCGWindowName as String] as? String ?? ""
  let layer = w[kCGWindowLayer as String] as! Int
  let onscreen = w[kCGWindowIsOnscreen as String] as? Bool ?? false
  print("\(w[kCGWindowNumber as String]!)\t\(pid)\t\(layer)\t\(onscreen)\t\(b["Width"]!)\t\(b["Height"]!)\t\(name)")
}
'''
WINLIST = os.path.join(WORK, "winlist")


def _winlist_bin():
    if not os.path.exists(WINLIST):
        src = WINLIST + ".swift"
        with open(src, "w") as f:
            f.write(WINLIST_SRC)
        subprocess.check_call(["swiftc", "-O", src, "-o", WINLIST])
    return WINLIST


def _library(name, *more):
    """Compiles one of the small libraries for the harness's DuckStation copies."""
    src = os.path.join(os.path.dirname(os.path.abspath(__file__)), name)
    lib = os.path.join(WORK, os.path.splitext(name)[0] + ".dylib")
    if not os.path.exists(lib) or os.path.getmtime(lib) < os.path.getmtime(src):
        subprocess.check_call(["clang", "-dynamiclib", "-O2", "-arch", "arm64", "-arch", "x86_64", *more, src, "-o", lib])
    return lib


SHARED = os.path.join(WORK, "memory.bin")
# Programs, and tables between them: the executable, and what is loaded for screens and rooms.
CODE = ((0x0, 0x10), (0x80, 0xA8000), (0x10C000, 0x160000))


def _hidden_env():
    """Environment that shares the console's memory with us (sharemem.c), and keeps the emulator behind the desktop (hidewin.m)."""
    libs = [_library("sharemem.c")]
    env = dict(os.environ, AE_EMU_SHARE=SHARED)
    if os.environ.get("AE_SOUND_OUT"):
        libs.append(_library("soundtap.c", "-framework", "AudioToolbox"))
    if os.environ.get("AE_EMU_SHOW") != "1":
        libs.append(_library("hidewin.m", "-fobjc-arc", "-framework", "AppKit"))
        env["QT_MAC_DISABLE_FOREGROUND_APPLICATION_TRANSFORM"] = "1"
    return dict(env, DYLD_INSERT_LIBRARIES=":".join(libs))


class Emu:
    """One DuckStation instance + GDB connection."""

    def __init__(self):
        self.proc = None
        self.gdb = None
        self.t0 = None
        self.bps = {}       # addr -> callback(emu, regs) ; return True to remove bp
        self.stops = []     # log of (time, pc) breakpoint stops

    # -- breakpoints / run loop ----------------------------------------------
    def add_bp(self, addr, callback):
        """Exec breakpoint; callback(emu, regs) runs while halted. Return True to auto-remove."""
        with self.halted() as g:
            r = g.set_bp(addr)
            if r != "OK":
                raise IOError("Z0 refused: %r" % r)
        self.bps[addr] = callback

    def remove_bp(self, addr):
        with self.halted() as g:
            g.clear_bp(addr)
        self.bps.pop(addr, None)

    def _service_stop(self, reply):
        """Called while halted after a stop reply; runs the bp callback."""
        g = self.gdb
        regs = g.regs()
        pc = regs["pc"]
        self.stops.append((time.time(), pc, reply))
        cb = self.bps.get(pc)
        if cb is not None and cb(self, regs):
            g.clear_bp(pc)
            self.bps.pop(pc, None)

    def set_reg(self, idx_or_name, value):
        """Write one register while halted ('P' packet); names as in GDB.regs()."""
        names = ["r%d" % i for i in range(32)] + ["sr", "lo", "hi", "bad", "cause", "pc"]
        idx = names.index(idx_or_name) if isinstance(idx_or_name, str) else idx_or_name
        r = self.gdb.cmd("P%x=%s" % (idx, struct.pack("<I", value & 0xFFFFFFFF).hex()))
        if r != "OK":
            raise IOError("P refused: %r" % r)

    def run(self, seconds):
        """Let the emulator run for `seconds` of wall time, servicing breakpoints."""
        g = self.gdb
        end = time.time() + seconds
        g.cont()
        while True:
            rem = end - time.time()
            if rem <= 0:
                break
            try:
                r = g.wait_stop(rem)
            except (socket.timeout, TimeoutError):
                break
            self._service_stop(r)
            g.cont()

    # -- lifecycle
    def launch(self, cue_path=CUE, fastboot=True, extra=()):
        setup()
        if subprocess.run(["lsof", "-nP", "-iTCP:%d" % GDB_PORT, "-sTCP:LISTEN"],
                          capture_output=True).stdout:
            raise RuntimeError("port %d already in use (another harness instance?)" % GDB_PORT)
        args = [EXE, "-batch", "-nofullscreen"] + (["-fastboot"] if fastboot else []) + list(extra)
        args += ["--", cue_path]
        self.log = open(os.path.join(WORK, "duckstation.stdout.log"), "w")
        self.proc = subprocess.Popen(args, stdout=self.log, stderr=subprocess.STDOUT, env=_hidden_env())
        self.t0 = time.time()
        return self

    @classmethod
    def attach(cls):
        """Attach to an already running harness instance (found by its app path)."""
        e = cls()
        pid = int(subprocess.check_output(["pgrep", "-f", EXE]).split()[0])
        e.proc = _Pid(pid)
        e.t0 = 0            # its shared memory file is older than we are
        e.wait_for_gdb(5)
        return e

    def wait_for_gdb(self, timeout=30):
        end = time.time() + timeout
        while time.time() < end:
            try:
                self.gdb = GDB()
                self.gdb.cmd("qSupported:swbreak+")
                self.gdb.cmd("?")
                return self.gdb
            except OSError:
                time.sleep(0.25)
        raise TimeoutError("GDB stub did not come up")

    def quit(self):
        if self.gdb:
            try:
                self.gdb.cont()
            except OSError:
                pass
            self.gdb.close()
            self.gdb = None
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(5)
        self.proc = None
        self._ram = None
        if os.path.exists(SHARED):
            os.remove(SHARED)

    # -- memory (what goes through the debugger halts the CPU; every helper leaves it running)
    def halted(self):
        return _Halted(self)

    frozen_depth = 0

    def frozen(self):
        return _Frozen(self)

    @property
    def ram(self):
        """The console's 2 MB of memory, shared with the running emulator (sharemem.c); None without."""
        if self._ram is None and self.proc and os.path.exists(SHARED) and os.path.getmtime(SHARED) >= self.t0 - 1 and os.path.getsize(SHARED) >= 0x200000:
            with open(SHARED, "r+b") as f:
                self._ram = mmap.mmap(f.fileno(), 0x200000)
        return self._ram

    _ram = None
    t0 = 0

    def read_mem(self, addr, size):
        a = addr & 0x1FFFFFFF
        if a + size <= 0x200000 and self.ram is not None:
            return self.ram[a:a + size]
        with self.halted():
            return self.gdb.read_mem(addr, size)

    def write_mem(self, addr, data):
        """Program code has to go through the emulator, or it goes on running what it made of the old code."""
        a = addr & 0x1FFFFFFF
        if a + len(data) <= 0x200000 and self.ram is not None and not any(lo <= a < hi for lo, hi in CODE):
            return self.poke(addr, data)
        with self.halted():
            self.gdb.write_mem(addr, data)

    def poke(self, addr, data):
        a = addr & 0x1FFFFFFF
        self.ram[a:a + len(data)] = bytes(data)

    def r16(self, a):
        return struct.unpack("<H", self.read_mem(a, 2))[0]

    def r32(self, a):
        return struct.unpack("<I", self.read_mem(a, 4))[0]

    def w16(self, a, v):
        self.write_mem(a, struct.pack("<H", v & 0xFFFF))

    def w32(self, a, v):
        self.write_mem(a, struct.pack("<I", v & 0xFFFFFFFF))

    # -- screenshots
    def window_id(self):
        out = subprocess.check_output([_winlist_bin(), str(self.proc.pid)]).decode()
        best = None
        for line in out.splitlines():
            wid, pid, layer, onscreen, w, h, name = (line.split("\t") + [""])[:7]
            if layer in ("0", "-2147483624") and onscreen == "true" and float(h) > 100:
                if best is None or float(w) * float(h) > best[1]:
                    best = (int(wid), float(w) * float(h))
        if not best:
            raise RuntimeError("DuckStation window not found")
        return best[0]

    def screenshot(self, path, crop=True):
        """Capture the emulator window (works while it is behind other windows)."""
        subprocess.check_call(["screencapture", "-x", "-o", "-l", str(self.window_id()), path])
        if crop:
            _crop_black(path)
        return path


    # -- timing / input ------------------------------------------------------
    def vcount(self):
        """60 Hz counter (increments every vblank; found by RAM diffing)."""
        return self.r32(VSYNC_COUNTER)

    def wait_frames(self, n, poll=0.02, stall=20):
        """Wait `n` game frames. Raises when the game stops counting for `stall` seconds (it crashed)."""
        if self.exact:
            return self.ticks(max(1, round(n / 2)), stall)
        now = self.vcount()
        target, last, since = now + n, now, time.time()
        while now < target:
            self.run(poll)
            now = self.vcount()
            if now != last:
                last, since = now, time.time()
            elif time.time() - since > stall:
                raise TimeoutError("the game stopped running (crash?)")

    # True: wait_frames counts passes of the main loop and leaves the game standing still, so that what a
    # script does no longer depends on how fast (or how busy) the computer is. Use it inside `frozen()`.
    _exact = False

    @property
    def exact(self):
        return self._exact

    @exact.setter
    def exact(self, on):
        self._exact = on
        if not on:
            self._let_go()

    holding = False

    def _let_go(self):
        if self.holding:
            self.poke(TICK_COUNT, struct.pack("<I", 0x7FFFFFFF))
            self.holding = False

    def _peek(self, a):
        return struct.unpack_from("<I", self.ram, a & 0x1FFFFF)[0]

    def _until(self, done, stall, what):
        end, n = time.time() + stall, 0
        while not done():
            n += 1
            if n % 16 == 0 or not self.gdb.running:
                # A breakpoint of the harness may fire while the game runs.
                r = self.gdb.poll_stop() if self.gdb.running else None
                if r is not None:
                    self._service_stop(r)
                self.gdb.cont()
                if time.time() > end:
                    raise TimeoutError("the game stopped running (crash?): " + what)
            time.sleep(0.0004)

    def ticks(self, n, stall=20):
        """Let the game do exactly `n` passes of its main loop (30 a second), then hold it there.

        Stopping the emulator costs 50 ms, so the game stops itself: a few instructions in memory nobody
        uses, called from the main loop, wait until a count is there and take one off for each pass."""
        g = self.gdb
        if self.ram is None:
            raise RuntimeError("the emulator does not share its memory (sharemem.c)")
        if self._peek(TICK_CALL) == TICK_ORIG:
            hi, lo = 0x3C080000 | ((TICK_COUNT + 0x8000) >> 16), lambda op, a: op | (a & 0xFFFF)
            if any(self.read_mem(TICK_COUNT, 0x40)):
                raise RuntimeError("the memory for counting ticks is in use")
            code = [hi, lo(0x8D090000, TICK_SEEN), 0, 0x25290001, lo(0xAD090000, TICK_SEEN),
                    lo(0x8D090000, TICK_COUNT), 0, 0x1120FFFD, 0x2529FFFF,       # wait while the count is 0
                    0x08000000 | (TICK_ORIG & 0x3FFFFFF), lo(0xAD090000, TICK_COUNT)]
            with self.halted():
                g.write_mem(TICK_CODE, struct.pack("<%dI" % len(code), *code))
                g.w32(TICK_CALL, 0x0C000000 | ((TICK_CODE & 0xFFFFFFF) >> 2))
        elif self._peek(TICK_CALL) != 0x0C000000 | ((TICK_CODE & 0xFFFFFFF) >> 2):
            raise RuntimeError("the main loop is not in memory")
        if not self.holding:
            seen = self._peek(TICK_SEEN)

            look, last = [time.time() + 0.5], [None]

            def held():
                if self._peek(TICK_COUNT):
                    self.poke(TICK_COUNT, bytes(4))
                    return False
                now = self._peek(TICK_SEEN)
                if now != seen:
                    # Twice the same: the game may just have been taking one off the old count.
                    if now == last[0]:
                        return True
                    last[0] = now
                    return False
                # Let go and held again before the emulator noticed: then it has been waiting there all along.
                if time.time() > look[0]:
                    look[0] = time.time() + 0.5
                    with self.halted():
                        return TICK_CODE <= g.regs()["pc"] < TICK_CODE + 0x2C
                return False
            self.poke(TICK_COUNT, bytes(4))
            try:
                self._until(held, stall, "it never came to its main loop")
            except TimeoutError:
                # A film or a loading: let go again, or the game would wait for ever once it is back in its main loop.
                self.poke(TICK_COUNT, struct.pack("<I", 0x7FFFFFFF))
                raise
            self.holding = True
            n -= 1
        if n > 0:
            to = (self._peek(TICK_SEEN) + n) & 0xFFFFFFFF
            self.poke(TICK_COUNT, struct.pack("<I", n))
            # Not "==": on a busy computer this look can come late, and the game may be one pass further already.
            self._until(lambda: (self._peek(TICK_SEEN) - to) & 0xFFFFFFFF < 0x80000000, stall, "%d ticks" % n)

    def set_buttons(self, mask):
        """Force the game's decoded pad-1 'held' word to `mask` (PADxxx bits): instead of
        `sll v0,v0,8 ; nor a0,v1,v0` at 0x800133F0 it loads the word from PAD_WORD.
        Real controller input is ignored while patched."""
        self.poke(PAD_WORD, struct.pack("<H", mask & 0xFFFF))
        if self._peek(PAD_PATCH) != 0x94040000 | PAD_WORD:
            self.write_mem(PAD_PATCH, struct.pack("<II", 0x94040000 | PAD_WORD, 0))   # lhu a0,PAD_WORD(zero)

    def restore_pad(self):
        self.write_mem(PAD_PATCH, PAD_ORIG)

    def press(self, buttons, frames=6, release_frames=6):
        """Hold `buttons` (mask or list of names) for `frames` vblanks, then release."""
        mask = buttons_mask(buttons)
        self.set_buttons(mask)
        self.wait_frames(frames)
        self.set_buttons(0)
        self.wait_frames(release_frames)


# ------------------------------------------------------------ game helpers ---

def boot_to_gameplay(emu, area=None, timeout=240, log=print):
    """From power-on: mash START through intros/title (title default = NEW GAME on
    an empty memory card) until the gameplay program starts. If `area` is given,
    the New-Game load of area 1 is redirected to `area` (LoadAreaFiles breakpoint).
    Returns seconds from call to gameplay-start."""
    t0 = time.time()
    st = {}

    def on_ingame(e, r):
        st["t"] = time.time() - t0
        if area is not None:
            e.gdb.w16(AREA_ID, area)
        return True

    def on_load(e, r):
        if area is not None and r["r4"] == 1 and r["r5"] != area:
            e.set_reg("r5", area)
            e.gdb.w16(AREA_ID, area)
            log("  LoadAreaFiles(1, %#x) redirected to %#x" % (r["r5"], area))
        return False

    emu.add_bp(INGAME_MAIN, on_ingame)
    emu.add_bp(LOAD_AREA_FILES, on_load)
    try:
        while "t" not in st:
            if time.time() - t0 > timeout:
                raise TimeoutError("gameplay not reached")
            emu.run(1.0)
            if "t" not in st:
                emu.press("START", 4, 6)
    finally:
        for a in (INGAME_MAIN, LOAD_AREA_FILES):
            if a in emu.bps:
                emu.remove_bp(a)
    wait_gameplay(emu, area)
    return time.time() - t0


def wait_gameplay(emu, area=None, timeout=60, settle=1.5):
    """Wait until mode byte is 3/4/5 (gameplay) [and AREA_ID == area], then `settle` s."""
    end = time.time() + timeout
    while time.time() < end:
        with emu.halted() as g:
            a, m = g.r16(AREA_ID), g.r16(GAME_MODE) & 0xFF
        if m in (3, 4, 5) and (area is None or a == area):  # 4/5 = standing near an exit (preloading)
            emu.run(settle)
            return True
        emu.run(0.25)
    raise TimeoutError("gameplay in area %r not reached (area=%#x mode=%#x)" % (area, a, m))


def area_loadable(emu, area):
    """Area-table entry (0x800A81B0 + 8*id) has a non-null record chain.
    False for 0x00, 0x34, 0x59 (the game would hang in mode 6)."""
    import aelib  # reads the table from the EXE on the (read-only) disc image
    return 0 <= area <= 0x67 and aelib.u32(AREA_TABLE + 8 * area) != 0


def warp_to_area(emu, area, entrance=0, timeout=60):
    """In-game warp: temporarily patch the exit-check function 0x80010D80 to
    `jr ra; li v0, area<<8|entrance`, so the game believes Spike is standing in an
    exit to `area` and runs its own transition (modes 4/5 -> 6 -> 2 -> 3).
    The modes 4/5 re-check the exit, so the patch stays until a breakpoint on
    SetGameMode sees mode 2 ("parse new level"); the original code is restored
    inside that breakpoint, before the game can re-trigger the exit."""
    if not area_loadable(emu, area):
        raise ValueError("area %#x has no load record chain (unused slot)" % area)
    val = ((area & 0xFF) << 8) | (entrance & 0xFF)
    t0 = time.time()
    st = {}

    def on_setmode(e, r):
        if (r["r4"] & 0xFF) in (1, 2):
            e.gdb.write_mem(EXIT_CHECK, EXIT_CHECK_ORIG)
            st["restored"] = (r["r4"], r["r5"])
            return True
        return False

    start = emu.r16(AREA_ID)
    emu.add_bp(SET_MODE, on_setmode)
    emu.write_mem(EXIT_CHECK, struct.pack("<II", 0x03E00008, 0x24020000 | val))
    try:
        end = time.time() + timeout
        while "restored" not in st:
            # On a busy computer the message about that stop can get lost. The game is in the new room all the same.
            if emu.ram is not None and start != area and emu.r16(AREA_ID) == area and emu.r16(GAME_MODE) & 0xFF in (3, 4, 5):
                break
            if time.time() > end:
                raise TimeoutError("warp to %#x: SetGameMode(2) never called" % area)
            emu.run(0.25)
    finally:
        if "restored" not in st:
            emu.write_mem(EXIT_CHECK, EXIT_CHECK_ORIG)
        if SET_MODE in emu.bps:
            emu.remove_bp(SET_MODE)
    wait_gameplay(emu, area, timeout=timeout)
    return time.time() - t0


class _Pid:
    """Minimal Popen stand-in for attach()."""

    def __init__(self, pid):
        self.pid = pid

    def poll(self):
        try:
            os.kill(self.pid, 0)
            return None
        except OSError:
            return 0

    def terminate(self):
        os.kill(self.pid, 15)

    def kill(self):
        os.kill(self.pid, 9)

    def wait(self, timeout=None):
        end = time.time() + (timeout or 1e9)
        while self.poll() is None:
            if time.time() > end:
                raise subprocess.TimeoutExpired("pid", timeout)
            time.sleep(0.1)


for _f in (boot_to_gameplay, wait_gameplay, warp_to_area, area_loadable):
    setattr(Emu, _f.__name__, _f)


class _Halted:
    def __init__(self, emu):
        self.e = emu

    def __enter__(self):
        g = self.e.gdb
        if g.running:
            r = g.halt()
            if r and not r.startswith("S02") and self.e.bps:
                self.e._service_stop(r)   # a breakpoint fired before our interrupt
        return g

    def __exit__(self, *a):
        if not self.e.frozen_depth:
            self.e.gdb.cont()


class _Frozen(_Halted):
    """The game stands still for the whole block, however many reads and writes are in it."""

    def __enter__(self):
        g = super().__enter__()
        self.e.frozen_depth += 1
        return g

    def __exit__(self, *a):
        self.e.frozen_depth -= 1
        if not self.e.frozen_depth:
            self.e._let_go()
        super().__exit__(*a)


def _crop_black(path):
    """Crop window chrome + black borders down to the game picture (needs Pillow)."""
    try:
        from PIL import Image
    except ImportError:
        return
    im = Image.open(path).convert("RGB")
    w, h = im.size
    # drop title bar (top ~5%) and status bar (bottom ~4%)
    im = im.crop((0, int(h * 0.05), w, int(h * 0.955)))
    bbox = im.point(lambda v: 255 if v > 12 else 0).getbbox()
    if bbox:
        im = im.crop(bbox)
    im.save(path)


# --------------------------------------------------------------------- CLI ---

def selftest(outdir=WORK, area=2, warp=3):
    """Boot -> gameplay (redirected to `area`) -> in-game warp to `warp`; screenshots."""
    import aelib
    e = Emu().launch()
    try:
        e.wait_for_gdb()
        t = e.boot_to_gameplay(area)
        print("boot -> gameplay in area %#x: %.1f s" % (e.r16(AREA_ID), t))
        ok = e.read_mem(0x80011970, 64) == aelib.exe()[aelib.a2o(0x80011970):][:64]
        print("RAM == EXE bytes @0x80011970:", ok)
        print(e.screenshot(os.path.join(outdir, "selftest_area%02x.png" % area)))
        t = e.warp_to_area(warp)
        print("warp -> area %#x: %.1f s" % (e.r16(AREA_ID), t))
        print(e.screenshot(os.path.join(outdir, "selftest_area%02x.png" % warp)))
    finally:
        e.quit()


def survey(outdir, ids=None):
    """Warp through `ids` (default: every loadable area), one screenshot per area.
    Reboots after a failed warp. Returns {id: seconds or error string}."""
    ids = [a for a in (ids or range(0x68)) if area_loadable(None, a)]
    os.makedirs(outdir, exist_ok=True)
    res = {}
    e = launch()
    try:
        e.boot_to_gameplay()
        for a in ids:
            try:
                res[a] = round(e.warp_to_area(a, timeout=40), 1)
                e.run(1.5)
                e.screenshot(os.path.join(outdir, "area_%02x.png" % a))
            except Exception as ex:  # noqa: BLE001 - keep sweeping
                res[a] = "FAIL: %s" % ex
                e.quit()
                e = launch()
                e.boot_to_gameplay()
            print("%02x %s" % (a, res[a]), flush=True)
    finally:
        e.quit()
    return res


def launch(cue_path=CUE, **kw):
    """Module-level convenience: start DuckStation on `cue_path`, return a connected Emu."""
    if not os.path.isfile(cue_path):
        raise FileNotFoundError(f"No disc image at {cue_path!r}")
    e = Emu().launch(cue_path, **kw)
    try:
        e.wait_for_gdb()
    except BaseException:
        e.quit()
        raise
    return e


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    if len(sys.argv) > 1 and sys.argv[1] == "selftest":
        selftest()
    elif len(sys.argv) > 2 and sys.argv[1] == "survey":
        survey(sys.argv[2], [int(x, 16) for x in sys.argv[3:]] or None)
    else:
        print(__doc__)
