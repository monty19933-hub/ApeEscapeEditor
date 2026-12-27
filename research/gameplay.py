"""Gameplay-level test helpers for Ape Escape (USA, SCUS-94423), on top of emu.py.

Analog input, player position, closed-loop walking, item/monkey RAM and
end-to-end tests. RAM map + evidence: docs/re/gameplay-ram.md.

Run a separate instance from the default harness:
    AE_EMU_DIR=research/.emu-agent AE_EMU_PORT=2347 \
        research/.venv/bin/python research/gameplay.py collect OUTDIR [--cue X.cue]
Commands: walk OUTDIR | collect OUTDIR [--cue] | capture OUTDIR [--cue] | monkeys [--cue]
          boot [--cue] [--area N]  (leave instance running; others then attach)
"""
import math
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu  # noqa: E402

# ------------------------------------------------------------ analog input ---
# 0x8001300C (called once per vblank from 0x8005CF98 unless a demo replays) copies
# the libpad receive buffer's stick bytes (0x800E52D0 +4 rx,+5 ry,+6 lx,+7 ly;
# 0x00 = left/up, 0x80 = centre, 0xFF = right/down) into a 40-entry ring at
# 0x800E5320 (4 B/entry: rx^0x80, 0x7F-ry, lx^0x80, 0x7F-ly as s8; index at
# 0x800E5490). We let its four `lbu v0,N(a0)` loads read four bytes of ours instead.
STICK_LOADS = {"rx": 0x80013088, "ry": 0x80013098, "lx": 0x800130A8, "ly": 0x800130B8}
STICK_ORIG = {"rx": 0x90820004, "ry": 0x90820005, "lx": 0x90820006, "ly": 0x90820007}
ANALOG_RING = 0x800E5320
ANALOG_RING_IDX = 0x800E5490


def set_sticks(e, lx=0x80, ly=0x80, rx=0x80, ry=0x80):
    """Force raw stick bytes (0..255, 0x80 = centre; x: 0 = left, y: 0 = up/forward)."""
    vals = {"rx": rx, "ry": ry, "lx": lx, "ly": ly}
    e.poke(emu.STICK_BYTES, bytes(int(vals[k]) & 0xFF for k in STICK_LOADS))
    first = 0x90020000 | emu.STICK_BYTES              # lbu v0,STICK_BYTES+n(zero)
    if e._peek(STICK_LOADS["ly"]) != first + 3:
        with e.halted() as g:
            for n, a in enumerate(STICK_LOADS.values()):
                g.w32(a, first + n)


def to_the_rim(angle):
    """Right-stick bytes for a swing towards `angle` (0 = up, clockwise), pushed out as far as the stick goes.

    The game ignores a swing straight up at ry = 1 and takes it at 0 (seen 2026-12-26), so a full push has to reach the
    very edge."""
    s, c = math.sin(angle), math.cos(angle)
    m = max(abs(s), abs(c))
    return tuple(max(0, min(255, int(round(0x80 + 128 * v / m)))) for v in (s, -c))


def restore_sticks(e):
    with e.halted() as g:
        for k, a in STICK_LOADS.items():
            g.w32(a, STICK_ORIG[k])


def set_left_stick_vec(e, sx, sy):
    """sx, sy in [-1, 1]; sy = +1 pushes the stick up (forward).
    Spike runs (30 units per 1/30 s) only if the length the game works out is 127, else he walks
    (15 and less). Forward is 0x7F - ly, so only ly = 0 gives 127: a full push goes past the edge,
    as a real stick does."""
    full = 140 if math.hypot(sx, sy) > 0.99 else 127
    lx = max(0, min(255, int(round(0x80 + sx * full))))
    ly = max(0, min(255, int(round(0x7F - sy * full))))
    set_sticks(e, lx, ly)


# ------------------------------------------------------------------ player ---
PLAYER = 0x800EC1E0            # player object (init 0x80032BBC)
PLAYER_POS16 = PLAYER + 0x1C   # s16 x,y,z
PLAYER_POS32 = PLAYER + 0x24   # i32 x,y,z


def player_pos(e):
    """(x, y, z) game units, Y negative-up."""
    return struct.unpack("<3i", e.read_mem(PLAYER_POS32, 12))


def player_pos16(e):
    return struct.unpack("<3h", e.read_mem(PLAYER_POS16, 6))


