"""Plays the seven training rooms (0x5C-0x62) the way they are meant to be played: with the gadget each one hands
out, on foot, through its gates and out of its far door. Nothing is moved, given or opened from outside.

    python research/train.py <cue> <area hex> <folder for pictures> [seconds]

A training is finished by walking out of its last door (0x8005C68C calls 0x80097820, which sets the room's bit
in 0x800DFDCC); docs/re/trainings.md says what each room asks for. `play_game.py --chain` uses this too.
"""
import math
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aelib  # noqa: E402
import emu  # noqa: E402
import gameplay as G  # noqa: E402
import level  # noqa: E402

OBJECTS, OBJECT, SLOTS = 0x800E6960, 0xE4, 16      # what is alive in the room
TRAINED, TRAINED_BIT = 0x800DFDCC, 0x800B38C0
LEVEL = 0x80154000
SIDE, PLAYING = 1, (3, 4, 5)      # 4 and 5: near a way out, the next room is being fetched
R1, R3, L3 = (emu.BUTTONS[b] for b in ('R1', 'R3', 'L3'))


def byte(v):
    return max(0, min(255, int(round(v))))


class Lost(Exception):
    pass


class Course:
    def __init__(self, player):
        self.p, self.e, self.say, self.pic = player, player.e, player.say, player.pic
        self.area = player.area
        self.level = level.parse_level(aelib.member(level.level_member(self.area)))
        self.volumes = self.level['geometry']['coll_blockC']['records']
        self.turn = 0; self.beat = 6; self.at = G.player_pos(self.e); self.told = None

    # -- looking ---------------------------------------------------------------------------------------------
    def volume(self, i):
        """Where a gate or switch is now."""
        return struct.unpack('<3h', self.e.read_mem(self.where + 56 * i, 6))

    @property
    def where(self):
        """Address of the list of gates, switches and other loose pieces (56 bytes each)."""
        if not hasattr(self, '_where'):
            ram = bytes(self.e.ram[LEVEL & 0x1FFFFF:0x200000])
            for n, v in enumerate(self.volumes):             # by what never changes: its size and the copy of its place
                raw = bytes.fromhex(v['raw']); i = ram.find(raw[0x24:0x2A])
                while i >= 0 and ram[i - 0x24 + 6:i - 0x24 + 12] != raw[6:12]:
                    i = ram.find(raw[0x24:0x2A], i + 1)
                if i >= 0:
                    self._where = LEVEL + i - 0x24 - 56 * n; break
            else:
                raise Lost('the gates are not in memory')
        return self._where

    def open(self, i):
        """A gate has slid away, or (boxes) is no longer solid."""
        return self.volume(i)[1] != self.volumes[i]['pos'][1] or bool(self.e.r16(self.where + 56 * i + 0x18) & 0x8000)

    def alive(self):
        """Holograms still there: (type, x, y, z)."""
        raw = self.e.read_mem(OBJECTS, OBJECT * SLOTS); out = []
        for k in range(SLOTS):
            b = raw[k * OBJECT:(k + 1) * OBJECT]
            if b[0x18:0x1C] != bytes(4) and b[0x81]:            # +0x81 = hits it still takes
                o = (b[0x7E], *struct.unpack_from('<3i', b, 0x24))
                # A slot may still hold somebody of an earlier room (seen: the beaten knight of 0x30, a thing of type 0x6F in 0x5F).
                if any(o[0] == r['type'] and math.hypot(o[1] - r['pos'][0], o[3] - r['pos'][2]) < 3500 and abs(o[2] - r['pos'][1]) < 800 for r in self.level['objects']['records'] if r['spawned']):
                    out.append(o)
        return out

    # -- one pass of the game's main loop ----------------------------------------------------------------------
    def tick(self, to=None, right=None, buttons=0, n=1, mag=1.0):
        """to: where to run (x, z). right: 'spin', a place to push the stick towards, or two raw values."""
        e = self.e
        for _ in range(n):
            self.p.care(); at = self.at = G.player_pos(e); view = G.view_yaw(e); left = (0x80, 0x80)
            if to is not None:
                a = G._wrap(math.atan2(to[0] - at[0], to[1] - at[2]) - view)
                left = (byte(0x80 + 140 * mag * math.sin(a)), byte(0x7F - 140 * mag * math.cos(a)))
            if right is None:
                r = (0x80, 0x80)
            elif right == 'spin':
                self.turn += 1; w = 2 * math.pi * self.turn / self.beat; r = (byte(128 + 127 * math.cos(w)), byte(128 + 127 * math.sin(w)))
            elif len(right) == 3:
                r = G.to_the_rim(G._wrap(math.atan2(right[0] - at[0], right[2] - at[2]) - view))
            else:
                r = right
            e.set_buttons(buttons); G.set_sticks(e, *left, *r); e.ticks(1)
        self.at = G.player_pos(e)
        return self.at

    def rest(self, n=1):
        G.set_sticks(self.e); self.e.set_buttons(0); self.e.ticks(n)

    def here(self):
        """Still in this room. Lets robots finish what they have to say."""
        if self.p.area == self.area and (self.p.mode not in PLAYING or G.dialog_open(self.e)):
            self.p.exact(False); self.p.settle('the talk', lambda: self.p.area != self.area or self.p.mode in PLAYING and not G.dialog_open(self.e), 25); self.p.exact(self.p.area == self.area)
        return self.p.area == self.area

    def walk(self, *points, right=None, near=110, seconds=20, jump=True):
        """Runs from point to point. Jumps when something small is in the way."""
        for x, z in points:
            end = self.e.r32(emu.LOOPS) + seconds * 30; still = 0; best = 1e9
            while True:
                if not self.here():
                    return True
                d = math.hypot(x - self.at[0], z - self.at[2])
                if d < near:
                    break
                if self.e.r32(emu.LOOPS) > end:
                    raise Lost(f'did not get to {x, z}: at {self.at}')
                still = still + 1 if d > best - 6 else 0; best = min(best, d)
                if still > 25 and jump:
                    self.tick((x, z), right, R1, 6); self.tick((x, z), right, 0, 8); still = 0; best = 1e9
                self.tick((x, z), right)
        return True

    def leap(self, to, high, run=3):
        """A jump and a second one at its top, towards `to`; again until he stands at least `high` up."""
        for _ in range(6):
            self.tick(to, n=run); self.tick(to, None, R1, 6); self.tick(to, None, 0, 4); self.tick(to, None, R1, 6); was = None
            for _ in range(40):
                self.tick(to)
                if self.at[1] == was:
                    break
                was = self.at[1]
            if -self.at[1] >= high:
                return
        raise Lost(f'did not get up to {high}: {self.at}')

    def until(self, done, what, seconds=20, act=None):
        end = self.e.r32(emu.LOOPS) + seconds * 30; n = 0
        while not done():
            if not self.here():
                return True
            if self.e.r32(emu.LOOPS) > end:
                raise Lost('waited in vain: ' + what)
            act(n) if act else self.rest(2); n += 1
        self.say('   ', what); self.pic(what); return True

    # -- the slingback shooter -----------------------------------------------------------------------------------
    def shoot(self, q, hold=11):
        """Pulls the right stick away from the target and lets go."""
        for _ in range(hold):
            at = G.player_pos(self.e); w = G._wrap(math.atan2(q[0] - at[0], q[-1] - at[2]) - G.view_yaw(self.e))
            self.tick(right=(byte(0x80 - 127 * math.sin(w)), byte(0x80 + 127 * math.cos(w))))
        self.rest(5)

    def aim_up(self, done, what):
        """The target view: looks up bit by bit and shoots, until the switch is hit."""
        self.rest(4); self.e.press('L2', 4, 30)
        def step(n):
            if n:
                G.set_sticks(self.e, 0x80, 0xFF); self.e.ticks(3); self.rest(2)
            G.set_sticks(self.e, 0x80, 0x80, 0x80, 0xFF); self.e.ticks(11); self.rest(14)
        self.until(done, what, 40, step); self.e.press('L2', 4, 30)

    def snipe(self, left, what, seconds=60):
        """The target view for things that fly: turns until the cursor is on them and lets go of a drawn sling."""
        e = self.e; self.rest(4); e.press('L2', 4, 30); drawn = 0
        end = e.r32(emu.LOOPS) + seconds * 30; ang = lambda a, b: (math.atan2(b[0] - a[0], b[2] - a[2]), math.atan2(a[1] - b[1], math.hypot(b[0] - a[0], b[2] - a[2])))
        while left() and e.r32(emu.LOOPS) < end:
            v = struct.unpack('<8h', e.read_mem(G.CAMERA_POS, 16)); eye, look = v[:3], v[4:7]
            o = min(left(), key=lambda o: math.hypot(o[1] - eye[0], o[3] - eye[2])); q = (o[1], o[2] - 60, o[3])
            now, want = ang(eye, look), ang(eye, q); dx, dy = G._wrap(want[0] - now[0]), want[1] - now[1]; self.p.care()
            if drawn > 11 and abs(dx) < 0.03 and abs(dy) < 0.03:
                self.rest(12); drawn = 0; continue
            f = lambda d: 0 if abs(d) < 0.012 else max(-1, min(1, d / 0.05 + math.copysign(0.45, d)))      # 0.05 rad a pass at most
            G.set_sticks(e, byte(0x80 + 127 * f(dx) * SIDE), byte(0x80 + 127 * f(dy)), 0x80, 0xFF); e.set_buttons(0); e.ticks(1); drawn += 1
        self.rest(4); e.press('L2', 4, 30)
        if left():
            raise Lost('not hit: ' + what)
        self.say('   ', what); self.pic(what)

    def clear(self, what, box, seconds=60, kind=0x0E):
        """Shoots whatever lives inside box (x0, x1, z0, z1)."""
        inside = lambda: [o for o in self.alive() if o[0] == kind and box[0] < o[1] < box[1] and box[2] < o[3] < box[3]]
        self.until(lambda: not inside(), what, seconds,
                   lambda n: self.shoot(min(inside(), key=lambda o: math.hypot(o[1] - self.at[0], o[3] - self.at[2]))[1:]))

    # -- the rooms ----------------------------------------------------------------------------------------------
    def play(self):
        p = self.p; before = self.e.r32(TRAINED); bit = self.e.read_mem(TRAINED_BIT + self.area - 0x5C, 1)[0]
        p.settle('the training room', lambda: p.mode in PLAYING and not G.dialog_open(self.e), 40); p.exact(True)
        self.say(f'== training {self.area:02x}'); self.pic('start'); t0 = self.e.r32(emu.LOOPS)
        try:
            getattr(self, f'room{self.area:02x}')()
            for _ in range(60):
                if not self.here():
                    break
                self.rest(3)
        except TimeoutError:                      # the main loop stands still while the next room loads
            pass
        except Lost as x:
            self.say('   LOST:', x); self.pic('lost')
        p.exact(False); p.settle('after the training', lambda: p.area != self.area or p.mode in PLAYING, 30)
        out = p.area != self.area; ticked = bool(self.e.r32(TRAINED) >> bit & 1)
        self.say(f'   training {self.area:02x}: {"PLAYED to its last door" if out else "NOT finished"} in {(self.e.r32(emu.LOOPS) - t0) / 30:.0f} s, {"ticked off" if ticked else "not ticked off"} (bits {before:x} -> {self.e.r32(TRAINED):x}), now in {p.area:02x}')
        self.pic('after'); return out

    def room5d(self):
        """Slingback shooter: three holograms, a switch above a gate, four holograms (two fly)."""
        self.clear('three holograms shot', (-5700, -2300, -1100, 1100)); self.until(lambda: self.open(15), 'the first gate opens')
        self.walk((-2304, 0), (-1300, 0)); self.aim_up(lambda: self.open(8), 'the switch above the door hit')
        self.walk((1280, 0), (2560, 0), (2560, 600)); self.clear('two walking holograms shot', (1500, 3600, 700, 3600))
        self.snipe(self.alive, 'two flying holograms shot')
        self.until(lambda: self.open(17), 'the last gate opens'); self.walk((2560, 3840), (2560, 5700)); self.walk((2560, 7200), seconds=6)

    def ram_down(self, what, seconds=60):
        """Runs into the holograms with the hoop spinning."""
        def go(n):
            q = self.alive()
            if q:
                o = min(q, key=lambda o: math.hypot(o[1] - self.at[0], o[3] - self.at[2])); self.tick((o[1], o[3]), 'spin')
        self.until(lambda: not self.alive(), what, seconds, go)

    def dash(self, switch, gate, to, name):
        """From a switch through a gate that closes again. Too slow: back to the switch, as anyone would."""
        for k in range(6):
            try:
                self.walk(switch, near=60); self.until(lambda: self.open(gate), 'on the switch', act=lambda n: self.tick(right='spin'))
                self.tick(right='spin', n=45); self.walk(to, right='spin', jump=False, seconds=6); self.pic(name); return
            except Lost as x:
                self.say(f'    too slow ({x}), again'); self.rest(60)
        raise Lost(f'not {name}')

    def room5e(self):
        """Super Hoop: four holograms, then twice a gate that only stays open for as long as a dash takes."""
        self.walk((-3328, -3700), (-3328, -2900)); self.ram_down('four holograms knocked over'); self.until(lambda: self.open(12), 'the first gate opens')
        self.walk((-1400, -2048), (-300, -2048), right='spin')
        self.dash((768, -1792), 5, (3300, -1792), 'through the second gate')
        self.dash((4864, -256), 7, (4864, 2300), 'through the third gate')
        self.walk((4608, 4700)); self.walk((4608, 6500), seconds=6)

    def fly(self, to, height, name=None, rise=30, near=130):
        """Sky Flyer: rises on the spot, then sails to `to` and comes down there. height = how high that place is."""
        self.rest(8); start = -self.at[1]; low = 0; was = None; top = start
        for k in range(200):
            if not self.here():
                return True
            up = -self.at[1]; top = max(top, up); d = math.hypot(to[0] - self.at[0], to[1] - self.at[2])
            go = k > rise or up > height + 60
            self.tick(to if go and d > near else None, 'spin')
            low = low + 1 if was == self.at[1] and k > 15 else 0; was = self.at[1]
            if low > 2:
                break
        self.rest(6); up = -self.at[1]
        self.say(f'   flew to {self.at}, highest {top}'); self.pic(name or f'flown to {to}')
        if up < height - 90:
            raise Lost(f'landed at height {up} and not {height}: {self.at}')
        return True

    # -- the RC car ----------------------------------------------------------------------------------------------
    car = property(lambda self: struct.unpack('<3i', self.e.read_mem(0x800F5A44, 12)))

    def call_car(self):
        self.rest(4); self.tick(buttons=R3, n=6); self.rest(12)

    def drive(self, *points, near=140, seconds=12, done=lambda: False):
        """Steers the car with the right stick; Spike stands and watches."""
        for x, z in points:
            end = self.e.r32(emu.LOOPS) + seconds * 30
            while not done():
                q = self.car
                if math.hypot(x - q[0], z - q[2]) < near:
                    break
                if self.e.r32(emu.LOOPS) > end:
                    raise Lost(f'the car did not get to {x, z}: at {q}, Spike {self.at}')
                w = G._wrap(math.atan2(x - q[0], z - q[2]) - G.view_yaw(self.e))
                self.tick(right=(byte(0x80 + 140 * math.sin(w)), byte(0x7F - 140 * math.cos(w))))
        return True

    def room61(self):
        """RC car: it holds down a switch while Spike walks through the gate, and drives through a hole in a fence."""
        self.walk((-5000, 2560)); self.call_car(); self.drive((-5000, 2560)); self.pic('the car drives')
        self.walk((-3000, 2560), (-1900, 2560)); self.call_car(); left = lambda: self.alive()
        since = [0, 0]
        def hit(n):
            q = left()
            if not q:
                return
            a = self.car; o = min(q, key=lambda o: math.hypot(o[1] - a[0], o[3] - a[2]))
            if len(q) != since[0]:
                since[:] = [len(q), n]
            if n - since[1] > 240:                 # it walks where the car does not reach: closer, and call the car again
                self.say(f'    after a hologram at {o[1:]}, the car is at {a}'); self.walk((self.at[0] + (o[1] - self.at[0]) * .6, self.at[2] + (o[3] - self.at[2]) * .6), near=200, seconds=8); self.call_car(); since[1] = n
                return
            w = G._wrap(math.atan2(o[1] - a[0], o[3] - a[2]) - G.view_yaw(self.e))
            self.tick(right=(byte(0x80 + 140 * math.sin(w)), byte(0x7F - 140 * math.cos(w))))
        self.until(lambda: not left(), 'five holograms run over', 90, hit)
        self.walk((0, 1700), (2700, 1024)); self.call_car(); self.drive((1792, 1280), near=60, done=lambda: self.open(13)); self.until(lambda: self.open(13), 'the car opens the gate')
        self.walk((3328, 1024), (3900, 1024)); self.pic('through the gate')
        self.walk((3840, 200)); self.call_car(); self.drive((3840, -200), (3840, -900), near=70); self.pic('through the hole in the fence')
        self.drive((5376, -1280), near=60, done=lambda: self.open(15)); self.until(lambda: self.open(15), 'the car opens the fence')
        self.walk((4608, 0), (4608, -1200)); self.until(lambda: self.open(16), 'the way out is open'); self.walk((4608, -3000), seconds=6)

    def room5c(self):
        """Monkey radar: three of six boxes hold a monkey (others each time). A switch in front of a box opens it."""
        records = lambda: [struct.unpack('<12h', self.e.read_mem(self.e.r32(0x800F4350 + 0x220) + 24 * r, 24)) for r in range(25)]
        self.walk((0, -1900), (0, -600)); self.rest(20); full = [r[6] - 3 for r in records()[15:21] if r[4]]      # number of the box
        self.say('    monkeys in the boxes', full)
        for box in sorted(full, key=lambda b: self.volumes[records()[3 + b][2]]['pos'][2]):
            q = self.volumes[records()[3 + box][2]]['pos']; b = self.volumes[records()[9 + box][2]]['pos']; self.walk((0, q[2]))
            for _ in range(12):                           # the radar shows a monkey's head when it points at one
                self.tick(right=(b[0], 0, b[2]))
            self.pic(f'radar at box {box}'); self.rest(4)
            self.walk((q[0], q[2]), near=60); self.until(lambda: self.open(records()[9 + box][2]), f'box {box} opens'); self.rest(30); self.pic(f'box {box}')
            self.walk((0, q[2]))
        self.until(lambda: self.open(1), 'the way out opens'); self.walk((0, 3328), (0, 4600)); self.walk((0, 6200), seconds=6)

    # -- in the water ---------------------------------------------------------------------------------------------
    def surface(self):
        """Lets go of the stick until he floats at the top."""
        was = None
        for _ in range(60):
            self.rest(3); y = G.player_pos(self.e)[1]
            if y == was:
                break
            was = y
        self.at = G.player_pos(self.e)

    def climb_out(self, to, high):
        """Jumps out of the water towards `to`, until he stands at least `high` up."""
        for _ in range(8):
            self.surface(); self.tick(to, None, R1, 3); self.tick(to, None, 0, 26)
            if -self.at[1] >= high:
                return
        raise Lost(f'did not get out of the water: {self.at}')

    def room62(self):
        """Water Net: a pool to climb out of, a dive under a waterfall, a monkey caught under water."""
        self.walk((-1000, -5700), (768, -4300), near=150); self.climb_out((768, -2816), 2000); self.walk((768, -2816), seconds=8); self.pic('out of the first pool')
        self.walk((900, -1500)); self.until(lambda: self.at[2] > 2700, 'dived through the tunnel', 30, lambda n: self.tick((1280, 3600), None, L3 if self.at[2] < 2100 and self.at[1] < -1000 else 0))
        self.walk((800, 3840)); self.climb_out((100, 3840), 2400); self.walk((-600, 3700), (-2000, 3700), (-2000, 2600), near=150); self.surface()
        monkey = lambda: struct.unpack('<3i', self.e.read_mem(0x8013DD04, 12))
        def after(n):
            m = monkey(); d = math.hypot(m[0] - self.at[0], m[2] - self.at[2]); above = self.at[1] - m[1]
            if d < 420 and abs(above) < 200:
                self.tick((m[0], m[2]), None, R3, 3); self.rest(20)
            else:
                self.tick((m[0], m[2]) if d > 330 or n % 6 == 0 else None, None, L3 if above < -60 else 0)
        self.until(lambda: self.e.r32(0x8013DD30) >> 28 == 8, 'the monkey is in the net', 60, after); self.until(lambda: self.open(0), 'the gate opens')
        self.walk((-2048, 2900), near=150); self.climb_out((-2048, 3700), 2400); self.walk((-2048, 4800), (-2048, 5900), (-2048, 6700)); self.walk((-2048, 8000), seconds=6)

    def smash(self, wall, at):
        self.walk(at, near=60)
        def punch(n):
            q = self.volumes[wall]['pos']; self.tick(right=(q[0], 0, q[2]), n=10); self.rest(16)
        self.until(lambda: self.open(wall), f'wall {wall} smashed', 15, punch)

    def room5f(self):
        """Magic Punch: two walls to smash, a switch on either side of a ledge, eight holograms, one more wall."""
        if not self.open(8):
            self.smash(8, (-5750, 0))
        if not self.open(9):
            self.smash(9, (-4750, 0)); self.walk((-3400, 0), (-2100, 0))
        hit = lambda r: self.e.r16(self.e.r32(0x800F4350 + 0x220) + 24 * r + 2)
        for record, side in ((2, 1), (3, -1)):
            for _ in range(0 if hit(record) else 4):
                if -self.at[1] < 500:                       # he drops down after the punch: back up over two steps
                    self.walk((-1900, side * 900)); self.leap((-2900, side * 832), 500)
                if -self.at[1] < 1000:
                    self.leap((-3700, side * 700), 1000)
                self.walk((-3400, 0), (-1792, 0), (-1792, side * 330), near=50); self.rest(8)
                self.tick((-1792, side * 2000), None, R1, 5); self.tick((-1792, side * 2000), None, 0, 2); self.tick((-1792, side * 2000), (-1792, 0, side * 3000), 0, 12); self.rest(20)
                if hit(record):
                    break
            if not hit(record):
                raise Lost(f'switch {record} not hit')
            self.say(f'    switch {record - 1} punched'); self.pic(f'switch {record - 1}')
        self.until(lambda: self.open(1), 'the bridge comes down, the gate opens')
        def over():
            """From the lower floor over two steps onto the ledge, and across the bridge."""
            self.walk((-1900, -900)); self.leap((-2900, -832), 500); self.leap((-3700, -700), 1000)
            self.walk((-3400, 0), (-1700, 0), near=60); self.leap((1500, 0), 1000); self.walk((900, 0))
        if -self.at[1] < 500 or self.at[0] < 0:
            over()
        def box(n):
            if -self.at[1] < 500:
                self.say('    fell off, up again'); over()
            q = self.alive()
            if q:
                o = min(q, key=lambda o: math.hypot(o[1] - self.at[0], o[3] - self.at[2]))
                if math.hypot(o[1] - self.at[0], o[3] - self.at[2]) > 420:
                    self.tick((o[1], o[3]))
                else:
                    self.tick(None, (o[1], 0, o[3]), 0, 8); self.rest(3)
        self.until(lambda: not self.alive(), 'eight holograms punched', 150, box)
        self.smash(10, (4450, 0)); self.walk((5600, 0)); self.walk((7400, 0), seconds=6)

    def room60(self):
        """Sky Flyer: two steps too high to jump, then two gaps too wide."""
        self.walk((-3500, 3584)); self.fly((-2560, 3584), 1024, 'the first step')
        self.walk((-2300, 3584)); self.fly((-1500, 3584), 2304, 'the second step')
        self.walk((-1280, 2750), near=60); self.fly((-1280, -300), 2048, 'over the first gap', rise=-1)
        self.walk((-1280, -300), (-1000, -1024)); self.walk((-580, -1024), near=30); self.fly((2700, -1024), 2048, 'over the second gap', rise=-1)
        self.walk((2900, -1024), (3600, -1024)); self.walk((4600, -1024), seconds=6)


def main():
    cue, area, out = sys.argv[1], int(sys.argv[2], 16), sys.argv[3]; os.makedirs(out, exist_ok=True)
    import play_game
    p = play_game.Player(cue, {}, out, int(sys.argv[4]) if len(sys.argv) > 4 else 90)
    try:
        p.e.boot_to_gameplay(area, timeout=75, log=lambda *a: None); c = Course(p); ok = c.play()
    except BaseException:
        import traceback
        traceback.print_exc(); p.exact(False); p.pic('stopped'); ok = False
    finally:
        p.sheet(f'training-{area:02x}'); p.e.quit()
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
