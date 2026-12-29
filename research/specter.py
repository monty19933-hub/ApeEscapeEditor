"""Plays the way from Specter's gate room (0x45) to the last fight, in rooms with their original layout and in rooms with
new land. On foot, with the gadgets a player owns by then. docs/re/bosses.md says how the rooms work.

    python research/specter.py <cue> <map.json> <area hex> <folder for pictures> [seconds]      one room by itself
"""
import json
import math
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bosses  # noqa: E402
import emu  # noqa: E402
import gameplay as G  # noqa: E402
import original_way as W  # noqa: E402
import train  # noqa: E402
from bosses import CLUB, HOOP, NET, R1  # noqa: E402

EVENTS = 0x800DFDD8
SLING, FLYER, PUNCH = 3, 6, 5


class End(bosses.Fight):
    record = lambda self, r: struct.unpack('<12h', self.e.read_mem(self.e.r32(0x800F4350 + 0x220) + 24 * r, 24))
    events = property(lambda self: self.e.read_mem(EVENTS, 14).hex(' '))

    def to(self, goal, near=110, without=(), seconds=8):
        """On foot through a room with its original layout. without: loose pieces that are out of the way by now."""
        way, reach, _ = W.way(self.area, self.at, goal, without=without)
        if way is None:
            raise train.Lost(f'no way from {self.at} to {goal}, only to {reach}')
        return self.walk(*[(q[0], q[2]) for q in way[1:]], near=near, seconds=seconds)

    def hop(self, x, z, near=300, edge=None):
        """A run and a double jump onto something small, and he stands still there."""
        if edge:
            self.walk(edge, near=45, jump=False, seconds=4); self.rest(4)
        self.tick((x, z), n=3); self.tick((x, z), None, R1, 6); self.tick((x, z), None, 0, 4); self.tick((x, z), None, R1, 6); was = None
        for _ in range(60):
            d = math.hypot(x - self.at[0], z - self.at[2]); self.tick((x, z) if d > 60 else None)
            if self.at[1] == was:
                break
            was = self.at[1]
        self.rest(4)
        if math.hypot(x - self.at[0], z - self.at[2]) > near:
            raise train.Lost(f'missed {x, z}: {self.at}')

    # -- the haunted house -----------------------------------------------------------------------------------------
    def room4b(self):
        """A cracked wall, stairs and a beam into a cage with a monkey; one switch there opens the cage, the other raises three stones
        out of the slime in front of the last door."""
        self.menu(CLUB, HOOP, SLING, NET); self.hold(CLUB); self.until(lambda: not self.e.r16(0x800F44A0) & 2, 'out of the wagon', 30)
        caged = lambda: 4300 < self.at[0] < 5600 and 1500 < self.at[2] < 4000
        def club(n):
            self.tick((2560, 7600), n=3) if self.at[2] < 7000 else self.strike((2560, 0, 7600), 6)
        if not self.open(16):
            self.to((2560, -1536, 6976)); self.until(lambda: self.open(16), 'the cracked wall is broken', 30, club); self.rest(15)
        if self.volume(58)[1] > -1300 or caged():
            if not caged():
                self.to((5760, -3072, 2304), without=(16,)); self.walk((4900, 2304)); self.pic('in the cage')
                self.net(25); self.hold(CLUB)      # the one who sits in it
            self.walk((4864, 1792), near=60); self.until(lambda: self.volume(58)[1] < -1300, 'three stones rise out of the slime')
            self.walk((4864, 2816), near=40); self.until(lambda: self.record(10)[1] == 1, 'the cage is open'); self.rest(50); self.walk((5400, 2816), (6200, 2816), near=90)
        self.to((2560, -1536, 4160), without=(16, 20)); self.hop(2560, 3584, edge=(2560, 3960)); self.hop(2560, 2400, edge=(2560, 3390)); self.pic('on the stones'); self.hop(2560, 1120, edge=(2560, 2210))
        self.hop(2560, 0, 500, edge=(2560, 930)); self.walk((2560, -640), seconds=6)

    # -- Natalie ---------------------------------------------------------------------------------------------------------
    def foes(self, *types):
        raw = self.e.read_mem(train.OBJECTS, train.OBJECT * train.SLOTS); out = []
        for k in range(0, len(raw), train.OBJECT):
            b = raw[k:k + train.OBJECT]
            if b[0x7E] in types and b[0x7C] == 255 and b[0x18:0x1C] != bytes(4):
                out.append(struct.unpack_from('<3i', b, 0x24))
        return out

    def net(self, seconds=60, hidden=lambda m: False, rest=None):
        """The monkeys of a room with its original layout: after the nearest one, and the net when it is close.
        rest: where to wait while nobody is to be seen."""
        self.hold(NET); left = lambda: [m for m in G.monkeys(self.e) if m['state'] not in (2, 3)]; was = {}; count = [len(left())]
        def after(n):
            now = left()
            if len(now) != count[0]:
                count[0] = len(now); self.say(f'    netted, {len(now)} left'); self.pic('netted')
            q = [(m['pos'], m['index']) for m in now if abs(m['pos'][1] - self.at[1]) < 400 and not hidden(m['pos'])]
            if self.e.r16(0x800F4450) or not q:
                far = rest and math.hypot(rest[0] - self.at[0], rest[1] - self.at[2]) > 200
                self.tick(rest if far and not self.e.r16(0x800F4450) else None); return
            (m, i) = min(q, key=lambda m: math.hypot(m[0][0] - self.at[0], m[0][2] - self.at[2])); v = was.get(i, m); was.clear(); was[i] = m
            aim = (m[0] + 5 * (m[0] - v[0]), m[2] + 5 * (m[2] - v[2])) if math.hypot(m[0] - v[0], m[2] - v[2]) < 80 else (m[0], m[2]); d = math.hypot(m[0] - self.at[0], m[2] - self.at[2])
            if d < 330:
                self.tick(aim, (aim[0], 0, aim[1]), n=3); self.rest(9); self.at = G.player_pos(self.e); self.p.swings += 1; was.clear()
            else:
                self.tick(aim)
        self.until(lambda: not left(), 'all monkeys netted', seconds, after)

    def wagon(self, record):
        """Jumps into a waiting wagon (a mechanism of type 37)."""
        v = self.record(record)[2]
        for dx, dz in ((0, 620), (120, 620), (-120, 620), (0, 700), (0, 540)):
            q = self.volume(v); self.walk((q[0] + dx, q[2] + dz), near=60, jump=False); self.rest(4)
            self.tick((q[0], q[2]), n=2); self.tick((q[0], q[2]), None, R1, 6)
            for _ in range(24):
                q = self.volume(v); self.tick((q[0], q[2]) if math.hypot(q[0] - self.at[0], q[2] - self.at[2]) > 60 else None)
            self.rest(20)
            if not self.here() or self.e.r16(0x800F44A0) == 2:
                self.say('    in the wagon'); return
        raise train.Lost(f'not in the wagon: {self.at}')

    def room4c(self):
        """Three monkeys that hide in eight coffins, then the wagon behind the gate."""
        self.menu(CLUB, HOOP, SLING, NET); self.hold(NET)
        if -self.at[1] > 1500:
            self.walk((0, 2500), (0, 1900), (0, 700), near=150)
        coffins = [r['pos'] for r in self.level['objects']['records'] if r['type'] == 0x55]
        self.net(120, hidden=lambda m: any(math.hypot(m[0] - c[0], m[2] - c[2]) < 180 for c in coffins), rest=(0, 0)); self.rest(20); self.here(); self.until(lambda: self.open(2), 'the back room is open', 40)
        self.walk((0, -1000), (0, -2200)); self.wagon(next(r for r in range(40) if self.record(r)[0] == 37))

    # -- the clown ------------------------------------------------------------------------------------------------------
    def pads(self, *pts, spin=False):
        """From one trampoline to the next (x, z, height); each throws him up by about 1,000. spin: glides with the Sky Flyer."""
        for x, z, top in pts:
            was = self.at[1]; fall = False; flat = 0; start = -was
            for _ in range(170):
                d = math.hypot(x - self.at[0], z - self.at[2]); self.tick((x, z) if d > 40 else None, 'spin' if spin else None, mag=min(1, max(.3, d / 260))); y = self.at[1]
                fall = fall or y > was + 4; flat = flat + 1 if y == was else 0
                if fall and y < was - 4 and d < 520 and -y < top + 300 or flat > 3:
                    break
                was = y
                if -y < min(top, start) - 700:
                    break
            if -self.at[1] < top - 120 or math.hypot(x - self.at[0], z - self.at[2]) > 900:
                return False
        return True

    def soar(self, to, height, jump=True):
        """Jumps, and the Sky Flyer from the top of the jump on, always towards `to`: over the edge of a roof he stands in front of."""
        self.rest(8); top = -self.at[1]; was = None; flat = 0
        if jump:
            self.tick(to, None, R1, 6); self.tick(to, None, 0, 4); self.tick(to, None, R1, 6)
        for k in range(160):
            if not self.here():
                break
            d = math.hypot(to[0] - self.at[0], to[1] - self.at[2]); self.tick(to if d > 130 else None, 'spin'); top = max(top, -self.at[1])
            flat = flat + 1 if was == self.at[1] and k > 12 else 0; was = self.at[1]
            if flat > 2:
                break
        self.rest(5); self.say(f'    soared to {self.at}, highest {top}')
        return -self.at[1] > height - 90

    def off(self, edge, to):
        self.walk(edge, near=60, seconds=6); self.tick(to, n=2); self.tick(to, None, R1, 6)

    def roof47(self):
        """Up to the clown on his roof (7,168): trampolines, terraces, and the Sky Flyer where they are too far apart."""
        tries = 0
        while -self.at[1] < 7000 and self.here():
            tries += 1; up = -self.at[1]; x, z = self.at[0], self.at[2]
            if tries > 25:
                raise train.Lost(f'not up on the roof: {self.at}')
            self.hold(FLYER)
            name = 'the way up'
            try:
                if up < 2500 and x < -1000 and z > 4000:         # the foot of a trampoline
                    ok = self.soar((-2016, 5280), 3072) and self.pads((-2656, 4448, 3360), (-2944, 3440, 3584), (-2880, 2320, 3840)); name = 'up from the foot of the trampoline'
                elif up < 3000 and x < -1000 and z > 300:         # slipped onto the ledge beside the trampolines: down to their foot
                    self.off((-2496, 3648), (-2016, 5280)); self.rest(12); ok = -self.at[1] < 2500; name = 'off the ledge'
                elif up < 3000:
                    if z < 300:
                        self.walk((0, -1200), (0, -400), (900, 300), near=150)
                    self.to((2000, -2560, 1200)) if z >= 300 and x < 1700 else self.walk((2000, 1200), near=150) if z < 300 else None; self.off((2830, 2700), (2880, 3850)); ok = self.pads((2912, 3776, 2752), (2464, 4736, 2944), (1500, 5400, 3072)); name = 'the back terrace'
                elif up < 3900:
                    self.walk((600, 5650), near=200) if x > 700 else None; self.off((-1000, 5600), (-2016, 5280)); ok = self.pads((-2016, 5280, 3072), (-2656, 4448, 3360), (-2944, 3440, 3584), (-2880, 2320, 3840)) and self.pads((-1750, 1650, 4096), spin=True); name = 'the front terrace'
                elif up < 5000:
                    self.walk((1250, 450), near=100); self.walk((1460, 740), near=60, jump=False, seconds=2); ok = self.soar((2050, 1700), 5120)
                    name = 'the east roof'
                elif x > 1000 and up < 5300:
                    self.walk((2740, 2900), near=150); self.off((2740, 3930), (2400, 6160)); ok = self.pads((2400, 6160, 5392), spin=True); name = 'the octagon'
                elif x > 1000:
                    ok = self.soar((-300, 6000), 5632); name = 'the back roof'
                else:
                    self.walk((-1000, 5600), near=150) if x > -900 else None; self.walk((-1960, 4960), near=130, jump=False, seconds=4); self.off(self.at[::2], (-2944, 3472)); ok = self.pads((-2944, 3472, 5632), (-2880, 2320, 5632), (-2400, 1296, 6144), (-1536, 496, 6656), (-1350, 1800, 7168), spin=True); name = 'the roof of the clown'
            except train.Lost as x:
                ok = False; self.say('    ', x)
            self.say(f'    {name}: {"reached" if ok else "missed"}, {self.at}'); self.pic(name)

    def obj(self, *types):
        """The objects of these types that are in the room now: (type, place, raw bytes)."""
        raw = self.e.read_mem(train.OBJECTS, train.OBJECT * train.SLOTS); out = []
        for k in range(0, len(raw), train.OBJECT):
            b = raw[k:k + train.OBJECT]
            if b[0x7E] in types and b[0x18:0x1C] != bytes(4):
                out.append((b[0x7E], struct.unpack_from('<3i', b, 0x24), b))
        return out

    fought = lambda self: not any(b[0x81] for _, _, b in self.obj(0x56, 0x39))

    def room47(self):
        """Up to the clown on his ball, 24 hit points; then down through the opening to the second one, 14; then the Professor."""
        self.menu(FLYER, CLUB, NET, SLING); was = None
        if self.at[2] > -2400 and not self.e.read_mem(EVENTS + 4, 1)[0] and self.obj(0x56) and self.obj(0x56)[0][2][0x81]:
            self.roof47()
        elif self.obj(0x56) and self.obj(0x56)[0][2][0x81]:
            self.walk((0, -1500), near=200); self.roof47()
        end = time.time() + 90
        while self.here() and time.time() < end:
            ball, clown, prof = self.obj(0x56), self.obj(0x39), self.obj(0x22)
            if self.e.r16(0x800F4450):
                self.rest(3); self.at = G.player_pos(self.e); continue
            if ball and ball[0][2][0x81]:
                self.tell(('ball', ball[0][2][0x81]), f'the clown on the ball has {ball[0][2][0x81]} left')
                if -self.at[1] < 6500:
                    self.say('    fell off the roof'); self.roof47(); continue
                q = ball[0][1]; far = 620
            elif clown and not self.fought():
                self.tell(('clown', clown[0][2][0x81]), f'the second clown has {clown[0][2][0x81]} left'); q = clown[0][1]; far = 420
                if -self.at[1] > 6000:                  # down through the opening in the roof
                    self.tick((0, 3072)); continue
            elif self.fought() and not prof or getattr(self, 'met', 0) > 12:
                break
            elif prof:
                end = min(end, time.time() + 8) if not getattr(self, 'met', None) else end; self.met = getattr(self, 'met', 0) or .1
                self.tell('prof', 'to the Professor'); q = prof[0][1]; far = 330; self.met = getattr(self, 'met', 0) + (math.hypot(q[0] - self.at[0], q[2] - self.at[2]) < 330)
            else:
                self.rest(3); self.at = G.player_pos(self.e); continue
            v = (q[0] - was[0], q[2] - was[2]) if was else (0, 0); was = q; v = v if math.hypot(*v) < 200 else (0, 0); aim = (q[0] + 1.5 * v[0], 0, q[2] + 1.5 * v[1])
            self.hold(CLUB)
            if math.hypot(aim[0] - self.at[0], aim[2] - self.at[2]) < far:
                self.strike(aim, 4)
            else:
                self.tick((aim[0], aim[2]), n=2)
        self.pic('the Professor'); self.walk((0, -600), (0, -1500), (0, -2600), (0, -3900), (0, -5200), near=150)

    def room46(self):
        """The racing car: out of its line just before it charges, and at its crystal once it has crashed."""
        self.menu(CLUB, HOOP, SLING, NET); self.hold(CLUB); C = 0x80142280; wind = 0; line = None; end = time.time() + 150
        if self.at[0] < 700 and self.e.read_mem(C + 0x66, 1)[0]:
            if self.at[0] < -1100:                       # else he is back from a fight that was not over in time
                self.to((-1088, -2272, -4928))
            self.pic('before the arena'); self.walk((-300, -5000), (300, -5000), (900, -5000), near=200)
        while self.here() and time.time() < end:
            b = self.e.read_mem(C, 0x80); px, _, pz = struct.unpack_from('<3i', b, 4); hz = struct.unpack_from('<h', b, 0x44)[0]; st = struct.unpack_from('<h', b, 0x58)[0]; hp = b[0x66]; loops = self.e.r32(emu.LOOPS); q = self.at
            self.tell(hp, f'the car has {hp} left')
            if hp == 0 and not self.e.r16(0x800F4450):
                self.rest(60); self.here(); self.say('    the car is beaten'); break
            if self.e.r16(0x800F4450):
                self.rest(3); self.at = G.player_pos(self.e); continue
            if st != 4:
                line = None
            if st != 1:
                wind = loops
            if st == 1 and loops - wind > 44:
                self.tick((q[0] - 900, q[2] + 300))
            elif st in (0, 1):
                self.tick((2600, -4300) if math.hypot(q[0] - 2600, q[2] + 4300) > 150 else None)
            elif st == 4 and pz < -2900 and hz >= 0:
                if line is None:
                    n = math.hypot(q[0] - px, q[2] - pz); line = (px, pz, (q[0] - px) / n, (q[2] - pz) / n)
                ox, oz, ux, uz = line; side = (q[0] - ox) * uz - (q[2] - oz) * ux
                self.tick((q[0] - uz * 800, q[2] + ux * 800) if -side < 850 else None)
            elif st in (2, 3):
                if abs(q[0] - px) < 200 and q[2] < pz - 400:
                    self.tick(None, (px, 0, pz), n=3); self.rest(3)
                else:
                    self.tick((px, pz - 640))
            else:
                self.tick((2600, -4300) if math.hypot(px - q[0], pz - q[2]) > 1200 else None)
        self.walk((900, -5000), (300, -5000), (-300, -5000), (-1000, -4860), (-2400, -4800), (-3520, -5824), (-4500, -7000), (-4608, -7936), near=150)

    # -- the gate room -------------------------------------------------------------------------------------------------
    def room45(self):
        """Five doors; the one to the castle (0x4E) opens by itself once Natalie and the Professor are free."""
        self.menu(CLUB, HOOP, SLING, NET); to = self.goal
        if to in (0x48, 0x47):
            if self.at[1] > -300 and abs(self.at[0]) < 3400 and self.at[2] < 4000:      # on the low ground, which the way finder does not know: up the ramp on the left
                x, _, z = self.at
                self.walk(*[(0, -3000)] * (z < -3500), *[(1500, -1500)] * (x > 1800), *[(0, -1500), (-1500, -800)] * (z < -1000), *[(-600, 700)] * (z > 900 and x > -1100), (-1200, 600), (-2400, 1200), (-2400, 3000), (-1800, 4400), near=200)
            x = -3840 if to == 0x48 else 3840; self.to((x, -1024, 6400), near=150); self.walk((x, 6900), near=100)
        elif to == 0x46:
            self.to((2500, 0, -1200), near=150); self.walk((3300, -1280), (4200, -1280), (5500, -1280), near=130)
        elif to == 0x4D:                                 # the way finder does not know ground at height 0
            x, _, z = self.at
            if z > 1500:
                self.walk((-2400, 3000), near=300)
            self.walk(*[(0, -3000)] * (z < -3500), *[(-2400, 1200), (-1200, 600)] * (z > 300), *[(1500, -1500)] * (x > 1800), (0, -1500), (-1500, -800), (-2900, -768), (-3900, -768), (-5500, -760), near=200)
        else:
            if self.at[1] > -900:
                self.walk((-2300, -700), (-1200, 600), (-2400, 1200), (-2400, 3000), (-1800, 4400), near=200)
            self.walk((-600, 5000), (0, 5400), (0, 6200), (0, 7600), near=200)

    # -- the throne ----------------------------------------------------------------------------------------------------
    def room53(self):
        """Two lifts, and the shield around the throne: six blows with the club, going round because of the cannon."""
        self.menu(CLUB, SLING, HOOP, NET); self.hold(CLUB); lift = lambda: self.volume(8); S = 0x801408C0
        if self.at[2] < -4100:
            self.walk((0, -3990), near=60, jump=False, seconds=12)
            was = [None]
            def there():
                now, was[0] = was[0] == self.at and self.at[2] > -2000, self.at; self.rest(3); self.at = G.player_pos(self.e); return now
            self.until(there, 'over the gap on the first lift', 60)
        if -self.at[1] < 12500:
            self.walk((0, 1700), (1300, 2300), (2100, 3200), (2800, 3150), (3600, 2300), (4050, 1500), (4064, 1050), near=160)
            self.until(lambda: math.hypot(lift()[0] - 4064, lift()[2] - 480) < 60 and lift()[1] > -11800, 'the second lift is here', 60)
            self.walk((4064, 480), near=45, jump=False, seconds=4); self.until(lambda: lift()[1] <= -13300, 'up on the second lift', 60); self.rest(6); self.at = G.player_pos(self.e)
            self.walk((1500, 2300), (0, 2100), near=250); self.pic('before the throne')
        on, end = False, time.time() + 90
        while self.here() and time.time() < end:
            b = self.e.read_mem(S, 0x3C); on = on or not b[0x3A]; self.tell(('shield', b[0x3B]), f'the shield has {b[0x3B]} left')
            if on and b[0x3A]:
                self.say('    the shield is down'); self.until(lambda: self.p.area != self.area, 'the scene', 60); return
            if self.e.r16(0x800F4450):
                self.rest(3); self.at = G.player_pos(self.e); continue
            self.hold(CLUB)                              # closing a talk with the cross button takes the net
            x, _, z = self.at; d = math.hypot(x, 4792 - z); side = 1.1 if (self.e.r32(emu.LOOPS) // 90) % 2 else -1.1
            a = math.atan2(-x, 4792 - z) + (side if d > 1300 else side * .5); to = (x + 900 * math.sin(a), z + 900 * math.cos(a))
            if d < 1080:
                self.tick(to, (0, 0, 4792), n=2); self.tick(to, n=2)
            else:
                self.tick(to, n=2)

    # -- Specter's robot -----------------------------------------------------------------------------------------------
    def flying(self):
        """Pellets in the air."""
        raw = self.e.read_mem(0x800BD0F8, 0x38 * 10); return [struct.unpack_from('<3i', raw, k) for k in range(0, len(raw) - 0x37, 0x38) if raw[k + 0x25] in (0xD, 0xE, 0xF)]

    def exploding(self, kind=1):
        """The slingshot with ordinary (0), exploding (1) or homing pellets (2). The script fills them up (0x800F51C1). Only exploding ones hurt the robot's arms."""
        self.hold(SLING); self.e.write_mem(0x800F51C1, bytes([9, 9]))
        for _ in range(4):
            if self.e.read_mem(0x800F51C0, 1)[0] == kind:
                return
            self.tick(buttons=emu.BUTTONS['SQUARE'], n=3); self.rest(4)

    def sniper(self, target, tilt, shots, go_on, wait_for=None, states=0x80144BE8 + 12):
        """Turns to the target, looks through his own eyes (L2), tips the view up a little and shoots."""
        L2 = emu.BUTTONS['L2']; state = lambda: self.e.read_mem(states, 1)[0]
        for n in range(16):
            f = struct.unpack('<3h', self.e.read_mem(G.PLAYER + 0x60, 6)); off = G._wrap(math.atan2(target[0] - self.at[0], target[2] - self.at[2]) - math.atan2(f[0], f[2]))
            if n > 1 and abs(off) < .05:
                break
            self.tick((target[0], target[2]))
        if abs(off) > .3:                       # pushed about, or not yet back from the last shot
            return
        self.rest(1); self.tick(buttons=L2, n=5); self.tick(None, None, L2) if not tilt else self.look(L2, tilt)
        if wait_for is not None:
            for _ in range(60):
                if state() == wait_for:
                    break
                self.tick(None, (0x80, 0xFF), L2)
            self.tick(None, (0x80, 0xFF), L2, 2)
        seen = []
        for k in range(shots):
            self.e.write_mem(0x800F51C1, bytes([9, 9])); self.tick(None, (0x80, 0xFF), L2, 7) if k or wait_for is None else None
            for _ in range(6):
                self.tick(None, None, L2); seen += self.flying()[-1:]
            if state() not in go_on:
                break
        if os.environ.get('PLAY_TALK'):
            f = struct.unpack('<3h', self.e.read_mem(G.PLAYER + 0x60, 6)); q = min(seen, key=lambda p: math.dist(p, target)) if seen else None
            print('      shots at', target, 'from', self.at, 'wants', round(math.atan2(target[0] - self.at[0], target[2] - self.at[2]), 2), 'faces', round(math.atan2(f[0], f[2]), 2), 'nearest', q, q and round(math.dist(q, target)), 'state', state(), 'arms', self.e.read_mem(0x801446B6, 1)[0], self.e.read_mem(0x8014474E, 1)[0], flush=True)
        self.rest(2)

    def look(self, L2, n):
        """The view up for n frames: left stick down while L2 is held."""
        for _ in range((n + 1) // 2):
            self.p.care(); self.e.set_buttons(L2); G.set_sticks(self.e, 0x80, 255); self.e.ticks(1)
        self.tick(None, None, L2)

    def room56(self):
        """Both arms, two hits each with exploding pellets while they reach for him; then the chest, three, once in a while."""
        self.menu(CLUB, SLING, HOOP, NET); self.exploding(); M, HP = 0x80144BE8, (0x801446B6, 0x8014474E, 0x80144A06); was, since, n, chest = 0, 0, 0, False
        ARM = {0x80144628: (HP[0], (630, -12734, 3266)), 0x801446C0: (HP[1], (-603, -12734, 3217))}; PLACE = {0: (0, 2500), 1: (-1790, 3430), 2: (1790, 3430)}
        while self.here():
            if self.e.r16(0x800F4450):
                self.rest(3); self.at = G.player_pos(self.e); continue
            b = self.e.read_mem(M, 0x22); hp = tuple(self.e.read_mem(a, 1)[0] for a in HP); x, y, z = self.at; loops = self.e.r32(emu.LOOPS); self.tell(hp, f'the robot has left: arms {hp[0]} and {hp[1]}, chest {hp[2]}'); arm = struct.unpack_from('<I', b, 0x18)[0]
            chest = chest or hp[2] > 0               # it only counts once both arms are off
            if hp == (0, 0, 0) and chest:
                self.say('    the robot is beaten'); self.until(lambda: self.p.area != self.area, 'the scene', 90); return
            if b[0xC] != was:
                was, since = b[0xC], loops
            if hp[0] or hp[1]:
                if z < 1650 or y != -12288:
                    self.tick((0, 2300), n=2)
                elif was == 4 and loops - since > 95 and arm in ARM and self.e.read_mem(ARM[arm][0], 1)[0]:
                    self.exploding(); self.sniper(ARM[arm][1], 8, 3, (10, 11), 10)
                elif was == 5:
                    self.exploding(); self.sniper((0, -12800, 4280), 8, 4, (5,))
                else:
                    self.tick((500 * math.sin(loops / 25), 2050), n=2)
                continue
            there = [self.e.read_mem(0x80145430 + 12 * g + 8, 1)[0] == 1 for g in range(3)]; order = [g for g in ((2, 1, 0) if was in (0, 1, 2, 6) else (0, 1, 2)) if there[g]]; to = PLACE[order[0]] if order else (-1790, 3430)
            if was == 5 and y == -12288 and math.hypot(to[0] - x, to[1] - z) < 330:
                n += 1; self.exploding(); self.sniper((0, -12750, 4150), (4, 5, 6, 5)[n % 4], 3, (5,)); continue
            self.tick(to if math.hypot(to[0] - x, to[1] - z) > 150 else None, n=2)

    def over(self):
        """Specter is caught: the ending, the credits, and the screen for saving (mode 0x1D) as the last thing."""
        if self.e.read_mem(EVENTS + 12, 1)[0] != 5 or self.p.area != 0x57:
            return False
        if not getattr(self, 'ended', False):
            self.ended = True; self.say('    Specter is in the net'); self.p.exact(False); self.pic('caught'); end = time.time() + 240; k = 0
            while self.p.mode != 0x1D and time.time() < end:
                try:
                    self.e.wait_frames(20, stall=25)
                except TimeoutError:
                    pass
                k += 1
                if G.dialog_open(self.e):
                    G.dismiss_dialogs(self.e)
                if k % 25 == 0:
                    self.pic('the ending')
            self.pic('saving'); self.say('    the ending is over, the game wants to be saved' if self.p.mode == 0x1D else f'    still in mode {self.p.mode:#x}')
        return True

    def room57(self):
        """Specter himself, after all monkeys: four hits with pellets, then five more, for which one has to stay near him
        until his shield has counted down; and at the very end the net."""
        self.menu(CLUB, SLING, HOOP, NET); C, B = 0x80142320, 0x80142338; n = 0
        while self.here() and not self.over():
            if self.e.r16(0x800F4450):
                self.rest(3); self.at = G.player_pos(self.e); continue
            state = self.e.read_mem(C, 2)[1]; low = state >= 0x13; b = self.e.read_mem(B, 0xA0); q = struct.unpack_from('<3i', b, 0x24); hp = b[0x7E]; pause, shield = struct.unpack_from('<Hh', b, 0x90); x, y, z = self.at
            d = math.hypot(q[0] - x, q[2] - z) or 1; self.tell((low, hp, state == 26), f'Specter has {hp} left (part {1 + low})' if state != 26 else 'Specter lies there: the net')
            if state == 26:
                self.hold(NET)
                if d > 230:
                    self.tick((q[0], q[2]))
                else:
                    self.strike(q, 9)
                continue
            if not low:                             # he floats beyond the edge, 1,100 above: through his own eyes, the view tilted up
                if math.hypot(x, z) > 500:
                    self.tick((0, 0))
                elif state in (1, 4, 13, 14) and hp:
                    n += 1; self.exploding(0); self.sniper((q[0], q[1] - 590, q[2]), (11, 10, 12)[n % 3], 3, (1, 4, 13, 14), states=C + 1)
                else:
                    self.tick()
            elif shield <= 0 and not pause and hp:
                self.exploding(2); x, y, z = self.at; self.tick((q[0], q[2]) if d > 700 else None, (2 * x - q[0], y, 2 * z - q[2]), n=7); self.rest(4)      # pull away from him, let go; shorter pulls do not shoot
            else:
                self.tick((q[0], q[2]) if d > 500 else None, n=2)

    # -- one room ---------------------------------------------------------------------------------------------------
    def play(self, seconds=150):
        p = self.p; p.settle('the room', lambda: p.mode in bosses.ONFOOT and not G.dialog_open(self.e), 60); p.exact(True); self.at = G.player_pos(self.e)
        began = time.time(); d0 = p.deaths; self.say(f'== room {self.area:02x}, events {self.events}'); self.pic(f'room {self.area:02x}')
        while p.area == self.area and time.time() - began < seconds and not self.over():
            try:
                getattr(self, f'room{self.area:02x}')()
                for _ in range(40):
                    if not self.here():
                        break
                    self.rest(3)
            except TimeoutError as x:
                self.say('    (', x, 'at', self.at, 'mode', p.mode, ')')
            except train.Lost as x:
                self.say('    LOST:', x); self.pic('lost')
            p.exact(False); p.settle('what comes next', lambda: p.mode in bosses.ONFOOT, 40); p.exact(p.area == self.area); self.at = G.player_pos(self.e)
        p.exact(False); self.say(f'   from {self.area:02x} to {p.area:02x} after {time.time() - began:.0f} s, lives lost {p.deaths - d0}, events {self.events}'); self.pic('out of it')
        return p.area != self.area


ROUTE = (0x45, 0x48, 0x49, 0x4A, 0x4B, 0x4C, 0x48, 0x45, 0x47, 0x45, 0x46, 0x45, 0x4D, 0x45, 0x4E, 0x4F, 0x55, 0x4F, 0x50, 0x51, 0x52, 0x50, 0x54, 0x50, 0x53, 0x56, 0x58)
RIDES = (0x49, 0x4A)


def ride(p):
    """The roller coasters drive by themselves. Without dodging, 6 and 10 things hit him: the script tops his health up."""
    here = p.area; hits = 0; p.exact(False)
    while p.area == here and time.time() < p.end:
        try:
            p.e.wait_frames(6); hp = struct.unpack('<h', p.e.read_mem(0x800EC2C8, 2))[0]
        except TimeoutError:
            continue
        if 0 < hp < 5:
            hits += 1; p.e.write_mem(0x800EC2C8, struct.pack('<h', 5))
    p.say(f'   rode {here:02x} to its end, hit {hits} times')


def door(p, to, seconds=90):
    """In a room with new land: on foot to the door that leads to room `to`, and through it."""
    here = p.area; p.settle('the room', lambda: p.mode in bosses.ONFOOT and not G.dialog_open(p.e), 40); x = next(x for x in p.rooms[here].exits if x['to'] == to)
    for _ in range(4):
        p.exact(True); p.steer = G.Steer(p.e); r = p.go(lambda: x['pos'], here, seconds, near=20)
        if p.area != here or (r is not None and p.settle('the door', lambda: p.area != here, 6)):
            break
        if r is None:                                    # he fell, and starts again at the way in; or the door has just opened
            p.exact(False)
            if not p.settle('another start', lambda: p.area != here or p.mode in bosses.ONFOOT, 40) or p.area != here:
                break
        p.say(f'   did not get to the door ({r}), now at {[round(v) for v in G.player_pos(p.e)]}'); p.pic('stuck')
    p.exact(False)


def on_foot(p, a):
    """Whether the player finds its own way through a room; the others are played by the scripts above."""
    return a in p.rooms and a not in getattr(p, 'scripted', ())


def catch(p):
    """All monkeys of a room, with a few fresh starts. Remembers the room if somebody got away for good."""
    here = p.area; missed = p.__dict__.setdefault('missed', set()); missed.discard(here)
    for _ in range(3):
        p.exact(True); p.steer = G.Steer(p.e); p.stay(here, {})
        if p.area != here or all(m['state'] in (2, 3) for m in G.monkeys(p.e)):
            return
    missed.add(here)


def again(p):
    """A second visit, after the credits, for the monkeys that got away: the gate room's doors are open by now."""
    castle = (0x45, 0x4E, 0x4F, 0x55, 0x4F, 0x50, 0x51, 0x52, 0x50, 0x54); ways = [(0x45, 0x48, 0x45), (0x45, 0x4D, 0x45)] + ([castle] if p.missed & set(castle) else [])
    for way in ways:
        if not p.missed & set(way):
            continue
        for here, to in zip(way, way[1:] + (None,)):
            p.settle('the room', lambda: p.area == here and p.mode in bosses.ONFOOT, 60)
            if here in p.missed:
                catch(p)
            if p.area != here:                   # all monkeys caught: the level is over
                p.settle('the Time Station', lambda: p.area == 0x58 and p.mode in bosses.ONFOOT, 100); return True
            if to is None or not p.missed:
                break
            if on_foot(p, here):
                door(p, to)
            else:
                end = End(p); end.goal = to; end.play(200)
            if not p.settle(f'room {to:02x}', lambda: p.area == to and p.mode in bosses.ONFOOT, 100):
                p.pic('not there'); return False
    return False


def last_level(p, start=0, all_monkeys=False):
    """From the gate room to Specter's robot and the credits, as the game goes: every door on foot, every fight fought."""
    for k in range(start, len(ROUTE) - 1):
        here, to = ROUTE[k], ROUTE[k + 1]; p.step = k
        if p.area != here:
            p.say(f'   in {p.area:02x} and not in {here:02x}'); return False
        p.say(f'-- {here:02x} -> {to:02x}, events {p.e.read_mem(EVENTS, 14).hex(" ")}')
        if here in RIDES:
            p.pic(f'ride {here:02x}'); ride(p)
        elif on_foot(p, here):
            p.settle('the room', lambda: p.mode in bosses.ONFOOT, 40); p.pic(f'room {here:02x}')
            if all_monkeys:
                catch(p)
            if hasattr(p, 'errand'):                      # on the original land there is more to do than to walk
                p.errand(to)
            door(p, to)
        else:
            end = End(p); end.goal = to; end.play(200)
        if not p.settle(f'room {to:02x}', lambda: p.area == to and (to in RIDES or p.mode in bosses.ONFOOT), 240 if to == 0x58 else 100):
            p.pic('not there'); return False
    p.say(f'   SPECTER\'S LAND: played to the credits and back in the Time Station, events {p.e.read_mem(EVENTS, 14).hex(" ")}'); p.pic('the end'); return True


def main():
    import play_game
    cue, rooms, area, out = sys.argv[1], json.load(open(sys.argv[2])), int(sys.argv[3], 16), sys.argv[4]; os.makedirs(out, exist_ok=True)
    p = play_game.Player(cue, rooms, out, float(sys.argv[5]) if len(sys.argv) > 5 else 90)
    try:
        p.e.boot_to_gameplay(area, timeout=60); p.e.w32(0x800F51C4, 0xFF)      # what a player owns by then
        if len(sys.argv) > 6:                            # from this step of the route on
            for k in sys.argv[7:]:                       # events that have happened by then (docs/re/story-events.md)
                p.e.write_mem(EVENTS + int(k), b'\5')
            if sys.argv[7:]:                             # a room reads them when he comes in
                emu.warp_to_area(p.e, 0x48, 0); p.e.wait_frames(60); emu.warp_to_area(p.e, area, 2); p.e.wait_frames(60)
            last_level(p, int(sys.argv[6]), bool(os.environ.get('PLAY_ALL')))
        else:
            end = End(p); end.goal = 0x48; end.play()
    except Exception as x:
        p.say('ENDED:', repr(x)[:200], G.player_pos(p.e))
    finally:
        p.exact(False); p.e.quit(); p.sheet(f'room{area:02x}')


if __name__ == '__main__':
    main()