def dump(e, addr, size):
    return e.read_mem(addr, size)


def teleport(e, x, y, z):
    """Test shortcut: write Spike's position (i32 copy +0x24 and s16 copy +0x1C,
    which the game keeps ~100 units higher). Put y slightly ABOVE the floor (more
    negative); a y inside geometry gets pushed out sideways."""
    with e.halted() as g:
        g.write_mem(PLAYER_POS32, struct.pack("<3i", x, y, z))
        g.write_mem(PLAYER_POS16, struct.pack("<3h", x, y - 100, z))


# ----------------------------------------------------------------- dialogs ---
# Hint/talk boxes (e.g. the professor's tips in area 2) freeze Spike until CROSS
# advances them. Observed: both words nonzero while a box is open, 0 otherwise.
DIALOG_A = 0x800F4450          # G+0x100
DIALOG_B = 0x800F44A2          # G+0x152


def dialog_open(e):
    return e.r16(DIALOG_A) != 0 or e.r16(DIALOG_B) != 0


def dismiss_dialogs(e, max_presses=12, log=None):
    n = 0
    while n < max_presses and dialog_open(e):
        e.press("CROSS", 4, 16)
        n += 1
    if n and log:
        log("  dismissed dialog (%d x CROSS)" % n)
    return n


# ------------------------------------------------------------- navigation ---
def _wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


CAMERA_YAW = 0x800C0FDC        # s16, 4096 = full turn; 3072 - value = world angle the camera looks (0 = +Z, 1024 = +X)
CAMERA_POS = 0x800F45A8        # 3 x s16 (G+0x258)


def view_yaw(e):
    """World angle (radians, atan2(x, z)) of 'stick up': from the camera to Spike. The camera's own angle in
    memory is an old one after he comes into a room or is moved (seen: 155 degrees off); it only helps when
    the camera is right above him."""
    c, p = struct.unpack("<3h", e.read_mem(CAMERA_POS, 6)), player_pos(e)
    if math.hypot(p[0] - c[0], p[2] - c[2]) > 150:
        return math.atan2(p[0] - c[0], p[2] - c[2])
    v = struct.unpack("<h", e.read_mem(CAMERA_YAW, 2))[0]
    return _wrap((3072 - v) * 2 * math.pi / 4096)


class Steer:
    """Stick steering. The left stick is camera-relative, so the wanted world direction is
    turned by the camera's own direction (`view_yaw`) at every step."""

    def __init__(self, e, phi=None):
        self.e = e
        self.off = 0.0      # correction, learned from where Spike really goes
        self.went = None    # direction of the step before

    def step(self, wx, wz, frames=4, mag=1.0):
        """Push the stick toward world direction (wx, wz) for `frames`."""
        want = math.atan2(wx, wz)
        a = _wrap(want - view_yaw(self.e) + self.off)
        p0 = player_pos(self.e)
        set_left_stick_vec(self.e, mag * math.sin(a), mag * math.cos(a))
        self.e.wait_frames(frames)
        p1 = player_pos(self.e)
        moved = math.hypot(p1[0] - p0[0], p1[2] - p0[2])
        # What is left to learn (fixed cameras) shows only when he runs straight on: at first he still turns.
        # Slower than he walks means that a wall turns him: nothing to learn from that either.
        went = math.atan2(p1[0] - p0[0], p1[2] - p0[2])
        if moved > max(12, frames * 5 * mag):
            if self.went is not None and abs(_wrap(went - self.went)) < 0.12:
                self.off = _wrap(self.off + 0.5 * _wrap(want - went))
            self.went = went
        else:
            self.went = None
        return p1, moved


