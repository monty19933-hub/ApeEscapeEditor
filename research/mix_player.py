"""Plays rooms with their original layout by stick and buttons: finds ways with ways.mts, runs, jumps, swims and flies along
them, and nets monkeys. For mixed games, which keep the land of the original (play_mix.py).

What it does that a player cannot is written down in `Mixed.helps`, each time with room, place and reason.
"""
import base64
import importlib
import json
import math
import os
import struct
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu  # noqa: E402
import gameplay as G  # noqa: E402
import play_game  # noqa: E402
import specter  # noqa: E402
import train  # noqa: E402
from bosses import CLUB, HOOP, NET, R1  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOLUMES, VOLUME_COUNT = 0x800F455C, 0x800F45D4
PUNCH = 5
FLYER = 6
CAR = 7
JUMPS = ('hop', 'leap', 'dash', 'fly', 'board')          # before these he has to stand where he was told
TALK = bool(os.environ.get('PLAY_TALK'))


class Ways:
    """The way finder (ways.mts) as a program that runs beside this one."""

    def __init__(self, disc):
        self.p = subprocess.Popen([os.path.join(ROOT, 'node_modules/.bin/tsx'), os.path.join(ROOT, 'research/ways.mts'), 'serve', disc],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def ask(self, **q):
        self.p.stdin.write(json.dumps(q) + '\n'); self.p.stdin.flush(); a = json.loads(self.p.stdout.readline())
        if 'error' in a:
            raise RuntimeError('ways: ' + a['error'])
        return a

    def close(self):
        self.p.stdin.close(); self.p.wait(5)


class Piece:
    """A volume that moves (docs/re/moving-things.md): where it will be, to the pass."""

    def __init__(self, room, i, raw):
        self.i = i; self.p = struct.unpack_from('<3h', raw, 6); self.pos = struct.unpack_from('<3h', raw, 0); self.kind = raw[0x12]; word = struct.unpack_from('<H', raw, 0x12)[0]
        self.t, self.node = struct.unpack_from('<h', raw, 0x0C)[0], struct.unpack_from('<h', raw, 0x22)[0]; self.home = struct.unpack_from('<3h', raw, 0x24); self.nodes = room.nodes
        self.radius, self.length = struct.unpack_from('<2h', raw, 0x1A); self.plane = word >> 8 & 0xF; self.sign = 1 if word >> 12 == 0 else -1
        self.middle = room.middle(self.node) if self.kind == 3 and self.node >= 0 else self.home

    def later(self, n):
        """Its place in n passes."""
        return next(iter(self.places([n])))

    def places(self, when):
        if self.kind == 3:
            a, b = {1: (0, 2), 2: (1, 2), 3: (0, 1)}.get(self.plane, (0, 2)); m = self.middle; u, v = self.pos[a] - m[a], self.pos[b] - m[b]
            for n in when:
                w = 2 * math.pi * n / max(1, self.length) * self.sign; q = list(self.pos); q[a] = m[a] + u * math.cos(w) - v * math.sin(w); q[b] = m[b] + u * math.sin(w) + v * math.cos(w); yield tuple(q)
            return
        a, node, t, now = self.home, self.node, self.t, 0
        for n in when:
            while now < n:
                x, y, z, frames, nxt = self.nodes[node]; left = 2 * frames - t
                if left > n - now:
                    t += n - now; now = n
                else:
                    now += max(1, left); t = 0; a = (x, y, z); node = nxt
                    if self.nodes[node][3] <= 0:
                        a = self.nodes[node][:3]; node = self.nodes[node][4]
            x, y, z, frames, _ = self.nodes[node]; k = t / max(1, 2 * frames); yield (a[0] + (x - a[0]) * k, a[1] + (y - a[1]) * k, a[2] + (z - a[2]) * k)

    @property
    def round(self):
        if self.kind == 3:
            return abs(self.length)
        n, node, seen = 0, self.node, 0
        while seen < 900:
            _, _, _, frames, nxt = self.nodes[node]; n += 2 * max(0, frames); node = nxt; seen += 1
            if node == self.node:
                break
        return n

    def ferry(self):
        """One round for the way finder: places at least 100 apart, and those where it rests."""
        r = min(self.round, 3000); at, t, was = [], [], None
        for n, q in enumerate(self.places(range(0, r + 1, 2))):
            if was is None or math.dist(q, was) >= 100:
                if was is not None and math.dist(q, was) > 1000:      # jumps back: only from here on, and no loop
                    at, t = [], []; cut = True
                at.append([round(v) for v in q]); t.append(2 * n); was = q
        whole = all(math.dist(at[k], at[k + 1]) < 1000 for k in range(len(at) - 1)) and math.dist(at[0], at[-1]) < 500
        return {'i': self.i, 'p': list(self.p), 'at': at, 't': t, 'loop': whole, 'round': r}


class OldRoom(specter.End):
    """One visit to a room with its original layout."""

    def __init__(self, player):
        super().__init__(player); self.avoid = {}; self.why = None; self.idle = 0; self.blocks = []

    # -- the room as it is now -----------------------------------------------------------------------------------------
    @property
    def nodes(self):
        if not hasattr(self, '_nodes'):
            raw = self.e.read_mem(self.e.r32(0x800F4564), 16 * 1200); self._nodes = [(*struct.unpack_from('<3h', raw, o), *struct.unpack_from('<2h', raw, o + 12)) for o in range(0, len(raw), 16)]
        return self._nodes

    def middle(self, i):
        return struct.unpack('<3h', self.e.read_mem(self.e.r32(VOLUMES) + 56 * i, 6))

    def piece(self, i):
        return Piece(self, i, self.e.read_mem(self.e.r32(VOLUMES) + 56 * i, 56))

    def pieces(self):
        """What moves in this room and is big enough to stand on."""
        n = self.e.r16(VOLUME_COUNT); raw = self.e.read_mem(self.e.r32(VOLUMES), 56 * n); out = []
        for i in range(n):
            r = raw[56 * i:56 * i + 56]; p = struct.unpack_from('<3h', r, 6); state = struct.unpack_from('<H', r, 0x18)[0]
            if r[0x12] in (2, 3) and state & 0x800F == 2 and p[0] >= 160 and p[2] >= 160 and not (r[0x12] == 2 and struct.unpack_from('<h', r, 0x22)[0] < 0):
                out.append(Piece(self, i, r))
        return out

    def aboard(self):
        """The moving piece he stands on, if any."""
        for q in self.pieces():
            if abs(self.at[0] - q.pos[0]) < q.p[0] + 30 and abs(self.at[2] - q.pos[2]) < q.p[2] + 30 and abs(self.at[1] - (q.pos[1] - q.p[1])) < 60:
                return q

    def loose(self):
        """Doors, blocks and platforms. What is on the move is neither wall nor ground: parked far away."""
        n = self.e.r16(VOLUME_COUNT); raw = bytearray(self.e.read_mem(self.e.r32(VOLUMES), 56 * n)); doors = {r[2] for k, r in self.doors() if (self.area, k) not in self.p.shut}
        for o in range(0, len(raw), 56):
            if o // 56 in doors:
                struct.pack_into('<3h', raw, o, 30000, 0, 30000); continue
            kind, state = raw[o + 0x12], struct.unpack_from('<H', raw, o + 0x18)[0]
            if kind == 9 or state & 0x8000:
                continue
            if kind and state & 0xF == 2 and kind != 1:
                struct.pack_into('<3h', raw, o, 30000, 0, 30000)
            else:
                struct.pack_into('<3h', raw, o, *(round(v / 16) * 16 for v in struct.unpack_from('<3h', raw, o)))
        return base64.b64encode(raw).decode()

    @property
    def flyer(self):
        return bool(self.e.r32(play_game.GADGETS) & 1 << FLYER)

    dash = False            # running with the Super Hoop

    def way(self, *goals, start=None, quick=False, **more):
        """Ways to these places from where he is, by what he owns: [{'way': [...] or None, 'near': ...}]."""
        if not start and self.e.r32(self.HOLDS) in (5, 6):    # still on a pole or a bar: off
            self.tick(None, None, R1, 4); self.rest(20)
        was = None                                           # not in the middle of a jump
        for _ in range(20):
            self.at = G.player_pos(self.e)
            if self.at[1] == was or quick:
                break
            was = self.at[1]; self.rest(2)
        if (self.depth() or 0) > 150:
            self.surface()
        self.p.care(); now = self.e.r32(emu.LOOPS); self.idle = self.idle + 1 if now == getattr(self, 'planned', None) and not start else 0; self.planned = now
        if self.idle > 2:                        # planned again without a step: something the way finder does not know
            self.shake(self.idle)
        self.avoid = {k: v for k, v in self.avoid.items() if v > now}
        on = None if start else self.aboard(); moving = [q.ferry() for q in self.pieces()]
        goals = [(g[0], g[1] - max(0, self.depth(g) or 0), g[2]) for g in goals]
        goals = [g if g[1] > self.at[1] - 1e9 else g for g in goals]
        a = self.p.ways.ask(room=self.area, volumes=self.loose(), ferries=moving, on=on and on.i, onAt=on and list(on.pos), to=[list(map(round, g)) for g in goals], fly=self.flyer, avoid=list(self.avoid), blocks=[b[:4] for b in self.blocks if b[4] > now], **{'from': list(start or self.at)}, **more)
        return a['ways']

    def ground(self, q, low, far, high):
        """Places to stand near a point."""
        return self.p.ways.ask(room=self.area, volumes=self.loose(), to=[list(map(round, q))], ask='ground', min=low, max=far, high=high, **{'from': list(self.at)})['places']

    def sights(self, q, face=None):
        """Places he can get to from which he sees a point."""
        return self.p.ways.ask(room=self.area, volumes=self.loose(), to=[list(map(round, q))], ask='sights', face=face, fly=self.flyer, **{'from': list(self.at)})['places']

    # -- moving ----------------------------------------------------------------------------------------------------------
    def follow(self, way, goal=None, most=1e9, near=70):
        """Goes along a way. Returns 'there', 'gone' (another room), 'again' (off the way: look for a new one)."""
        t0 = self.e.r32(emu.LOOPS)
        for k in range(1, len(way)):
            step, was = way[k], way[k - 1]; x, y, z = step['at']; how = step['how']; last = k == len(way) - 1
            if self.e.r32(emu.LOOPS) - t0 > most:
                return 'again'
            if TALK:
                print('      ', how, was['at'], '->', step['at'], 'Spike', self.at, flush=True)
            if how in ('leap', 'fly', 'hop', 'dash'):
                r = self.jump(was['at'], (x, y, z), how, slope=step.get('slope'))
            elif how == 'board':
                r = self.board(was['at'] if was['how'] != 'board' else None, step)
            elif how == 'off':
                r = self.leave(step)
            else:
                self.edge = was['at']
                r = self.run((x, y, z), how, near if last else 60, way[k + 1]['how'] if not last else None, max(y, was['at'][1]))
            if not r:
                if self.p.area != self.area or self.p.mode not in play_game.PLAYING:
                    return 'gone'
                if how not in ('walk', 'swim'):
                    spot = lambda p: ','.join(str(math.floor(v / 128 + .5)) for v in p)
                    self.avoid[spot(was['at']) + '>' + spot(step['at'])] = self.e.r32(emu.LOOPS) + 3000
                return 'again'
        return 'there'

    def run(self, to, how, near, then=None, low=None):
        """To the next corner of a way. False: stuck, or not on the way any more."""
        x, y, z = to; high = None; low = y if low is None else low; best = 1e9; still = 0; belt = False; near = 34 if then in JUMPS else near; e = self.e
        for n in range(400):
            if not self.here():
                return False
            d = math.hypot(x - self.at[0], z - self.at[2])
            if d < near and (abs(self.at[1] - y) < 200 or how == 'swim'):
                return True
            if how == 'drop' and d < near + 40 and self.at[1] < y - 100:     # still up on the edge, or on the way down
                self.tick((x + (x - self.edge[0]), z + (z - self.edge[2])) if self.at[1] == high else None); high = self.at[1]; continue
            high = self.at[1]
            if self.at[1] > low + 420 and how != 'swim':
                return False
            still = still + 1 if d > best - 5 else max(0, still - 3); best = min(best, d)
            if still > 5 and then in JUMPS and d < 80 and abs(self.at[1] - y) < 150:      # as close to a wall as he gets
                return True
            if still > 14:
                if still == 15:                         # something small is in the way
                    self.tick((x, z), None, R1, 6); self.tick((x, z), n=12)
                elif still >= 26:
                    if not self.stuck() and d > 60:         # nothing the way finder knows of: around it from now on
                        self.blocks.append([round(self.at[0] + 120 * (x - self.at[0]) / d), round(self.at[1]), round(self.at[2] + 120 * (z - self.at[2]) / d), 105, e.r32(emu.LOOPS) + 4000])
                        if TALK:
                            print('       in the way:', self.blocks[-1], 'going to', to, flush=True)
                    return False
            wet = how == 'swim'
            if still == 4 and how == 'walk' and not belt and self.zone(2, 60):
                belt = True                                 # a conveyor belt carries him back, 24 of his 30 a pass: not while he is in the air
            if belt:
                still = min(still, 12); self.tick((x, z), None, R1 if n % 8 < 4 and d > 200 else 0); continue
            if self.dash and how == 'walk' and d > 420 and abs(self.at[1] - y) < 60:      # with the Super Hoop: 62 a pass
                self.tick((x, z), 'spin'); continue
            self.tick((x, z), None, R1 if wet and n % 24 < 4 and still > 6 else 0, mag=1.0 if d > 125 or then not in JUMPS else 0.9 if d > 50 else 0.8)
        return False

    def jump(self, a, b, how, still=True, slope=False):
        """From a to b through the air; both are places on the ground. hop: one jump; leap: a double jump from standing;
        dash: one with a run-up; fly: with the Sky Flyer from the top on."""
        e = self.e; x, y, z = b; up = a[1] - y; far = math.hypot(x - a[0], z - a[2]); to = (x, z)
        if how == 'fly' and e.read_mem(G.GADGET, 1)[0] != FLYER:
            self.take(FLYER)
        if how == 'dash':
            u = ((x - a[0]) / far, (z - a[2]) / far); back = (a[0] - 190 * u[0], a[1], a[2] - 190 * u[1])
            if not self.run(back, 'walk', 30, 'leap'):
                return False
            self.rest(3); y0 = self.at[1]
            for _ in range(20):                               # until the next step would lead over the edge
                self.tick(to)
                if (self.at[0] - a[0]) * u[0] + (self.at[2] - a[2]) * u[1] > -22:
                    break
            self.tick(to, None, R1, 6); self.tick(to, None, 0, 4); self.tick(to, None, R1, 6); k = 16
        elif slope and how != 'fly' and far > 1:                 # standing still he would slide down: out of the run
            if math.hypot(a[0] - self.at[0], a[2] - self.at[2]) > 60 and not self.run(a, 'walk', 50):
                return False
            y0 = self.at[1]; self.tick(to, None, R1, 6); k = 6
        else:
            if math.hypot(a[0] - self.at[0], a[2] - self.at[2]) > 40 and not self.run(a, 'walk', 36, 'leap'):
                return False
            if still:
                self.rest(3)
            y0 = self.at[1]; self.tick(None, None, R1, 2); self.tick(to, None, R1, 4); k = 6
            if how == 'fly':
                return self.glide(b, up)
        double = how == 'leap'; second = 12; was = self.at; flat = 0; path = []; fell = 0
        for k in range(k, 110):
            if not self.here():
                return False
            path.append(self.at); v = (self.at[0] - was[0], self.at[2] - was[2]); vy = was[1] - self.at[1]; flat = flat + 1 if vy == 0 and k > 14 else 0; was = self.at
            # On the ground again: his height stays, or his fall ended at once, which it does on a slope, too.
            if flat > 1 or self.at[1] > max(y, y0) + 700 or fell < -12 and vy > fell + 9 and k > (second + 8 if double else 9):
                break
            fell = vy
            # How long he stays in the air, and whether he needs more speed for the rest of the way.
            above = y - self.at[1]; left = max(1.0, (vy + math.sqrt(max(0.0, vy * vy + 10.8 * above))) / 5.4) if not double or k > second + 2 else 26
            # In the air his speed changes by 1 a pass, whichever way the stick is held (measured, docs/re/gameplay-ram.md 7.3).
            dx, dz = x - self.at[0], z - self.at[2]; d = math.hypot(dx, dz); speed = (v[0] * dx + v[1] * dz) / d if d > 1 else 0
            coast = speed * left - left * left / 2 if speed > left else max(0, speed) ** 2 / 2
            aim = (x, z) if coast < d and d > 12 or double and k <= second + 2 and d > 60 else None
            self.tick(aim, None, R1 if double and second <= k < second + 6 else 0)
        self.rest(3); self.at = G.player_pos(e); ok = abs(self.at[1] - y) < min(150, max(50, up / 2) if up > 60 else 150) and math.hypot(x - self.at[0], z - self.at[2]) < 420
        if TALK and not ok:
            print('       missed', how, a, '->', b, 'now', self.at, 'by', path[::5], flush=True)
        return ok

    def glide(self, b, up):
        """With the Sky Flyer from the top of the jump on: first up, then over, and down there."""
        x, y, z = b; was = None; flat = 0; high = self.at[1]; d = math.hypot(x - self.at[0], z - self.at[2])
        spot = up > 560 and d < 600                          # up a wall: rises on the spot, and goes over from the height of the jump on
        to = None if spot else (x, z); self.tick(to, None, 0, 6); self.tick(to, None, R1, 6); self.tick(to, None, 0, 2)
        for k in range(200):
            if not self.here():
                return False
            d = math.hypot(x - self.at[0], z - self.at[2]); above = y - self.at[1]; high = min(high, self.at[1])
            go = True
            if d < 120 and above > 0:                    # above it: let go and come down
                self.tick((x, z) if d > 40 else None, None, 0)
            else:
                self.tick((x, z) if go else None, 'spin')
            flat = flat + 1 if self.at[1] == was and k > 12 else 0; was = self.at[1]
            if flat > 2 or self.at[1] > y + 1200:
                break
        self.rest(4); self.at = G.player_pos(self.e)
        return abs(self.at[1] - y) < 150 and math.hypot(x - self.at[0], z - self.at[2]) < 420

    def rim(self, q, at, inset=110):
        """The place on a piece (its place q, half sizes p) nearest to `at`."""
        (x, y, z), p = q; a, b = max(0, p[0] - inset), max(0, p[2] - inset)
        return min(x + a, max(x - a, at[0])), y - p[1], min(z + b, max(z - b, at[2]))

    def wait_for(self, i, ready, passes):
        """Stands still until ready(piece) gives something, at most so long."""
        for _ in range(passes):
            r = ready(self.piece(i))
            if r is not None:
                return r
            self.rest(1); self.at = G.player_pos(self.e)
            if self.p.area != self.area or self.p.mode not in play_game.PLAYING:
                return None

    def board(self, a, step):
        """Onto a moving piece as it comes by."""
        if step['piece'] < 0:
            return self.climb(a, step['pos'])
        if a is not None and math.hypot(a[0] - self.at[0], a[2] - self.at[2]) > 60 and not self.run(a, 'walk', 45):
            return False
        self.rest(3); self.at = G.player_pos(self.e); i, spot = step['piece'], step['pos']; far = lambda q: math.hypot(q[0] - self.at[0], q[2] - self.at[2])
        def ready(q):
            soon = q.later(34); to = self.rim((soon, q.p), self.at); up = self.at[1] - to[1]; d = far(to)
            if math.dist(soon, spot) > 260 or up > 540 or d > (640 if up < 60 else 560 if up < 220 else 430) or math.dist(q.later(70), soon) > 900:
                return None
            return to
        to = self.wait_for(i, ready, min(1500, self.piece(i).round + 60))
        if to is None:
            return False
        up = self.at[1] - to[1]; d = far(to)
        self.jump(self.at, to, 'leap' if up > 200 or d > 180 else 'hop', still=False)
        for _ in range(4):
            q = self.aboard()
            if q and q.i == i:
                return True
            self.rest(4); self.at = G.player_pos(self.e)
        return False

    HOLDS = 0x800F44A0      # 5: he holds on to a pole or a trunk, 6: he hangs on a bar

    def climb(self, a, top):
        """Up a pole or a trunk: runs at it, jumps, and then the stick towards it (15 a pass). On a pole he stops with his feet 256
        below its top; on a trunk he swings himself onto the top."""
        e = self.e; x, y, z = top; holds = lambda: e.r32(self.HOLDS) == 5
        for again in range(4):
            if not holds():
                if a is not None and math.hypot(a[0] - self.at[0], a[2] - self.at[2]) > 60 and not self.run(a, 'walk', 45):
                    return False
                for _ in range(40):
                    if not self.here() or math.hypot(x - self.at[0], z - self.at[2]) < 330:
                        break
                    self.tick((x, z), mag=.8)
                self.tick((x, z), None, R1, 4)
                for _ in range(30):
                    self.tick((x, z))
                    if holds():
                        break
            was = None
            for _ in range(300):
                if not holds() or not self.here():
                    break
                self.tick((x, z), n=3); q = G.player_pos(e)[1]
                if q == was and abs(q - y) < 60:
                    break
                was = q
            self.rest(1 if holds() else 6); self.at = G.player_pos(e)
            if abs(self.at[1] - y) < 90 and math.hypot(x - self.at[0], z - self.at[2]) < 130:
                return True
            if a is None or abs(self.at[1] - a[1]) > 150 or not self.here():
                break
        if TALK:
            print('       pole at', top, 'not climbed, now', self.at, 'holds', holds(), flush=True)
        return False

    def off_pole(self, to):
        """Jumps from the top of a pole to a place; from a trunk he is on top of he goes on as from any other place."""
        self.at = G.player_pos(self.e); up, d = self.at[1] - to[1], math.hypot(to[0] - self.at[0], to[2] - self.at[2])
        if self.e.r32(self.HOLDS) != 5:
            return abs(up) < 90 and d < 130
        curve = ((255, 455), (330, 440), (414, 370), (506, 255), (599, 90), (692, -125), (785, -390), (878, -700), (971, -1060), (1060, -1350)); reach = -9e9
        for (p, h), (q, k) in zip(curve, curve[1:]):
            if d <= q:
                reach = h + (k - h) * max(0, d - p) / (q - p); break
        return self.jump(self.at, to, 'leap' if up < reach - 20 or not self.flyer else 'fly', still=False)

    def leave(self, step):
        """Down from the piece he rides, where it comes nearest to a place."""
        if step['piece'] < 0:
            return self.off_pole(step['at'])
        i, spot, to = step['piece'], step['pos'], step['at']; self.at = G.player_pos(self.e); q = self.piece(i); rim = self.rim((q.pos, q.p), to, 90)
        for _ in range(30):                                  # to the side where he gets off
            q = self.piece(i); rim = self.rim((q.pos, q.p), to, 90); d = math.hypot(rim[0] - self.at[0], rim[2] - self.at[2])
            if d < 60 or not self.here():
                break
            self.tick((rim[0], rim[2]), mag=.9 if d < 160 else 1.0)
        self.rest(2); self.at = G.player_pos(self.e)
        go = self.wait_for(i, lambda q: True if math.dist(q.later(5), spot) < 130 else None, min(3000, q.round + 60))
        if go is None:
            return False
        self.at = G.player_pos(self.e); up = self.at[1] - to[1]; d = math.hypot(to[0] - self.at[0], to[2] - self.at[2])
        if -90 < up < 70 and d < 260 or up < -90 and d < 330:
            for _ in range(30):
                if not self.here() or math.hypot(to[0] - self.at[0], to[2] - self.at[2]) < 60:
                    break
                self.tick((to[0], to[2]), mag=.9)
            self.rest(3); self.at = G.player_pos(self.e); return abs(self.at[1] - to[1]) < 200
        return self.jump(self.at, to, 'fly' if self.flyer and (d > 600 or up > 560) else 'leap' if up > 200 or d > 180 else 'hop', still=False)

    def take(self, n):
        """A gadget in hand. The four buttons are filled as in the Select menu."""
        slots = list(self.e.read_mem(0x800F51A8, 4))
        if n not in slots:
            self.menu(CLUB, HOOP if n != FLYER else FLYER, n if n not in (CLUB, NET, HOOP, FLYER) else 0xFF, NET)
        self.hold(n)

    def travel(self, goal, seconds=60, near=70, reach=400, high=420):
        """To a place that may move. goal() gives it, or None when it is over. True: there; None: another room; False: no way."""
        self.dash = False
        end = self.e.r32(emu.LOOPS) + seconds * 30; lost = 0
        while self.e.r32(emu.LOOPS) < end:
            if not self.here() or self.p.mode not in play_game.PLAYING:
                return None
            q = goal()
            if q is None:
                return False
            if math.hypot(q[0] - self.at[0], q[2] - self.at[2]) < near and abs(q[1] - self.at[1]) < 260:
                return True
            w = self.way(q, reach=reach, high=high)[0]
            if w['way'] is None:
                self.why = w; lost += 1
                if lost > (4 if w.get('why') == 'no ground here' else 1):
                    return False
                self.rest(20)
                if w.get('why') == 'no ground here':
                    self.shake(lost)
                continue
            r = self.follow(w['way'], near=near)
            if r == 'gone':
                return None
            if r == 'there':
                return True
        self.why = {'why': 'time'}; return False

    def rest(self, n=1):
        self.p.care(); super().rest(n)

    @property
    def pools(self):
        """Surfaces of the water: x, z, half sizes, bottom, top (as in the game: up is negative)."""
        if not hasattr(self, '_pools'):
            self._pools = [(v['pos'][0], v['pos'][2], v['p'][0], v['p'][2], v['pos'][1], v['pos'][1] - v['p'][1]) for v in self.volumes if v['kind'] == 9 and v['zone_type'] == 1]
        return self._pools

    def depth(self, p=None):
        """How far below the surface of the water a place is; None on land."""
        x, y, z = p or self.at
        return max((y - top for px, pz, w, d, low, top in self.pools if abs(x - px) <= w and abs(z - pz) <= d and top < y <= low + 60), default=None)

    def zone(self, kind, up):
        """Whether he is in a zone of a type: 4 lava and molten metal, 2 a conveyor belt (docs/re/level-format.md, section 5.4)."""
        raw = self.e.read_mem(self.e.r32(VOLUMES), 56 * self.e.r16(VOLUME_COUNT)); x, y, z = self.at
        for o in range(0, len(raw), 56):
            if raw[o + 0x12] == 9 and raw[o + 0x13] == kind:
                q, p = struct.unpack_from('<3h', raw, o), struct.unpack_from('<3h', raw, o + 6)
                if abs(x - q[0]) <= p[0] and abs(z - q[2]) <= p[2] and q[1] + 40 > y > q[1] - p[1] - up:
                    return True
        return False

    def hot(self):
        """It burns, and flings him up to 1,500 high again and again."""
        return self.zone(4, 1700)

    def cool(self):
        """Out of it: he can steer while he flies, so on to the nearest ground."""
        spots = [g for g in self.ground(self.at, 0, 4200, 1500)]
        if not spots:
            return False
        t = min(spots, key=lambda g: math.hypot(g[0] - self.at[0], g[2] - self.at[2])); ys = []
        for _ in range(600):
            self.tick((t[0], t[2]) if math.hypot(t[0] - self.at[0], t[2] - self.at[2]) > 60 else None); ys = [*ys[-3:], self.at[1]]
            if not self.here() or len(ys) > 3 and len(set(ys)) == 1 and not self.hot() or math.hypot(t[0] - self.at[0], t[2] - self.at[2]) < 90 and len(set(ys)) == 1:
                break
        self.p.say(f'  out of the heat in {self.area:02x}: Spike {self.at}'); return True

    def shake(self, k):
        """In a place the way finder does not know: jumps about."""
        if self.hot() and self.cool():
            return
        w = k * 3 * math.pi / 4; to = (self.at[0] + 600 * math.sin(w), self.at[2] + 600 * math.cos(w))
        self.tick(to, n=2); self.tick(to, None, R1, 6); self.tick(to, None, 0, 6); self.tick(to, None, R1, 6); self.tick(to, n=16); self.rest(6)

    # -- switches and gates ---------------------------------------------------------------------------------------------------
    # Plates to stand on; targets for club and slingback; wheels that the club turns, a push at a time, until word 11 has reached
    # word 3: their gate goes up with them (measured in room 08).
    PLATES, TARGETS, WHEELS = (50,), (41, 42, 43, 44, 45), (55, 56, 57, 58)

    def records(self):
        """The mechanisms of the room: 24 bytes each, twelve words (docs/re/level-format.md, section 7)."""
        n = self.p.rooms[self.area].records; raw = self.e.read_mem(self.e.r32(0x800F4570), 24 * n); return [struct.unpack_from('<12h', raw, 24 * k) for k in range(n)]

    def doors(self):
        """Type 1 opens by itself for whoever stands in front of it (seen in room 0b); type 101 waits for its switch.
        Some of type 1 wait for switches as well: those are `shut` once he has stood in front of them in vain."""
        return [(k, r) for k, r in enumerate(self.records()) if r[0] == 1 and r[2] >= 0]

    def stuck(self):
        """Something does not let him through: is it a door that stays shut?"""
        for k, r in self.doors():
            v = self.piece(r[2]); q, p = v.pos, v.p
            if abs(self.at[0] - q[0]) < p[0] + 170 and abs(self.at[2] - q[2]) < p[2] + 170 and q[1] - p[1] - 100 < self.at[1] < q[1] + 100 and (self.area, k) not in self.p.shut:
                self.p.shut.add((self.area, k)); self.p.say(f'  door {k} in {self.area:02x} stays shut'); return True

    def switches(self):
        return [(k, r) for k, r in enumerate(self.records()) if r[0] in (2, *self.BREAKS) and r[2] >= 0 and not self.used(r) and (r[0] == 2 or self.breaks(r))]

    def breaks(self, r):
        """Whether he has what breaks this wall or box: with 1 in word 4 it is only the Magic Punch, which a new game hands out after
        Specter's Land has opened (docs/re/level-format.md §7.0)."""
        return r[4] != 1 or bool(self.e.r32(play_game.GADGETS) & 1 << PUNCH)

    BREAKS = (9, 17)        # walls, and metal boxes with a monkey in them: the Magic Punch smashes both

    def strike(self, at, near=230):
        """One blow at something solid: with the Magic Punch if he has it, else with the club."""
        fist = bool(self.e.r32(play_game.GADGETS) & 1 << PUNCH); self.take(PUNCH if fist else CLUB)
        self.tick((at[0], at[2]) if math.hypot(at[0] - self.at[0], at[2] - self.at[2]) > near else None, at, n=10 if fist else 6); self.rest(16 if fist else 20); self.at = G.player_pos(self.e)

    def cased(self, q, sealed=False):
        """The box around a place, if it is still whole and he can break it (sealed: and he cannot)."""
        for r in self.records():
            if r[0] in self.BREAKS and r[2] >= 0 and not self.used(r) and self.breaks(r) != sealed:
                v = self.volumes[r[2]]; (x, y, z), (a, h, b) = v['pos'], v['p']
                if abs(q[0] - x) < a + 40 and abs(q[2] - z) < b + 40 and y - h - 60 < q[1] < y + 60:
                    return v

    def used(self, r):
        return r[1] or r[0] == 2 and r[4] in self.WHEELS and r[11] >= r[3] - 90

    def lifts(self):
        """Platforms that wait until somebody stands on them."""
        n = self.e.r16(VOLUME_COUNT); raw = self.e.read_mem(self.e.r32(VOLUMES), 56 * n); out = []
        for i in range(n):
            r = raw[56 * i:56 * i + 56]; q = struct.unpack_from('<6h', r, 0)
            if r[0x12] == 2 and struct.unpack_from('<H', r, 0x18)[0] & 0x800F == 1 and min(q[3], q[5]) >= 160:
                out.append((i, (q[0], q[1] - q[4], q[2])))
        return out

    def vault(self, to, height, edge=None):
        """As high as the Sky Flyer lifts him, 1,061: a late second jump, then turning. He is over 1,024 after about 1,100 units; whoever
        meets the wall before that loses his speed. to() gives the place, which may move. edge: true where he has to take off."""
        self.hold(FLYER); self.rest(4); flat = 0; was = None; beat, self.beat = self.beat, 4
        if edge:
            for _ in range(60):
                self.tick(to())
                if edge():
                    break
            self.tick(to(), None, R1, 8)
        else:
            self.tick(to(), None, R1, 8); self.tick(to(), n=14); self.tick(to(), None, R1, 8)
        for k in range(150):
            q = to(); d = math.hypot(q[0] - self.at[0], q[1] - self.at[2]); self.tick(q if d > 60 else None, None if d < 200 and -self.at[1] > height + 40 else 'spin')
            flat = flat + 1 if self.at[1] == was and k > 12 else 0; was = self.at[1]
            if flat > 2 or not self.here():
                break
        self.beat = beat; self.rest(4); self.at = G.player_pos(self.e); return abs(-self.at[1] - height) < 100

    def columns(self, goal, going):
        """The end of the second race: from the ground onto one of the two columns that go round the middle one, onto that, and over to the finish."""
        x, z = 6656, 7680; west = (3010, 7680); near = lambda: min((self.piece(k) for k in (19, 20)), key=lambda q: math.hypot(q.pos[0] - self.at[0], q.pos[2] - self.at[2]))
        while going() and self.here():
            self.at = G.player_pos(self.e); up = -self.at[1]
            if up > 5500:
                return self.travel(lambda: goal if going() else None, 60, 60, 700, 700) is not False
            if up > 4500:
                self.walk((x, z), near=60, jump=False, seconds=5); ok = self.vault(lambda: (9300, z), 5632, lambda: self.at[0] > x + 690)
            elif up > 3400:                              # to its outer side first: that is the run-up
                for _ in range(60):
                    q = near(); a = math.atan2(q.pos[0] - x, q.pos[2] - z); spot = q.pos[0] + 390 * math.sin(a), q.pos[2] + 390 * math.cos(a)
                    if math.hypot(spot[0] - self.at[0], spot[1] - self.at[2]) < 70:
                        break
                    self.tick(spot, mag=.6)
                ok = self.vault(lambda: (x, z), 4608)
            else:
                if math.hypot(west[0] - self.at[0], west[1] - self.at[2]) > 120:
                    if self.travel(lambda: (west[0], -2560, west[1]) if going() else None, 30, 100) is None:
                        break
                    continue
                q = next((q for q in (self.piece(19), self.piece(20)) if math.hypot(q.later(70)[0] - 5056, q.later(70)[2] - z) < 120), None)
                if q is None:                            # they come round by themselves
                    self.rest(1); self.at = G.player_pos(self.e); continue
                k = q.i; there = self.e.r32(emu.LOOPS) + 70; to = lambda: self.piece(k).later(max(0, there - self.e.r32(emu.LOOPS))); ok = self.vault(lambda: (to()[0], to()[2]), 3584)
            self.p.say(f'   on the columns: {"up" if ok else "missed"}, {self.at}')
        return True

    def into_wagon(self, record):
        """Into a waiting wagon (a mechanism of type 37), wherever it stands: to the nearest ground beside it, and in with a jump. True: he sits."""
        e = self.e; k = self.records()[record][2]; at = lambda: struct.unpack('<3h', e.read_mem(e.r32(VOLUMES) + 56 * k, 6)); sits = lambda: not self.here() or e.r16(0x800F44A0) == 2
        for n in range(6):
            q = at(); near = self.ground(q, 200, 900, 500); found = self.way(*near, reach=120, high=200) if near else []; order = sorted((w['cost'] + 2 * math.hypot(t[0] - q[0], t[2] - q[2]), m) for m, (t, w) in enumerate(zip(near, found)) if w['way'])
            if not order:
                self.p.say(f'  no way to the wagon at {q}: {len(near)} places beside it'); return False
            t = near[order[min(n, len(order) - 1)][1]]
            if self.travel(lambda: t, 60, near=50) is None:
                return sits()
            self.rest(6); q = at(); self.at = G.player_pos(e); self.tick((q[0], q[2]), n=2); self.tick((q[0], q[2]), None, R1, 6)
            for m in range(34):
                q = at(); self.at = G.player_pos(e); d = math.hypot(q[0] - self.at[0], q[2] - self.at[2]); self.tick((q[0], q[2]) if d > 60 else None, None, R1 if 12 < m < 18 and d > 200 else 0)
                if sits():
                    break
            self.rest(20); self.at = G.player_pos(e)
            if sits():
                self.p.say(f'  in the wagon, from {t}'); return True
        self.p.say(f'  not in the wagon at {at()}: {self.at}'); return False

    def lift(self):
        """Stands on a waiting platform and goes where it takes him. False: none left to try."""
        tries = self.p.tries
        for i, top in sorted(self.lifts(), key=lambda q: math.dist(q[1], self.at)):
            if tries.get((self.area, 'lift', i), 0) > 1:
                continue
            tries[self.area, 'lift', i] = tries.get((self.area, 'lift', i), 0) + 1
            if self.travel(lambda: top, 60, near=60, reach=200, high=200) is not True:
                if self.p.area != self.area:
                    return True
                continue
            still = 0; was = self.at; moved = False
            for _ in range(500):
                self.rest(3); self.at = G.player_pos(self.e)
                if not self.here() or self.p.mode not in play_game.PLAYING:
                    return True
                if math.dist(was, self.at) > 4:
                    moved = True; still = 0
                else:
                    still += 1
                was = self.at
                if still > (12 if moved else 60):
                    break
            self.p.say(f'  lift {i} in {self.area:02x} {"took him to " + str([round(c) for c in self.at]) if moved else "stays where it is"}')
            if moved:
                return True
        return False

    def puzzle(self):
        """There is no way on: a switch or a lift that was not used yet. True: something changed; False: nothing left to try."""
        return self.switch() or self.p.area == self.area and (self.pair() or self.p.area == self.area and self.lift())

    def pair(self):
        """A gate that wants two floor plates at the same time (a mechanism of type 12: word 6 the gate, 8 and 9 the plates): the RC car
        stands on one, Spike on the other."""
        e = self.e; tries = self.p.tries
        for k, r in enumerate(self.records()):
            if r[0] != 12 or r[1] or r[8] <= 0 or r[9] <= 0 or not e.r32(play_game.GADGETS) & 128 or tries.get((self.area, 'pair', k), 0) > 2:
                continue
            tries[self.area, 'pair', k] = tries.get((self.area, 'pair', k), 0) + 1; rs = self.records(); a, b = [self.volumes[rs[r[n]][2]] for n in (8, 9)]
            top = lambda v: (v['pos'][0], v['pos'][1] - v['p'][1], v['pos'][2]); gate = lambda: self.records()[r[6]][1] == 5 or self.records()[k][1]
            if self.travel(lambda: top(a), 60, near=60, reach=200, high=300) is not True:
                return self.p.area != self.area
            self.take(CAR); self.rest(10); self.call_car(); self.rest(20)
            x, z = a['pos'][0], a['pos'][2]; on = lambda: max(abs(self.car[0] - x) - a['p'][0], abs(self.car[2] - z) - a['p'][2]) < -20
            for n in range(6):                              # the plate sticks out a little: with a run-up, each time from another side
                try:
                    if n:
                        self.drive((x + 420 * math.sin(n * 2.4), z + 420 * math.cos(n * 2.4)), near=120, seconds=5)
                    self.drive((x, z), near=60, seconds=6)
                except train.Lost as w:
                    self.p.say(f'  the car: {w}'); self.walk((x + 300 * math.sin(n * 2.4), z + 300 * math.cos(n * 2.4)), near=80, seconds=4); self.call_car(); self.rest(20)
                self.rest(6)
                if on():
                    break
            self.rest(6)
            for _ in range(80):                              # straight to the other one, with the car left alone
                q = top(b); self.at = G.player_pos(e)
                if math.hypot(q[0] - self.at[0], q[2] - self.at[2]) < 40 or not self.here():
                    break
                self.tick((q[0], q[2]), mag=.9)
            for _ in range(40):
                self.rest(3)
                if gate():
                    break
            self.rest(40); self.here(); self.at = G.player_pos(e); self.p.say(f'  two plates at once in {self.area:02x}: {"the gate is open" if gate() else "nothing happened"} (car at {self.car}, Spike {self.at})'); self.p.pic('two plates')
            # It stays open for as long as both are pressed down, and falls shut as soon as he steps off: through it at once, with the Super Hoop.
            v = self.volumes[self.records()[r[6]][2]]; (x, y, z), (a, h, b) = v['pos'], v['p']; spin = 'spin' if e.r32(play_game.GADGETS) & 1 << HOOP else None
            if gate():
                end = (self.at[0], z + math.copysign(b + 420, z - self.at[2])) if a > b else (x + math.copysign(a + 420, x - self.at[0]), self.at[2])
                if spin:
                    self.take(HOOP); self.tick(right='spin', n=45)
                for _ in range(120):
                    if math.hypot(end[0] - self.at[0], end[1] - self.at[2]) < 90 or not self.here():
                        break
                    self.tick(end, spin)
                    self.at = G.player_pos(e)
                self.p.say(f'  and {"through it" if (self.at[2] - z) * (end[1] - z) > 0 and a > b or (self.at[0] - x) * (end[0] - x) > 0 and a <= b else "too late"}: {self.at}'); self.rest(10)
            return True
        return False

    def switch(self):
        """There is no way on: uses a switch that was not used yet. True: something changed; False: nothing left to try."""
        tries = self.p.tries; todo = [(k, r) for k, r in self.switches() if tries.get((self.area, k), 0) < 2]
        if not todo:
            return False
        spots = {}; goals = []
        for k, r in todo:                                    # in front of it: on both sides if it stands free
            v = self.volumes[r[2]]; (x, y, z), (a, h, b) = v['pos'], v['p']; thin = r[0] == 2 and r[4] not in self.PLATES
            if r[0] in self.BREAKS:
                for q in [(x + i * (a + 170), y, z + j * (b + 170)) for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1))]:
                    spots[len(goals)] = (k, r, q); goals.append(q)
                continue
            at = [(x, y - h, z)] if not thin else [(x + s * (a + 150), y, z) for s in (1, -1)] if a < b else [(x, y, z + s * (b + 150)) for s in (1, -1)]
            for q in at:
                spots[len(goals)] = (k, r, q); goals.append(q)
        found = self.way(*goals, reach=200, high=900); order = sorted((w['cost'] + 400 * tries.get((self.area, spots[n][0]), 0), n) for n, w in enumerate(found) if w['way'])
        far = [] if order or not self.e.r32(play_game.GADGETS) & 8 else [(n, w) for n in range(len(found)) if spots[n][1][0] == 2 and spots[n][1][4] in self.TARGETS for v in [self.volumes[spots[n][1][2]]]
                                                                         for w in self.sights((v['pos'][0], v['pos'][1] - v['p'][1] / 2, v['pos'][2]), None if v['p'][0] == v['p'][2] else 'x' if v['p'][0] < v['p'][2] else 'z')[:1]]
        far = far or [(n, w['near']) for n, w in enumerate(found) if not order and not w['way'] and spots[n][1][0] == 2 and spots[n][1][4] in self.TARGETS and w.get('near') and self.e.r32(play_game.GADGETS) & 8]
        if not order and not far:
            return False
        k, r, q = spots[order[0][1] if order else min(far, key=lambda f: (tries.get((self.area, spots[f[0]][0]), 0), math.dist(f[1], self.at)))[0]]; tries[self.area, k] = tries.get((self.area, k), 0) + 1; v = self.volumes[r[2]]; middle = (v['pos'][0], v['pos'][1] - v['p'][1] / 2, v['pos'][2])
        before = self.loose(); done = lambda: self.p.area != self.area or self.used(self.records()[k])
        if order:
            if not self.travel(lambda: q, 60, near=60, reach=200, high=900):
                return self.p.area != self.area
            if r[0] == 2 and r[4] in self.PLATES:
                for _ in range(30):
                    self.tick((q[0], q[2]), mag=.9) if math.hypot(q[0] - self.at[0], q[2] - self.at[2]) > 30 else self.rest(2)
                    self.at = G.player_pos(self.e)
                    if done():
                        break
            elif r[0] in self.BREAKS:
                for _ in range(5):
                    if done():
                        break
                    self.strike((middle[0], middle[1], q[2]) if abs(q[0] - middle[0]) > abs(q[2] - middle[2]) else (q[0], middle[1], middle[2]), 420)
            else:
                self.take(CLUB); high = self.at[1] - middle[1] > 330
                wheel = r[0] == 2 and r[4] in self.WHEELS; high = high and not wheel
                for n in range(30 if wheel else 6):
                    if done():
                        break
                    if high:
                        self.tick(None, None, R1, 5); self.rest(3); self.tick(None, None, R1, 5)
                    self.tick((middle[0], middle[2]) if math.hypot(middle[0] - self.at[0], middle[2] - self.at[2]) > 230 else None, middle, n=6); self.rest(8 if wheel else 20); self.at = G.player_pos(self.e)
        else:
            face = None if v['p'][0] == v['p'][2] else 'x' if v['p'][0] < v['p'][2] else 'z'; places = self.sights(middle, face); near = places[min(len(places) - 1, tries[self.area, k] - 1)] if places else min(far, key=lambda f: math.dist(f[1], self.at))[1]
            self.travel(lambda: near, 60, near=60)
            if self.p.area != self.area:
                return True
            self.take(3); self.at = G.player_pos(self.e); self.snipe_at(middle, done)
        for _ in range(10):                                  # the gate needs its time
            self.rest(6); self.here()
        self.at = G.player_pos(self.e); ok = bool(done()); self.p.shut = {q for q in self.p.shut if q[0] != self.area}; changed = self.p.area == self.area and self.loose() != before
        self.p.say(f'  switch {k} (look {r[4]}) in {self.area:02x} {"used" if order else "shot at"}: {"on" if ok else "changed something" if changed else "nothing happened"}'); return True

    def view(self, on):
        """The target view on or off (L2 changes it; a camera scene closes it by itself)."""
        inside = lambda: math.dist(struct.unpack('<3h', self.e.read_mem(G.CAMERA_POS, 6)), G.player_pos(self.e)) < 420
        for _ in range(4):
            if self.p.area != self.area or inside() == on:
                return
            self.e.press('L2', 4, 2)
            for _ in range(30):                              # the camera needs its time
                if inside() == on:
                    break
                self.rest(1)
            self.rest(4 if on else 0)

    SHOT = 205              # how far a shot of the slingback gets in a pass: dead straight from the eye (0x800BF30C)

    @staticmethod
    def ahead(track, n):
        """Where something on the move will be in 0 … n passes, from where it was in the last ones: it may go round in a circle."""
        x, y, z = track[-1]; m = (len(track) - 1) // 2
        if m < 1:
            return [(x, y, z)] * (n + 1)
        one, two = [[(b[k] - a[k]) / m for k in range(3)] for a, b in ((track[-1 - 2 * m], track[-1 - m]), (track[-1 - m], track[-1]))]
        turn = G._wrap(math.atan2(two[0], two[2]) - math.atan2(one[0], one[2])) / m if min(math.hypot(one[0], one[2]), math.hypot(two[0], two[2])) > 6 else 0
        way = math.atan2(two[0], two[2]) + turn * m / 2; speed = math.hypot(two[0], two[2]); out = [(x, y, z)]
        for k in range(n):
            way += turn; x += speed * math.sin(way); z += speed * math.cos(way); y += two[1] * .8 ** k; out.append((x, y, z))
        return out

    def snipe_at(self, q, done, seconds=20):
        """The target view: turns until the middle of the picture is on q, and lets go of the drawn sling. q: a place, or
        a function that gives the place of something on the move; then he shoots when shot and target will meet."""
        e = self.e; self.rest(4); self.view(True); drawn = 0; end = e.r32(emu.LOOPS) + seconds * 30; goal = q if callable(q) else None; track = []
        ang = lambda a, b: (math.atan2(b[0] - a[0], b[2] - a[2]), math.atan2(a[1] - b[1], math.hypot(b[0] - a[0], b[2] - a[2])))
        while not done() and e.r32(emu.LOOPS) < end:
            v = struct.unpack('<8h', e.read_mem(G.CAMERA_POS, 16)); eye, look = v[:3], v[4:7]; fire = False
            if goal:
                track = [*track[-8:], goal()]; path = self.ahead(track, 24); far = math.dist(eye, look) or 1; u = [(b - a) / far * self.SHOT for a, b in zip(eye, look)]
                fire = len(track) > 6 and min(math.dist([a + t * b for a, b in zip(eye, u)], path[t + 2]) for t in range(1, 22)) < 90
                q = path[min(24, round(math.dist(path[0], eye) / self.SHOT) + 6)]
            now, want = ang(eye, look), ang(eye, q); dx, dy = G._wrap(want[0] - now[0]), want[1] - now[1]; self.p.care()
            if drawn > 11 and (fire if goal else abs(dx) < 0.03 and abs(dy) < 0.03):
                for k in range(16):
                    self.rest(1)
                    if goal and k % 4 == 3 and done():
                        break
                drawn = 0; track = []; continue
            f = lambda d: 0 if abs(d) < 0.012 else max(-1, min(1, d / 0.05 + math.copysign(0.45, d)))
            G.set_sticks(e, train.byte(0x80 + 127 * f(dx) * train.SIDE), train.byte(0x80 + 127 * f(dy)), 0x80, 0xFF); e.set_buttons(0); e.ticks(1); drawn += 1
        self.rest(4); self.p.settle('the scene', lambda: self.p.area != self.area or self.p.mode in play_game.PLAYING, 20); self.view(False)

    # What some monkeys sit in, and what brings it down: Specter's big robot (20 hit points, a club takes 4; it jumps away after each
    # blow) and the haunted tree (three blows against the trunk).
    RIDES = {0x3F: 1300, 0x4E: 700}

    def ride(self, i):
        """What monkey i sits in, if it has to be beaten first: (type, position, hit points), or None."""
        q = G.monkeys(self.e)[i]['pos']; raw = self.e.read_mem(train.OBJECTS, train.OBJECT * train.SLOTS); best = None
        for k in range(0, len(raw), train.OBJECT):
            b = raw[k:k + train.OBJECT]
            if b[0x7E] in self.RIDES and b[0x18:0x1C] != bytes(4) and b[0x7C] == 255:
                o = struct.unpack_from('<3i', b, 0x24); far = math.hypot(o[0] - q[0], o[2] - q[2])
                if far < 500 and 300 < o[1] - q[1] < self.RIDES[b[0x7E]] and (best is None or far < best[0]):
                    best = far, b[0x7E], o, b[0x81]
        return best and best[1:]

    def topple(self, i, seconds=60):
        """The club against what monkey i sits in, until the monkey is on its feet. True: it is."""
        e = self.e; r = self.ride(i)
        if not r or self.p.tries.get((self.area, 'ride', i), 0) > 4:
            return False
        end = e.r32(emu.LOOPS) + seconds * 30; blows = 0; kind = r[0]; vain = 0; side = None; left = r[2]
        while e.r32(emu.LOOPS) < end and self.here() and self.p.mode in play_game.PLAYING:
            r = self.ride(i)
            if not r:
                self.rest(20); r = self.ride(i)          # in the middle of a jump
                if not r:
                    break
            o = r[1]; d = math.hypot(o[0] - self.at[0], o[2] - self.at[2]); vain = 0 if r[2] < left else vain; left = min(left, r[2])
            if d > 900 or abs(o[1] - self.at[1]) > 400 or vain > 4:
                spots = self.ground(o, 300, 1000, 500)
                if vain > 4:                             # nothing arrives from here: from another side
                    a = math.atan2(self.at[2] - o[2], self.at[0] - o[0]) + 2.4; vain = 0
                    spots = sorted(spots, key=lambda s: abs(math.hypot(s[0] - o[0], s[2] - o[2]) - 700) + 400 * abs(math.remainder(math.atan2(s[2] - o[2], s[0] - o[0]) - a, 2 * math.pi)))[:12]
                if not spots:
                    self.why = {'why': 'no ground beside what it sits in'}; break
                goal = min(spots, key=lambda s: math.dist(s, self.at)); r = self.travel(lambda: goal, 20, near=120); self.at = G.player_pos(e)
                if r is not True and (math.dist(self.at, o) > 1100 or not blows):
                    self.why = {'why': 'no way to what it sits in'}; break
                continue
            if not blows:                                    # only what he got to counts as a try
                self.p.tries[self.area, 'ride', i] = self.p.tries.get((self.area, 'ride', i), 0) + 1
            self.take(CLUB); self.tick((o[0], o[2]), n=5); self.tick((o[0], o[2]), (o[0], 0, o[2]), n=5); self.rest(6); self.at = G.player_pos(e); blows += 1; vain += 1
        down = not self.ride(i); self.take(NET); self.at = G.player_pos(e)
        if not blows and not down:
            return False
        self.p.say(f'  what monkey {i} in {self.area:02x} sat in ({kind:#x}): {"beaten" if down else "still there"} after {blows} blows'); return down

    # -- monkeys -----------------------------------------------------------------------------------------------------------
    def hunt(self, i, seconds=90):
        """After monkey i with the net. True: caught; None: the room or the level is over; False: got away, `why` says how."""
        e = self.e; end = e.r32(emu.LOOPS) + seconds * 30; c0 = self.p.caught; was = None; self.why = {'why': 'time'}; lost = 0; high_tries = 0; near = None; still = 0; boxed = 0; lured = 0; close = e.r32(emu.LOOPS); self.dash = False
        while e.r32(emu.LOOPS) < end:
            if self.p.caught > c0:
                return True
            if not self.here() or self.p.mode not in play_game.PLAYING:
                return True if self.p.caught > c0 else None
            m = G.monkeys(e)[i]
            if m['state'] in (2, 3):
                return True
            q = m['pos']; v = (q[0] - was[0], q[2] - was[2]) if was else (0, 0); v = v if math.hypot(*v) < 90 else (0, 0); was = q
            d = math.hypot(q[0] - self.at[0], q[2] - self.at[2]); dy = abs(q[1] - self.at[1])
            if self.e.r32(play_game.GADGETS) & 8 and self.saucer(i):
                if not self.shoot_down(i):
                    lost += 3
                    if lost > 8:
                        self.why = {'why': 'in a saucer'}; return False
                was = None; continue
            deep, his = self.depth(), self.depth(q)
            if his is not None and his > 150 and deep is not None and d < 1500:
                self.under(q, d); was = None; continue
            if d < 400:
                close = e.r32(emu.LOOPS); self.dash = False
            if d < 700 and dy < 260 and not boxed and self.cased(q):
                boxed = 1
                for g in range(8):
                    if not self.cased(q) or not self.here():
                        break
                    self.strike(q, 330 if g < 5 else 200)
                was = None; continue
            if lured < 4 and (self.act(i) == self.HIDES or still > 5):
                lured += 1; still = 0; self.lure(i); was = None; continue
            if d < 330 and dy < 260:
                still = still + 1 if near and math.dist(near, q) < 12 else 0; near = q
                if still > 2 and still % 3:                           # hides in something (the eggs in 03): the club first
                    self.take(CLUB)
                    if d > 150:
                        self.tick((q[0], q[2]), n=2)
                    self.tick(None, (q[0], 0, q[2]), n=6); self.rest(12); self.at = G.player_pos(e); was = None; continue
                self.take(NET); aim = (q[0] + 4 * v[0], q[2] + 4 * v[1]); self.p.swings += 1; was = None
                self.tick(aim if d > 120 else None, (aim[0], 0, aim[1]), n=3)
                for _ in range(9):
                    if self.p.caught > c0 or self.p.mode not in play_game.PLAYING:
                        return True
                    self.rest(1)
                self.at = G.player_pos(e); continue
            if d < 260 and 260 <= self.at[1] - q[1] < 900:            # hangs or sits above him: a jump, the net at its top
                self.rest(3); q2 = G.monkeys(e)[i]['pos']; v = ((q2[0] - q[0]) / 3, (q2[2] - q[2]) / 3); v = v if 4 < math.hypot(*v) < 60 else (0, 0); q = q2; moves = v != (0, 0)
                if not moves and high_tries and high_tries % 3 == 0 and self.other_side(q, high_tries // 3):
                    high_tries += 1; was = None; continue
                if not moves and high_tries % 4 == 0:                 # up a tree: a blow against the trunk shakes it down (seen in 06)
                    if d < 120:
                        self.tick((2 * self.at[0] - q[0], 2 * self.at[2] - q[2]) if d > 5 else (q[0] + 200, q[2]), n=4)
                    self.take(CLUB); self.tick(None, (q[0], 0, q[2]), n=8); high_tries += 1
                    for _ in range(20):
                        if math.dist(G.monkeys(e)[i]['pos'], q) > 60:
                            high_tries = -1; self.take(NET); break
                        self.rest(1)
                    self.at = G.player_pos(e); was = None; continue
                if high_tries % 2 == 0 and not moves:                 # what he sits in or on may want a blow first
                    self.take(CLUB); out = lambda: math.dist(G.monkeys(e)[i]['pos'], q) > 70
                    self.tick(None, None, R1, 5); self.tick((q[0], q[2]) if d > 90 else None, (q[0], 0, q[2]), n=6)
                    for _ in range(26):                               # out of it: after him at once
                        if out():
                            break
                        self.rest(1)
                    if out():
                        self.take(NET); high_tries = -1
                    self.at = G.player_pos(e); high_tries += 1; was = None; continue
                self.take(NET); self.p.swings += 1; was = None; high = self.at[1] - q[1] > 380; lead = 18 if high else 9; q = (q[0] + lead * v[0], q[1], q[2] + lead * v[1]); aim = (q[0], q[2]); d = math.hypot(q[0] - self.at[0], q[2] - self.at[2])
                self.tick(None, None, R1, 2); self.tick(aim if d > 60 else None, None, R1, 4); self.tick(aim if d > 60 else None, None, 0, 5 if high else 1)
                if high:
                    self.tick(aim if d > 60 else None, None, R1, 6)
                self.tick(aim if d > 60 else None, (q[0], 0, q[2]) if d > 40 else (0x80, 0), n=4); self.rest(24); self.at = G.player_pos(e); high_tries += 1
                if high_tries > (24 if moves else 9):
                    return False
                continue
            if d < 900 and dy < 90 and was:
                w = self.way(q, quick=True, hang=True)[0] if e.r32(emu.LOOPS) % 4 == 0 else {'way': [0, 0]}
                if w['way'] is not None and (len(w['way']) == 2):
                    self.tick((q[0] + 6 * v[0], q[2] + 6 * v[1]), n=1); continue
            else:
                k = min(25, d / 30) if math.hypot(*v) > 8 else 0      # where he will be
                ways = self.way(q, *([(q[0] + k * v[0], q[1], q[2] + k * v[1])] if k else []), quick=dy < 200, hang=True); w = ways[-1] if ways[-1]['way'] else ways[0]
            if w['way'] is None:
                self.why = w; lost += 1
                if lost > 8:
                    return False
                if w.get('why') == 'no ground here':          # in the air, or fallen: the game puts him back
                    here = self.at; self.rest(10); self.at = G.player_pos(e)
                    if math.dist(here, self.at) > 40:
                        lost -= .8; was = None; continue
                    self.shake(lost)
                self.rest(12); self.at = G.player_pos(e); was = None; continue
            if not self.dash and d > 600 and e.r32(emu.LOOPS) - close > 150 and e.r32(play_game.GADGETS) & 1 << HOOP:
                self.take(HOOP); self.dash = True                     # as fast as he is, and off again: with the Super Hoop
            r = self.follow(w['way'], most=30 if d < 2500 else 90); was = None
        return False


    HIDES = 66              # what a monkey does in its hiding place (nav node flags 0x8010): nothing touches it there

    def act(self, i):
        return self.e.read_mem(0x800E5500 + 0x250 * i + 0x78, 1)[0]

    def lure(self, i, helped=False):
        """It hides, and comes out once Spike is some 2,400 away (seen in room 33, on the original as well): off he goes, and waits."""
        q = G.monkeys(self.e)[i]['pos']; far = self.ground(q, 2350, 3300, 2200); far = far[::max(1, len(far) // 12)]; out = lambda: self.act(i) != self.HIDES and math.dist(G.monkeys(self.e)[i]['pos'], q) > 40
        if not far:
            return False
        if helped:
            t = far[0]; G.teleport(self.e, t[0], t[1] - 40, t[2]); self.rest(8); self.at = G.player_pos(self.e)
        else:
            w = self.way(*far, quick=True); near = sorted((x['cost'], k) for k, x in enumerate(w) if x['way'])
            if not near:
                return False
            t = far[near[0][1]]
            if self.travel(lambda: None if out() and math.dist(q, self.at) > 900 else t, 40) is None and not self.here():
                return None
        for _ in range(40):
            if out() or not self.here():
                break
            self.rest(5)
        self.p.say(f'  monkey {i} hid in {self.area:02x} at {list(q)}: {"it is out again" if out() else "it stays there"}, Spike {round(math.dist(q, self.at))} away'); return out()

    def unseat(self, i, blows=24):
        """Monkey i drives or rides something: blows at what is around it, until it sits there no more. Works on the cannon of 17 (its
        driver has to be hit), not on every mount."""
        e = self.e; sits = lambda: self.act(i) in (self.p.SEATED, 55); near = []
        for k in range(train.SLOTS):
            b = e.read_mem(train.OBJECTS + k * train.OBJECT, train.OBJECT); q = struct.unpack_from('<3i', b, 0x24); d = math.dist(q, G.monkeys(e)[i]['pos'])
            if b[0x18:0x1C] != bytes(4) and d < 900:
                near.append((d, k))
        for k in [k for _, k in sorted(near)[:3]] * 2:
            place = lambda: struct.unpack('<3i', e.read_mem(train.OBJECTS + k * train.OBJECT + 0x24, 12))
            for n in range(blows):
                if not sits() or not self.here():
                    return not sits()
                if self.p.mode not in play_game.PLAYING:         # knocked over himself
                    self.p.settle('the blow', lambda: self.p.mode in play_game.PLAYING, 20); self.p.exact(True)
                self.p.care(); e.write_mem(G.LIVES, struct.pack('<H', 9)); self.take(5 if n % 8 > 3 and e.r32(play_game.GADGETS) & 32 else CLUB); a = n * math.pi / 2; far = (180, 320)[n // 12 % 2]
                for m in range(11):
                    q = place(); G.teleport(e, round(q[0] + far * math.sin(a)), q[1] + (-40, 250, 500)[n // 4 % 3], round(q[2] + far * math.cos(a))); self.tick(None, (q[0], 0, q[2]) if m < 4 else None)
        return not sits()

    def saucer(self, i):
        """Whether monkey i flies in a saucer. They start from the red pads (objects of type 0x19), circle some 250 to 850 above
        the ground, and never keep their height; somebody on his feet does."""
        pads = [o[1] for o in self.obj(0x19)]
        if not pads or G.monkeys(self.e)[i]['pos'][1] > max(c[1] for c in pads) + 440:
            return False
        ys = []
        for _ in range(5):
            ys.append(G.monkeys(self.e)[i]['pos'][1]); self.rest(1)
        return len(set(ys)) > 3 and not self.ground(G.monkeys(self.e)[i]['pos'], 0, 160, 30)

    def launch(self, i):
        """A saucer that waits under its pad starts when Spike comes near. True: it is in the air now."""
        q = G.monkeys(self.e)[i]['pos']; pads = [o[1] for o in self.obj(0x19) if math.hypot(o[1][0] - q[0], o[1][2] - q[2]) < 700 and q[1] - o[1][1] > 1500]
        if not pads or self.p.tries.get((self.area, 'pad', i), 0) > 1:
            return False
        self.p.tries[self.area, 'pad', i] = self.p.tries.get((self.area, 'pad', i), 0) + 1; pad = pads[0]; spots = self.ground(pad, 2000, 2600, 900) or self.ground(pad, 700, 2600, 900)
        if not spots or self.travel(lambda: min(spots, key=lambda s: math.dist(s, self.at)), 90, near=120) is not True:
            return self.p.area != self.area
        for _ in range(60):
            self.rest(10); self.here()
            if G.monkeys(self.e)[i]['pos'][1] < pad[1] + 300:
                self.at = G.player_pos(self.e); self.p.say(f'  the saucer with monkey {i} in {self.area:02x} is in the air'); return True
        self.at = G.player_pos(self.e); return False

    def shoot_down(self, i):
        """Three hits with the slingback, and the monkey sits on the ground."""
        e = self.e; q = G.monkeys(e)[i]['pos']; pad = min((o[1] for o in self.obj(0x19)), key=lambda c: math.hypot(c[0] - q[0], c[2] - q[2])); d = math.hypot(pad[0] - self.at[0], pad[2] - self.at[2])
        if not 1800 < d < 2900:                              # it comes up to 1,300 towards him: from here it falls far from its pad, and near to him
            spots = self.ground(pad, 2000, 2600, 900) or self.ground(pad, 1200, 2600, 900)
            if spots:
                near = min(spots, key=lambda s: math.dist(s, self.at)); self.travel(lambda: near, 60, near=80)
            if self.p.area != self.area:
                return True
            if math.hypot(q[0] - self.at[0], q[2] - self.at[2]) > 3000:
                self.rest(30); return False
        self.take(3); self.at = G.player_pos(e); ys = []
        def done():
            m = G.monkeys(e)[i]; ys.append(m['pos'][1]); return m['state'] in (2, 3) or len(ys) > 3 and len(set(ys[-4:])) == 1
        self.snipe_at(lambda: G.monkeys(e)[i]["pos"], done, 90); self.take(NET); self.at = G.player_pos(e); r = done(); self.p.say(f'  saucer with monkey {i} in {self.area:02x}: {"shot down" if r else "still flying"}'); return r

    def other_side(self, q, n):
        """Something may stand between them: goes to another place beside what hangs above him."""
        a = math.atan2(self.at[0] - q[0], self.at[2] - q[2]) + n * 2 * math.pi / 3; spots = [g for g in self.ground(q, 60, 210, 900) if g[1] > q[1]]
        if not spots:
            return False
        g = min(spots, key=lambda g: math.hypot(g[0] - q[0] - 140 * math.sin(a), g[2] - q[2] - 140 * math.cos(a))); w = self.way(g)[0]
        return bool(w['way']) and self.follow(w['way'], most=150, near=45) == 'there'

    def under(self, q, d):
        """After a monkey in the water: dives with L3, the net of the Water Net with R3."""
        L3, R3 = train.L3, train.R3; above = self.at[1] - q[1]      # negative: he is above it
        if d < 420 and abs(above) < 200:
            self.p.swings += 1; self.tick((q[0], q[2]), None, R3, 3); self.rest(20)
        else:
            self.tick((q[0], q[2]) if d > 330 or self.e.r32(emu.LOOPS) % 6 == 0 else None, None, L3 if above < -60 else 0)
        self.at = G.player_pos(self.e)


    def here(self):
        r = super().here()
        if not r:                                            # through the door: not straight back again
            G.set_sticks(self.e); self.e.set_buttons(0)
        return r


class Room:
    def __init__(self, d):
        self.__dict__.update(d)


if 'LOADED' in globals():        # loaded again while a game is being played: the parts below it too
    importlib.reload(play_game); importlib.reload(specter)
LOADED = os.path.getmtime(__file__)


class Mixed(play_game.Player):
    """Somebody at the pad who plays a mixed game."""

    def __init__(self, cue, rooms, out, limit):
        super().__init__(cue, {}, out, limit); self.rooms = {int(a): Room(d) for a, d in rooms.items()}
        self.span = limit * 30; self.since = None; self.end = time.time() + 6 * limit; self.ways = Ways(cue.replace('.cue', '.bin')); self.helps = []; self.visit = None; self.tries = {}; self.last = None; self.failed = {}; self.idle = {}; self.mercies = {}; self.shut = set()

    @property
    def need(self):
        """Enough monkeys; on a second visit all of them (docs/re/story-events.md, When a level is over)."""
        again, all_of, enough = (self.e.r16(x) for x in (0x800F447E, play_game.ALL_AT, 0x800F44D8)); room = self.rooms.get(self.area)
        if again in (1, 2):
            return max(enough, all_of)
        return min(enough, self.FIRST.get(room.stage, 99) if room and not self.e.r32(play_game.GADGETS) & 1 << PUNCH else 99)

    # Two levels ask for all monkeys, but have one and two in metal boxes that only the Magic Punch opens, and that comes much later. On
    # the original their boss ends them, with however many monkeys (tried with 5 of 20 and 4 of 12). So on the first visit he goes to the
    # boss with this many, and comes back for the rest. The gate to the boss of the second one opens at 6.
    FIRST = {0x11: 15, 0x16: 6}

    def renew(self):
        """With PLAY_RELOAD a better player may take over between two levels, in the running game. True: it did."""
        files = [os.path.join(os.path.dirname(os.path.abspath(__file__)), f) for f in ('mix_player.py', 'specter.py', 'play_game.py')]; now = max(os.path.getmtime(f) for f in files)
        if not os.environ.get('PLAY_RELOAD') or now <= self.__dict__.setdefault('loaded', LOADED):
            return False
        self.loaded = now
        try:
            self.__class__ = importlib.reload(sys.modules[__name__]).Mixed; self.visit = None; self.say('   (a newer version of the player goes on)'); return True
        except Exception as x:
            self.say('   the newer version does not work:', repr(x)[:120]); return False

    def level(self, stage):
        """True as well when he was thrown out of it for having no lives left: the game then offers it once more."""
        if self.renew():
            return self.level(stage)
        self.leftover = {}; need, n = self.need, self.netted; before = self.caught; r = super().level(stage)
        if os.environ.get('PLAY_STATES'):                # the pictures so far, not only when all is over
            try:
                self.sheet('so-far')
            except Exception as x:
                self.say('   no sheet:', repr(x)[:100])
        if r and before + self.netted - n < need - 2:
            self.say(f'   NOT DONE: he was thrown out of the level with {before + self.netted - n} of {need}'); self.got.pop(stage, None)
        return r

    def again(self):
        """A level that is stuck: from the start of all tries once more. Helps go on counting."""
        if self.mode not in play_game.PLAYING or self.area not in self.rooms:
            return False
        self.tries.clear(); self.mercies.clear(); self.failed.clear(); self.idle.clear(); self.shut.clear(); self.say('   once more, with all tries'); return True

    def race(self, area):
        """Runs Jake's race over the original track, past the places Jake himself passes: whoever falls off the second track has lost it and
        is back in the Time Station. Whoever is second has to get to the finish, too. True: he got there."""
        if not self.settle('the race', lambda: self.mode in play_game.PLAYING and self.area == area, 90):
            return False
        e = self.e; self.exact(True); v = self.room(); q = next(r for r in v.records() if r[0] == 0 and r[2] == -1)[4:7]; was = e.r16(emu.ENTRANCE); t0 = e.r32(emu.LOOPS)
        going = lambda: self.area == area and e.r16(emu.ENTRANCE) == was and self.mode in play_game.PLAYING; finish = lambda: math.hypot(v.at[0] - q[0], v.at[2] - q[2]) < 1600 and abs(v.at[1] - q[1]) < 900
        self.say(f'== race in {area:02x} to {q}'); self.pic('race'); r = True; last = 48 if area == 0x24 else 0
        P = (getattr(self, 'courses', None) or {}).get(str(area), [])[:last]
        for n, a in enumerate(P):
            if not going() or not 0 < n < 40 and n < 47 or n in (3, 6, 9, 13, 16, 33) and area == 0x24:      # there he is in the air
                continue
            if area == 0x24 and n in (4, 7, 10, 14, 17, 34):                 # up a step of 1,024
                for k in range(6):
                    if v.vault(lambda: (a[0], a[2]), -a[1]) or not going() or v.travel(lambda: P[n - 2][:3], 20, 110, 300, 300) is not True:
                        break
                    self.say(f'   step {n} missed, {v.at}')
            r = v.travel(lambda: a[:3] if going() else None, 60, 160, 300, 300)
            if not going():
                break
            if not r:
                self.say(f'   no way to point {n} of the track at {a[:3]}: {v.why}, from {v.at}')
        if going():
            r = v.columns(q, going) if area == 0x24 else v.travel(lambda: q if going() else None, 400, 60, 700, 700)
        won = e.r16(emu.ENTRANCE) == 2 and self.area == area; there = won or finish()
        self.say(f'   the race is over after {(e.r32(emu.LOOPS) - t0) / 30:.0f} s of play: {"Spike won" if won else "not first" if there else "off the track" if self.area != area or self.mode not in play_game.PLAYING else "gave up"}, at {v.at}'); self.pic('race over'); return there

    def care(self):
        """The limit counts passes of the game: how busy the computer is makes no difference."""
        super().care(); now = self.e.r32(emu.LOOPS); self.since = now if self.since is None else self.since
        if now - self.since > self.span:
            raise play_game.Stop('time is up')

    def room(self):
        """The visit he is on; a new one after every door."""
        if self.visit is None or self.visit.area != self.area:
            self.visit = OldRoom(self)
        self.visit.at = G.player_pos(self.e); return self.visit

    def helped_by(self, what, why):
        self.helped += 1; self.helps.append((f'{self.area:02x}', what, why)); self.say(f'  HELPED in {self.area:02x}: {what} ({why})')

    def go(self, goal, where, seconds, near=100):
        self.exact(True); v = self.room()
        while True:
            r = v.travel(goal, seconds, max(near, 60), 260, 700)
            for high in (700, 1060):                 # the middle of a door may be as far above its floor as the door is high
                if r is False and self.area == where and (v.why or {}).get('why') == 'no ground there':
                    r = v.travel(goal, seconds, max(near, 60), 700, high)
            if r is not False or self.area != where:
                return r
            if not v.puzzle():
                break
            self.exact(True)
        q = goal(); key = where, tuple(q); self.failed[key] = self.failed.get(key, 0) + 1
        if self.failed[key] < 2 or not self.kind:
            return False
        self.exact(True); v = self.room(); places = v.ground(q, 0, 700, 900); to = min(places, key=lambda g: math.dist(g, q)) if places else q
        self.helped_by(f'to the way out at {[round(c) for c in q]}', v.why); G.teleport(self.e, to[0], to[1] - 40, to[2]); v.rest(10)
        v = self.room()
        for _ in range(60):
            if not v.here() or self.area != where:
                return None
            v.tick((q[0], q[2]) if math.hypot(q[0] - v.at[0], q[2] - v.at[2]) > 40 else None)
        return True

    def errand(self, to):
        """What the last level wants before a door lets him through: the switch in the tower, and the wagon to the haunted house."""
        if self.area == 0x55 and self.e.read_mem(specter.EVENTS + 13, 1)[0] != 5:
            self.exact(True); v = self.room(); pulled = lambda: self.e.read_mem(specter.EVENTS + 13, 1)[0] == 5
            while self.area == 0x55 and not pulled() and v.puzzle():
                self.exact(True); v = self.room()
            if self.area == 0x55 and not pulled():
                self.helped_by('to the switch in the tower', v.why); self.e.write_mem(specter.EVENTS + 13, b'\5')
            self.pic('the switch'); self.exact(False)
        # A display with little monkeys beside a gate (a mechanism of type 28): it opens when so many of the room are caught.
        if self.area in self.rooms and any(r[0] == 28 and r[4] > 0 for r in self.room().records()) and (self.area, to) == (0x4F, 0x50):
            specter.catch(self)
        if self.area == 0x48 and to == 0x49:
            self.exact(True); v = self.room()
            v.into_wagon(0)
            self.exact(False)

    scripted = (0x45, 0x46, 0x47, 0x4B, 0x4C, 0x53, 0x56, 0x57)      # rooms of the last level that specter.py plays
    SEATED = 41             # what a monkey does in the seat of a cannon or a tank
    # A mistake of the original game (docs/re/story-events.md): whoever catches the level's fifth monkey in this room cannot move any
    # more. The watcher at 0x80142740 opens the two gates and locks Spike until the end of a camera scene, but names no scene.
    TRAP = 0x2E, 5
    kind = True             # helps him over what he cannot do; each time is counted

    def mercy(self, here, left):
        """Nobody he can reach by himself, again and again: next to a monkey, which he has to catch himself."""
        rooms = [a for a, r in self.rooms.items() if r.stage == self.rooms[here].stage]; self.idle[here] = self.idle.get(here, 0) + 1
        if not self.kind or not left or self.caught >= self.need or self.idle[here] < (1 if len(rooms) == 1 else 2):
            return False
        # A gate that opens after a catch may have its own scene a moment later.
        self.room().rest(60); self.settle('the scene', lambda: self.mode in play_game.PLAYING and not G.dialog_open(self.e) or self.area != here, 25)
        if self.area != here:
            return True
        self.exact(True)
        v = self.room(); most = 12 if len(rooms) == 1 else 3
        for m in sorted(left, key=lambda m: self.mercies.get((here, m['index']), 0) >= 3):       # those that sit where nobody can stand: last
            i = m['index']; n = self.mercies.get((here, i), 0); q = G.monkeys(self.e)[i]['pos']; places = v.ground(q, 100, 420, 330) or v.ground(q, 0, 800, 900); c0 = self.caught
            # Three helps for one monkey, then on to the others: most levels do not need all of them, least of all those in a seat of a cannon or tank.
            now = v.__dict__.setdefault('mercy', {}); now[i] = now.get(i, 0) + 1
            if n > 8 or now[i] > most or v.act(i) == self.SEATED and self.idle[here] < 6 and self.need < sum(self.rooms[a].monkeys for a in rooms):
                continue
            if n < 3 and not places:
                self.mercies[here, i] = 3
            n = self.mercies[here, i] = self.mercies.get((here, i), 0) + 1; self.helped_by(f'{"to" if n < 4 else "onto"} monkey {i} at {list(q)}', self.blocked.get((here, f'm{i}')) or v.why)
            if n < 4:                                        # next to it, where a way leads to it
                g = next((g for g in places[:8] if v.way(q, start=g, quick=True, hang=True)[0]['way']), places[0]); G.teleport(self.e, g[0], g[1] - 40, g[2]); v.rest(8); r = v.hunt(i, 40)
            else:                                            # it hangs or sits where nobody can stand: right to it, and the net
                r = False; pos = lambda: G.monkeys(self.e)[i]['pos']
                if v.act(i) == v.HIDES:
                    v.lure(i, True)
                back = v.at
                if v.act(i) in (self.SEATED, 55):
                    v.unseat(i)
                for k in range(16):                                              # held beside it for one swing of the net, a third of a second
                    if self.caught > c0 or not v.here() or self.mode not in play_game.PLAYING:
                        break
                    self.e.write_mem(G.LIVES, struct.pack('<H', 9)); v.take(NET); self.swings += 1; a = k * math.pi / 2; low = (0, 150, 300, -150)[k // 4]; far = 100 if k % 8 < 4 else 180
                    for n in range(11):
                        q = pos(); G.teleport(self.e, round(q[0] + far * math.sin(a)), q[1] + low, round(q[2] + far * math.cos(a))); v.tick(None, (q[0], 0, q[2]) if n < 4 else None)
                        if self.caught > c0:
                            break
                if self.area == here and self.caught == c0:
                    G.teleport(self.e, back[0], back[1] - 40, back[2]); v.rest(6)
                self.settle('the catch', lambda: self.mode in play_game.PLAYING, 12); v.at = G.player_pos(self.e)
            self.pic(f'helped to {i}')
            if self.caught > c0:
                self.netted += 1; self.say(f'  caught {self.caught} of {self.need}: monkey {i} in {here:02x} (helped)'); return True
            if r is None or self.area != here:
                return True
            self.say(f'  not even so: Spike {v.at}, monkey {G.monkeys(self.e)[i]["pos"]}, {v.why}')
        return any(self.mercies.get((here, m['index']), 0) <= 8 and v.__dict__.get('mercy', {}).get(m['index'], 0) < most for m in left)

    BELL = 0x31, 0, 0x800AFA20      # the red target that opens the tower of Crumbling Castle: room, record, and the word it sets

    def errand_before(self, boss, here):
        """The tower in 2D stays shut until the target in 31 was hit, on the original as well (docs/re/story-events.md)."""
        room, k, word = self.BELL
        if boss != 0x30 or self.e.r16(word):
            return None
        if here != room:
            return room
        r = lambda: struct.unpack('<12h', self.e.read_mem(self.e.r32(0x800F4570) + 24 * k, 24)); v = self.room()
        for n in range(4):
            self.tries.pop((here, k), None)
            if r()[1] or self.area != here or not v.switch():
                break
        if self.area == here and not r()[1]:
            q = v.volumes[r()[2]]; (x, y, z), (a, h, b) = q['pos'], q['p']; self.helped_by(f'to the target that opens the tower at {[x, y, z]}', v.why)
            for n in range(12):
                g = n * math.pi / 2; self.e.write_mem(G.LIVES, struct.pack('<H', 9)); v.take(CLUB)
                for m in range(11):
                    G.teleport(self.e, round(x + (a + 150) * math.sin(g)), y - h // 2 + (0, 150, 300)[n // 4], round(z + (b + 150) * math.cos(g))); v.tick(None, (x, 0, z) if m < 4 else None)
                if r()[1]:
                    break
        v.rest(120); self.settle('the scene', lambda: self.mode in play_game.PLAYING and not G.dialog_open(self.e), 20); self.exact(True)
        self.say(f'  the target in {here:02x}: {"hit, the tower is open" if self.e.r16(word) else "not hit"} (record {r()[:6]})'); return None if self.e.r16(word) else 0x32

    def trapped(self):
        """Whether the original's fatal catch is still on this disc: record 10 of 2E is a watcher then (docs/re/story-events.md)."""
        return struct.unpack('<12h', self.e.read_mem(self.e.r32(0x800F4570) + 24 * 10, 24))[4] == 9

    def steps(self, here, x):
        w = self.room().way(x['pos'], reach=700, high=700)[0]; return len(w['way']) if w['way'] else 999

    # Whom the script did not catch on the untouched original either (docs/proofs/mixed-game.md).
    HARD = {(0x05, 0), (0x0E, 1), (0x1B, 0), (0x3D, 0), (0x3E, 0)}

    def aim(self, here, rooms, visits):
        """A room where somebody is left whom he can catch, the one visited least."""
        some = [a for a in rooms if a != here and (a not in visits and self.rooms[a].monkeys or self.__dict__.setdefault('leftover', {}).get(a))]
        return min(some, key=lambda a: (visits.get(a, 0), self.rooms_to(here, a)), default=None)

    def hopeless(self, rooms, visits):
        """On a second visit he leaves once every room was seen and only those are left whom he does not catch."""
        left = self.__dict__.get('leftover', {})
        return self.e.r16(0x800F447E) in (1, 2) and all(visits.get(a) for a in rooms if self.rooms[a].monkeys) and (not any(left.get(a) for a in rooms) or min(visits.get(a, 0) for a in rooms if left.get(a)) > 3)

    def stay(self, here, tired):
        """Catches what is in the room. None: the room or the level is over; else nobody is left who can be reached."""
        room = self.rooms[here]
        while True:
            if self.area != here:
                return None
            if self.mode not in play_game.PLAYING or G.dialog_open(self.e):
                self.settle('the catch', lambda: self.mode in play_game.PLAYING and not G.dialog_open(self.e) or self.area != here)
                if self.area != here:
                    return None
                if self.e.r16(G.DIALOG_A) == 7 and self.mode in play_game.PLAYING:      # still locked, and no scene that would end it
                    self.helped_by('out of a lock that the game itself never opens', {'caught': self.caught}); self.e.w32(G.DIALOG_A, 0)
            if here == self.TRAP[0] and self.caught == self.TRAP[1] - 1 and self.trapped():
                self.say(f'  leaves {here:02x} alone for now: catch number {self.TRAP[1]} here would lock the game'); return True
            self.exact(True); v = self.room(); boss = play_game.BOSSES.get(room.stage)
            if boss and boss[0] not in self.bosses and self.caught >= self.need:
                return True
            self.pic(f'{here:02x}: {self.caught} caught') if self.last != (here, self.caught) else None; self.last = here, self.caught
            left = [m for m in G.monkeys(self.e) if m['state'] not in (2, 3) and tired.get((here, m['index']), 0) < self.patience and not v.cased(m['pos'], True)]
            if not left:
                if self.mercy(here, [m for m in G.monkeys(self.e) if m['state'] not in (2, 3) and not v.cased(m['pos'], True)]):
                    continue
                self.__dict__.setdefault('leftover', {})[here] = [m['index'] for m in G.monkeys(self.e) if m['state'] not in (2, 3) and (here, m['index']) not in self.HARD and not v.cased(m['pos'], True)]
                return True
            v.at = G.player_pos(self.e); beside = [m['index'] for m in left for r in [v.ride(m['index'])] if r and math.hypot(r[1][0] - v.at[0], r[1][2] - v.at[2]) < 1000 and abs(r[1][1] - v.at[1]) < 700]
            if any(v.topple(i) for i in beside):             # he stands right next to what one of them sits in
                continue
            found = v.way(*[m['pos'] for m in left], hang=True); order = sorted(range(len(left)), key=lambda k: (tired.get((here, left[k]['index']), 0), found[k].get('cost', 1e6) if found[k]['way'] else 1e6))
            i = left[order[0]]['index']; c0 = self.caught
            if not found[order[0]]['way'] and (any(v.launch(m['index']) for m in left) or self.need > c0 and v.puzzle()):
                continue
            if any(v.topple(m['index']) for m in left):
                continue
            up = [m['index'] for m in left if self.e.r32(play_game.GADGETS) & 8 and v.saucer(m['index'])] if not found[order[0]]['way'] else []
            if up:                                           # no way to it, but a clear view
                r = v.hunt(up[0]); tired[here, up[0]] = tired.get((here, up[0]), 0) + 1
                if self.caught > c0:
                    self.netted += 1; self.say(f'  caught {self.caught} of {self.need}: monkey {up[0]} in {here:02x}, out of a saucer')
                continue
            if not found[order[0]]['way']:
                tired[here, i] = 99; self.say(f'  no way to monkey {i} in {here:02x} at {left[order[0]]["pos"]} from {v.at}: {found[order[0]]}'); self.blocked[here, f'm{i}'] = found[order[0]]; continue
            r = v.hunt(i)
            if self.caught > c0:
                self.netted += 1; self.say(f'  caught {self.caught} of {self.need}: monkey {i} in {here:02x}')
            elif r is False:                                 # hanging on a pole, out of everybody's reach: once is enough
                tired[here, i] = 99 if 'no ground' in str(v.why) else tired.get((here, i), 0) + 1
                self.say(f'  monkey {i} in {here:02x} got away (Spike {v.at}, monkey {G.monkeys(self.e)[i]["pos"]}, {v.why})')

    blocked = {}