def walk_to(e, x, z, timeout=20.0, radius=120, steer=None, log=None, stop=True,
            jump_when_stuck=False, mag=1.0):
    """Walk Spike to world (x, z) (game units). Returns (ok, final_pos).
    Dismisses dialog boxes on the way; optionally jumps (R1) when stuck.
    `mag` < ~0.75 tiptoes (the game's stick dead zone is ~40% of full tilt:
    observed ly 0x60 -> no motion, 0x40 -> ~0.5 u/frame, 0x20 -> ~4, 0x00 -> ~16)."""
    s = steer or Steer(e)
    end = time.time() + timeout
    stuck = 0
    ok = False
    p = player_pos(e)
    try:
        while time.time() < end:
            dx, dz = x - p[0], z - p[2]
            dist = math.hypot(dx, dz)
            if dist <= radius:
                ok = True
                break
            if dialog_open(e):
                set_sticks(e)
                dismiss_dialogs(e, log=log)
                continue
            p, moved = s.step(dx, dz, frames=4 if dist > 300 else 2, mag=mag)
            stuck = stuck + 1 if moved < 8 else 0
            if stuck >= 10 and jump_when_stuck:
                if log:
                    log("  stuck at %s, jumping" % (p,))
                e.set_buttons(emu.BUTTONS["R1"])
                s.step(dx, dz, frames=10)
                e.set_buttons(0)
                stuck = 0
                p = player_pos(e)
    finally:
        if stop:
            set_sticks(e)
    p = player_pos(e)
    if log:
        log("  walk_to(%d,%d): %s at %s (dist %.0f)" % (x, z, "reached" if ok else "TIMEOUT", p,
                                                     math.hypot(x - p[0], z - p[2])))
    return ok, p


# ------------------------------------------------------- counters / items ---
G = emu.GAME
CHIPS = G + 0x168              # s16 energy chips 0..99 (item types 3 / 5; 0x80078AE8)
LIVES = G + 0x13C              # u16, +1 per 100 chips / item type 2 (H: lives)
COINS = G + 0x16A              # u16, item type 4, max 60 (H: Specter coins)
COOKIES = PLAYER + 0xE8        # s16 health cookies, max 5 (0x8005E794)
GADGET = PLAYER + 0xF2         # u8 (H: gadget in hand; 0 = Stun Club, 1 = Time Net)
CAUGHT = G + 0x166             # s16 monkeys caught in this stage visit
AREA_MONKEYS = G + 0x184       # s16 monkeys in the current area (= spawn rows)
STAGE_TOTAL = G + 0x186        # s16 monkeys in the whole stage
STAGE_REQUIRED = G + 0x188     # s16 monkeys required to clear the stage
ITM_PTR = G + 0x248            # -> '.ITM' section of the loaded level
MAX_ACTIVE_MONKEYS = 0x800AEB66


def counters(e):
    with e.halted() as g:
        return {"chips": g.r16(CHIPS), "lives": g.r16(LIVES), "coins": g.r16(COINS),
                "cookies": g.r16(COOKIES), "gadget": g.read_mem(GADGET, 1)[0],
                "caught": g.r16(CAUGHT), "area_monkeys": g.r16(AREA_MONKEYS),
                "stage_total": g.r16(STAGE_TOTAL), "stage_required": g.r16(STAGE_REQUIRED),
                "area": g.r16(emu.AREA_ID), "mode": g.r16(emu.GAME_MODE)}


def items(e):
    """.ITM records of the loaded level, read from RAM: [(index, type, (x,y,z))]."""
    with e.halted() as g:
        p = g.r32(ITM_PTR)
        if g.read_mem(p, 4)[1:] != b"ITM":   # the game overwrites the '.' with 'x' once parsed
            return []
        n = g.r16(p + 4)
        raw = g.read_mem(p + 8, 16 * n)
    out = []
    for i in range(n):
        t, x, y, z = struct.unpack_from("<H3h", raw, i * 16)
        if t == 0xFF:
            break
        out.append((i, t, (x, y, z)))
    return out


# ----------------------------------------------------------------- monkeys ---
MONKEYS = 0x800E5500           # 8 actors x 0x250 (spawn loop 0x80039A80)
MONKEY_SIZE = 0x250
NAV_NODES_PTR = 0x800B4D00     # -> nav node array (24 B/node: u32 flags, s16 x,y,z, ...)
NAV_BLOCK_PTR = 0x800B4D0C     # -> nav block (spawn table at +8: 8 rows x 8 s16)
MONKEY_STATES = {0: "waiting", 2: "unused", 3: "caught", 4: "active"}


def monkeys(e):
    """Monkey actors of the current area: index, state byte (+0x7A), position
    (+0x24, i32 x,y,z) and nav-node history (+0xF2, 6 x s16)."""
    n = min(e.r16(AREA_MONKEYS), 8)
    raw = e.read_mem(MONKEYS, MONKEY_SIZE * 8)
    out = []
    for i in range(n):
        b = raw[i * MONKEY_SIZE:(i + 1) * MONKEY_SIZE]
        out.append({"index": i, "state": b[0x7A], "slot": b[0x7B],
                    "pos": struct.unpack_from("<3i", b, 0x24),
                    "nodes": struct.unpack_from("<6h", b, 0xF2)})
    return out


def spawn_rows(e):
    """Spawn table + node positions as the game sees them (RAM):
    [[(node_id, (x,y,z)), ...] per row]."""
    with e.halted() as g:
        nb, nodes = g.r32(NAV_BLOCK_PTR), g.r32(NAV_NODES_PTR)
        tab = struct.unpack("<64h", g.read_mem(nb + 8, 128))
        rows = []
        for r in range(8):
            row = []
            for v in tab[r * 8:r * 8 + 8]:
                if v == -1:
                    break
                row.append((v, struct.unpack("<3h", g.read_mem(nodes + v * 24 + 4, 6))))
            if not row:
                break
            rows.append(row)
    return rows


SPAWN_LOOP_END = 0x80039ACC     # right after the per-monkey spawn loop (0x80039A9C..) of the area init


def spawn_positions_on_reload(e, area=None, entrance=0):
    """Reload the area (in-game warp) with a breakpoint right after the game's
    monkey spawn loop and return the actor list at that instant: the exact spawn
    position of every monkey, before any AI tick moves it."""
    area = e.r16(emu.AREA_ID) if area is None else area
    got = {}

    def cb(em, regs):
        n = min(em.gdb.r16(AREA_MONKEYS), 8)
        raw = em.gdb.read_mem(MONKEYS, MONKEY_SIZE * 8)
        got["m"] = [{"index": i, "state": raw[i * MONKEY_SIZE + 0x7A],
                     "pos": struct.unpack_from("<3i", raw, i * MONKEY_SIZE + 0x24),
                     "nodes": struct.unpack_from("<6h", raw, i * MONKEY_SIZE + 0xF2)} for i in range(n)]
        return True

    e.add_bp(SPAWN_LOOP_END, cb)
    try:
        e.warp_to_area(area, entrance)
    finally:
        if SPAWN_LOOP_END in e.bps:
            e.remove_bp(SPAWN_LOOP_END)
    return got.get("m")


# ------------------------------------------------------------ gadget / net ---
def facing(e):
    """Spike's facing vector (x, z), 4096 = 1.0 (PLAYER+0x60)."""
    x, _, z = struct.unpack("<3h", e.read_mem(PLAYER + 0x60, 6))
    return x, z


def select_net(e):
    """Time Net sits on CROSS in a new game; pressing the face button selects it."""
    e.press("CROSS", 4, 10)


def swing(e, stick_angle=0.0, frames=8, settle=20):
    """Swing the selected gadget: right stick at `stick_angle` rad (0 = up, +pi/2 = right)."""
    rx, ry = to_the_rim(stick_angle)
    set_sticks(e, 0x80, 0x80, rx, ry)
    e.wait_frames(frames)
    set_sticks(e)
    e.wait_frames(settle)


def center_camera(e, settle=30):
    """L1 puts the camera behind Spike (observed: afterwards 'stick up' == facing)."""
    e.press("L1", 6, settle)


def camera_yaw(e):
    """World angle of 'stick up' (camera yaw), measured with two net/club swings:
    a swing only turns Spike when its direction differs from his facing by more
    than ~60-90 deg, so swing right then left; after the second swing
    facing == yaw - 90 deg. (The camera slowly re-centres behind Spike afterwards,
    so use the value at once; `center_camera` + `facing` is the stable alternative.)"""
    swing(e, math.pi / 2, frames=6, settle=10)
    swing(e, -math.pi / 2, frames=6, settle=10)
    fx, fz = facing(e)
    return _wrap(math.atan2(fx, fz) + math.pi / 2)


def _wait_landed(e, max_frames=30):
    y = player_pos(e)[1]
    for _ in range(max_frames // 3):
        e.wait_frames(3)
        y2 = player_pos(e)[1]
        if y2 == y:
            return
        y = y2


ACTION = PLAYER + 0x70         # u8: 2 while the gadget is swung (Co, 20 of 20 trials)


def swinging(e):
    return e.read_mem(ACTION, 1)[0] == 2


def capture_monkey(e, index=0, standoff=170, tries=4, log=print, lead=12, on_swing=None):
    """Teleport-assisted capture of monkey `index` (real net swing, real hit test).
    Spike keeps his facing f (a swing within ~60 deg of it goes along f) and is placed
    `standoff` units before the spot where the monkey will be in `lead` frames, on the line
    of f; then the net is swung along f at once. Returns True when the monkey's state (+0x7A)
    becomes 3 / CAUGHT increments. (Do not move Spike again within ~1 s of the swing: the
    catch needs ~12 frames.)"""
    c0 = counters(e)["caught"]
    for k in range(tries):
        for _ in range(30):                 # inactive monkeys (state 0/1) activate when Spike is near
            if monkeys(e)[index]["state"] == 4:
                break
            mx, my, mz = monkeys(e)[index]["pos"]
            teleport(e, int(mx - 600), my - 60, int(mz))
            e.wait_frames(10)
        fx, fz = facing(e)
        n = math.hypot(fx, fz) or 1.0
        fx, fz = fx / n, fz / n
        for _ in range(12):                 # the game ignores about every other push of the stick
            t0, a = e.vcount(), monkeys(e)[index]["pos"]
            e.wait_frames(4)
            t1, b = e.vcount(), monkeys(e)[index]["pos"]
            ahead = lead / max(1, t1 - t0)
            mx, mz = b[0] + (b[0] - a[0]) * ahead, b[2] + (b[2] - a[2]) * ahead
            teleport(e, int(mx - standoff * fx), b[1] - 10, int(mz - standoff * fz))
            w = _wrap(math.atan2(fx, fz) - view_yaw(e))
            set_sticks(e, 0x80, 0x80, *to_the_rim(w))
            for _ in range(4):
                e.wait_frames(2)
                if swinging(e):
                    if on_swing:
                        on_swing()
                    break
            else:
                set_sticks(e)
                e.wait_frames(3)
                continue
            break
        hit = False
        for f in range(12):
            e.wait_frames(4)
            if f == 3:
                set_sticks(e)
            if monkeys(e)[index]["state"] == 3 or counters(e)["caught"] > c0:
                hit = True
                break
        set_sticks(e)
        p, m = player_pos(e), monkeys(e)[index]["pos"]
        log("  swing %d: Spike %s, monkey %d at %s: %s, caught %d"
            % (k, p, index, m, "HIT" if hit else "miss", counters(e)["caught"]))
        if hit:
            return True
    return counters(e)["caught"] > c0


def wait_capture_cutscene(e, timeout=20, log=None):
    """After a catch the game mode byte is 0x10 (transfer cutscene) and returns to 3."""
    end = time.time() + timeout
    seen = set()
    while time.time() < end:
        m = e.r16(emu.GAME_MODE) & 0xFF
        seen.add(m)
        if m == 3 and not dialog_open(e):
            break
        if dialog_open(e):
            dismiss_dialogs(e, log=log)
        e.run(0.25)
    return seen


# ------------------------------------------------------------------- tests ---
def _shot(e, outdir, name, log=print):
    os.makedirs(outdir, exist_ok=True)
    p = os.path.join(outdir, name)
    e.screenshot(p)
    log("  screenshot %s" % p)
    return p


def walk_test(outdir, cue=emu.CUE, area=2, log=print):
    """Analog input proof: push the left stick, the player position changes."""
    e = boot(cue, area, log)
    try:
        p0 = player_pos(e)
        _shot(e, outdir, "walk_0_start.png", log)
        s = Steer(e)
        res = []
        for tx, tz in ((p0[0], p0[2] - 500), (p0[0], p0[2] - 900), (p0[0], p0[2] - 300)):
            ok, p = walk_to(e, tx, tz, steer=s, timeout=15, log=log)
            res.append((tx, tz, ok, p))
        _shot(e, outdir, "walk_1_end.png", log)
        p1 = player_pos(e)
        log("walk test: start %s end %s -> %s" % (p0, p1, "PASS" if all(r[2] for r in res) else "FAIL"))
        return all(r[2] for r in res)
    finally:
        restore_sticks(e)
        e.quit()


def _collect_one(e, s, tgt, log, jump=False, timeout=10):
    """Walk into the pickup at tgt=(x,y,z); True if the chip counter went up."""
    c0 = counters(e)["chips"]
    end = time.time() + timeout
    jumped = False
    while time.time() < end:
        if counters(e)["chips"] != c0:
            break
        if dialog_open(e):
            set_sticks(e)
            dismiss_dialogs(e, log=log)
            continue
        p = player_pos(e)
        dx, dz = tgt[0] - p[0], tgt[2] - p[2]
        if jump and not jumped and math.hypot(dx, dz) < 300:
            e.set_buttons(emu.BUTTONS["R1"])
            for _ in range(4):
                s.step(dx, dz, frames=4)
            e.set_buttons(0)
            jumped = True
            continue
        s.step(dx, dz, frames=3)
    set_sticks(e)
    e.wait_frames(10)
    c1 = counters(e)["chips"]
    log("  pickup at %s: chips %d -> %d, Spike at %s%s" % (tgt, c0, c1, player_pos(e),
                                                         " (jumped)" if jumped else ""))
    return c1 > c0


def collect_test(outdir, cue=emu.CUE, area=2, teleport_mode=False, max_range=1500, log=print):
    """Walk into energy chips (.ITM type 3) and check CHIPS (G+0x168).
    Default: chips within `max_range` of the start (e.g. the MoveProof build puts
    three right ahead of entrance 0). teleport_mode: no chip is near the start on
    the original disc, so Spike is first placed between two neighbouring chips
    (position write), then walks into them."""
    e = boot(cue, area, log)
    try:
        return collect_run(e, outdir, teleport_mode, max_range, log)
    finally:
        restore_sticks(e)
        e.quit()


def collect_run(e, outdir, teleport_mode=False, max_range=1500, log=print):
    """collect_test body on an already booted emulator."""
    if True:
        its = [(i, pos) for i, t, pos in items(e) if t == 3]
        p0 = player_pos(e)
        _shot(e, outdir, "collect_0_start.png", log)
        s = Steer(e)
        # leave the start zone first: triggers + dismisses the hint boxes of area 2
        walk_to(e, p0[0], p0[2] - 250, steer=s, timeout=12, log=log)
        dismiss_dialogs(e, log=log)
        if teleport_mode:
            best = None
            for i, a in its:
                for j, b in its:
                    d = math.dist(a, b)
                    if i < j and d <= 600 and (best is None or d < best[0]):
                        best = (d, a, b)
            if best is None:
                raise RuntimeError("no pair of neighbouring chips")
            _, a, b = best
            mid = tuple((u + v) // 2 for u, v in zip(a, b))
            teleport(e, mid[0], mid[1] - 60, mid[2])
            e.wait_frames(40)
            log("  teleported between chips %s and %s -> Spike at %s" % (a, b, player_pos(e)))
            _shot(e, outdir, "collect_1_teleported.png", log)
            s = Steer(e)
            targets = sorted((pos for _, pos in its if math.dist(pos, mid) < 900),
                             key=lambda q: math.dist(q, mid))
        else:
            near = [pos for _, pos in its
                    if math.hypot(pos[0] - p0[0], pos[2] - p0[2]) <= max_range and abs(pos[1] - p0[1]) < 500]
            targets = sorted(near, key=lambda q: (round(math.hypot(q[0] - p0[0], q[2] - p0[2])), q[0]))
        if not targets:
            log("collect test: no type-3 pickup within range of the start (use --teleport)")
            return False
        c0 = counters(e)
        got = []
        for k, tgt in enumerate(targets):
            ok = _collect_one(e, s, tgt, log)
            if not ok and not teleport_mode:      # maybe floating off the walkway: running jump
                ok = _collect_one(e, s, tgt, log, jump=True, timeout=6)
            got.append(ok)
            _shot(e, outdir, "collect_%d_after_pickup%d.png" % (k + 2, k), log)
        c1 = counters(e)
        log("collect test: chips %d -> %d, %d/%d pickups collected -> %s"
            % (c0["chips"], c1["chips"], sum(got), len(got), "PASS" if any(got) else "FAIL"))
        return any(got)


def _net_ready(e, s, log):
    """Leave the start zone (hint boxes), dismiss them, select the Time Net."""
    p0 = player_pos(e)
    walk_to(e, p0[0], p0[2] - 250, steer=s, timeout=12, log=log)
    dismiss_dialogs(e, log=log)
    select_net(e)
    e.wait_frames(10)


def capture_test(outdir, cue=emu.CUE, area=2, index=0, count=1, log=print):
    """Catch `count` monkeys of the area with the Time Net (teleport-assisted
    approach, real net swing + real hit detection) and check CAUGHT (G+0x166)."""
    e = boot(cue, area, log)
    try:
        return capture_run(e, outdir, index, count, log)
    finally:
        restore_sticks(e)
        e.quit()


def capture_run(e, outdir, index=0, count=1, log=print):
    """capture_test body on an already booted emulator."""
    if True:
        s = Steer(e)
        _net_ready(e, s, log)
        c0 = counters(e)
        log("  before: %s" % c0)
        for m in monkeys(e):
            log("  monkey %d state %d pos %s" % (m["index"], m["state"], m["pos"]))
        _shot(e, outdir, "capture_0_before.png", log)
        done = 0
        idx = index
        for n in range(count):
            act = [m["index"] for m in monkeys(e) if m["state"] == 4]
            if not act:
                break
            idx = idx if idx in act else act[0]
            ok = capture_monkey(e, idx, log=log)
            _shot(e, outdir, "capture_%d_monkey%d.png" % (n + 1, idx), log)
            done += ok
            e.run(0.5)
            seen = wait_capture_cutscene(e, log=log)
            log("  game modes seen after the catch: %s" % sorted(hex(m) for m in seen))
            e.run(1.0)
            log("  after capture %d: %s" % (n + 1, counters(e)))
        c1 = counters(e)
        _shot(e, outdir, "capture_9_end.png", log)
        log("capture test: caught %d -> %d (stage needs %d of %d) -> %s"
            % (c0["caught"], c1["caught"], c1["stage_required"], c1["stage_total"],
               "PASS" if c1["caught"] > c0["caught"] else "FAIL"))
        return c1["caught"] > c0["caught"]


def monkey_report(outdir=None, cue=emu.CUE, area=2, log=print):
    """Where does each monkey spawn? Prints the spawn rows (node ids + positions
    as loaded in RAM) next to the actual actor positions right after loading."""
    e = boot(cue, area, log)
    try:
        if outdir:
            _shot(e, outdir, "monkeys_start.png", log)
        ms = spawn_positions_on_reload(e, area)      # exact spawn instant (breakpoint)
        rows = spawn_rows(e)
        later = monkeys(e)
        for m, l in zip(ms, later):
            row = rows[m["index"]] if m["index"] < len(rows) else []
            log("monkey %d: spawn pos %s (state %d, nodes %s) | spawn row %s | ~2 s later: %s state %d (%s)"
                % (m["index"], m["pos"], m["state"], list(m["nodes"]), row, l["pos"], l["state"],
                   MONKEY_STATES.get(l["state"], "?")))
        if outdir:
            _shot(e, outdir, "monkeys_after_reload.png", log)
        return rows, ms, later
    finally:
        e.quit()


def boot(cue=emu.CUE, area=2, log=print):
    e = emu.launch(cue)
    try:
        t = e.boot_to_gameplay(area)
    except BaseException:
        e.quit()  # never leave an emulator behind
        raise
    log("gameplay in area %#x after %.1f s" % (e.r16(emu.AREA_ID), t))
    return e


def detach(e):
    """Leave the emulator running (Emu.attach() reconnects)."""
    e.gdb.cont()
    e.gdb.close()
    e.gdb = None
    e.proc = None


def _opt(a, name, default=None, conv=str):
    return conv(a[a.index(name) + 1]) if name in a else default


if __name__ == "__main__":
    a = sys.argv[1:]
    cue = _opt(a, "--cue", emu.CUE)
    area = _opt(a, "--area", 2, lambda v: int(v, 0))
    cmd = a[0] if a else ""
    out = a[1] if len(a) > 1 and not a[1].startswith("--") else None
    if cmd == "boot":
        detach(boot(cue, area))
    elif cmd == "walk" and out:
        sys.exit(0 if walk_test(out, cue, area) else 1)
    elif cmd == "collect" and out:
        sys.exit(0 if collect_test(out, cue, area, teleport_mode="--teleport" in a) else 1)
    elif cmd == "capture" and out:
        ok = capture_test(out, cue, area, index=_opt(a, "--monkey", 0, int), count=_opt(a, "--count", 1, int))
        sys.exit(0 if ok else 1)
    elif cmd == "monkeys":
        monkey_report(out, cue, area)
    else:
        print(__doc__)
