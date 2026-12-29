"""Plays random levels like somebody at the pad: walks, jumps, runs after monkeys and swings the net at them.

play_game.py <cue> <map.json> <out dir> [--from STAGE] [--to STAGE] [--only 3,1b] [--minutes N for each level]
play_game.py <cue> <map.json> <out dir> --chain [--quick] [--all] [--courses courses.json] [--minutes N]
                          one level after another, through the Time Station, trainings, races and bosses included, to the
                          credits. --quick: one monkey is enough; --all: afterwards back for all others, and the last fight

map.json (one entry per room with new land): where one can stand and go, ways out, monkeys.
Spike is never put anywhere: he goes by stick and buttons only. What is helped with: health and lives are
filled up, and if a monkey gets away for too long he is put next to it (counted as "helped" in the report).
"""
import sys, json, time, math, struct, os, heapq
import emu, gameplay as G, aelib, train
from PIL import Image

DIRS = [(0, 1), (-1, 0), (0, -1), (1, 0)]
HEALTH = 0x800EC2C8
RUN = int(os.environ.get('PLAY_RUN', '1'))
NEAR = int(os.environ.get('PLAY_NEAR', '210'))
MODE = 0x800F447C
HUB = 0x58
# The program for choosing a level (docs/re/level-titles.md) and where it is loaded.
ALL_AT = 0x800F44D6                  # s16, all monkeys of the level by the game's table
WORLD = 0x80139BC4                   # choice of a level: the world, and 8 bytes on the level in it
WORLDS = (3, 3, 1, 3, 3, 1, 3, 3, 1)  # levels in each: the ones with a single level are the races and Specter's Land
CHOICE, CHOICE_AT = bytes(aelib.member(0x189)[:48]), 0x80136000
PROGRAMS = {bytes(aelib.member(m)[:48]): m for m in range(0x180, 0x1B1) if aelib.hed()[m]} if os.environ.get('PLAY_TALK') else {}
TRAINING = range(0x5C, 0x63)
# Trainings finished (a bit each), which bit belongs to which training room, and the gadgets owned.
TRAINED, TRAINED_BIT, GADGETS = 0x800DFDCC, 0x800B38C0, 0x800F51C4
GADGET_OF = (4, 8, 0x10, 0x20, 0x40, 0x80, 1)
# 3 = playing; 4 and 5 = playing, while the room behind the next door is loaded already.
PLAYING = (3, 4, 5)
# Levels that are only over when a boss is beaten too: stage -> its room, and the story event it leaves behind.
BOSSES = {0x11: (0x30, 1), 0x16: (0x44, 0)}; EVENTS = 0x800DFDD8
RACES = (0x13, 0x24)   # they are run by another script
GATE = 0x45                      # the gate room of Specter's Land


class Room:
    def __init__(self, d):
        self.__dict__.update(d)

    def cell(self, p):
        return int((p[0] + self.w * 256) // 512), int((p[2] + self.h * 256) // 512)

    def id(self, c):
        return c[1] * self.w + c[0]

    def ok(self, c):
        return 0 <= c[0] < self.w and 0 <= c[1] < self.h and self.y[self.id(c)] is not None

    # A cell may be a third number longer: (x, z, 1) is what is low in it, the water or the ground below a bridge.
    def deep(self, c):
        return 0 <= c[0] < self.w and 0 <= c[1] < self.h and self.low[self.id(c)] is not None

    def swims(self, c):
        return len(c) > 2 and self.wet and self.low[self.id(c)] == -self.wet

    def height(self, c):
        return self.low[self.id(c)] if len(c) > 2 else self.y[self.id(c)]

    def mid(self, c):
        return [c[0] * 512 + 256 - self.w * 256, self.height(c), c[1] * 512 + 256 - self.h * 256]

    def nearest(self, p):
        """The place somebody is at, or the next one one can stand or swim at."""
        c = self.cell(p)
        if self.deep(c) and (not self.ok(c) or p[1] > self.y[self.id(c)] + 250):
            return (*c, 1)
        if self.ok(c) and self.go[self.id(c)] and p[1] < self.y[self.id(c)] + 250:
            return c
        best = None
        for z in range(max(0, c[1] - 3), min(self.h, c[1] + 4)):
            for x in range(max(0, c[0] - 3), min(self.w, c[0] + 4)):
                for n in ((x, z), (x, z, 1)):
                    if self.deep(n) if len(n) > 2 else self.ok(n) and self.go[self.id(n)]:
                        m = self.mid(n); d = math.hypot(m[0] - p[0], m[2] - p[2]) + abs(m[1] - p[1])
                        if best is None or d < best[0]:
                            best = (d, n)
        return best and best[1]

    def nexts(self, c):
        """Places next to one, and how much one would rather not go there."""
        y = self.height(c)
        for k, (dx, dz) in enumerate(DIRS):
            n = (c[0] + dx, c[1] + dz); low = (*n, 1)
            if self.deep(n) and (self.swims(low) or y - self.height(low) < 264) and (not self.ok(n) or y > self.y[self.id(n)] + 250):
                yield low, 4 if self.swims(c) else 12 if self.swims(low) else 3
            if not self.ok(n):
                continue
            up = y - self.y[self.id(n)]
            if len(c) > 2:
                if up < (320 if self.swims(c) else 264):
                    yield n, 6
            elif self.go[self.id(c)] >> k & 1:
                yield n, 1 + self.bad[self.id(n)] + (2 if abs(up) > 60 else 0)
            elif up < -264 and self.go[self.id(n)]:
                yield n, 5      # a drop

    def way(self, a, b):
        """Places from a to b, round what stands in the way; None if there is no way."""
        cost = {a: 0}; back = {a: None}; q = [(0, a)]
        while q:
            d, c = heapq.heappop(q)
            if c == b:
                break
            if d > cost[c]:
                continue
            for n, e in self.nexts(c):
                if d + e < cost.get(n, 1e9):
                    cost[n] = d + e; back[n] = c; heapq.heappush(q, (d + e, n))
        if b not in back:
            return None
        o = [b]
        while back[o[-1]] is not None:
            o.append(back[o[-1]])
        return o[::-1]

    def clear(self, p, q):
        """Nothing but level ground on the straight line, with some room to both sides."""
        far = math.hypot(q[0] - p[0], q[2] - p[2])
        if far < 1:
            return True
        ux, uz = (q[0] - p[0]) / far, (q[2] - p[2]) / far
        for s in (-120, 120):
            last = None
            for k in range(int(far // 60) + 2):
                t = min(far, k * 60); c = self.cell((p[0] + ux * t - uz * s, 0, p[2] + uz * t + ux * s))
                if c == last:
                    continue
                if not self.ok(c) or self.bad[self.id(c)] > 3:
                    return False
                if last and abs(self.y[self.id(c)] - self.y[self.id(last)]) > 60:
                    return False
                if last and abs(c[0] - last[0]) + abs(c[1] - last[1]) == 1 and not self.go[self.id(last)] >> DIRS.index((c[0] - last[0], c[1] - last[1])) & 1:
                    return False
                last = c
        return True


class Stop(Exception):
    pass


class Player:
    def __init__(self, cue, rooms, out, limit):
        self.e = emu.launch(cue); self.rooms = {int(a): Room(d) for a, d in rooms.items()}; self.out = out
        self.end = time.time() + limit; self.still = None; self.pics = []; self.log = []; self.helped = 0; self.netted = 0; self.swings = 0; self.deaths = 0; self.patience = 2
        self.steer = G.Steer(self.e); self.n = 0

    # -- the emulator --------------------------------------------------------------------------------------
    def exact(self, on):
        if on and not self.still:
            self.still = self.e.frozen(); self.still.__enter__()
        if not on and self.still:
            self.still.__exit__(None, None, None); self.still = None
        self.e.exact = on

    def say(self, *a):
        t = ' '.join(str(x) for x in a); self.log.append(t); print(t, flush=True)

    def pic(self, name):
        f = f'{self.out}/tmp.png'
        try:
            was = self.still is not None
            if not was:
                with self.e.frozen():
                    self.e.screenshot(f)
            else:
                self.e.screenshot(f)
            self.pics.append((name, Image.open(f).convert('RGB').resize((400, 300))))
        except Exception as x:
            self.say('no picture:', repr(x)[:80])

    area = property(lambda s: s.e.r16(emu.AREA_ID))
    mode = property(lambda s: s.e.r16(MODE) & 0xFF)
    caught = property(lambda s: struct.unpack('<h', s.e.read_mem(0x800F44B6, 2))[0])
    need = property(lambda s: struct.unpack('<h', s.e.read_mem(0x800F44D8, 2))[0])

    def again(self):
        """Whether a level that is stuck deserves another go."""
        return False

    def settle(self, what, done, seconds=60):
        """Scenes, talks and loading: wait till they are over."""
        self.exact(False); end = time.time() + seconds; k = 0
        G.set_sticks(self.e); self.e.set_buttons(0)
        while time.time() < end:
            if done():
                return True
            try:
                self.e.wait_frames(10, stall=25)
                k += 1
                if G.dialog_open(self.e):
                    G.dismiss_dialogs(self.e)
                elif k % 6 == 5 and self.mode not in PLAYING:
                    self.e.press('CROSS', 3, 3)
            except TimeoutError:
                pass
        self.say('  waited too long for', what, 'area', hex(self.area), 'mode', hex(self.mode)); return False

    # -- one step --------------------------------------------------------------------------------------------
    def care(self):
        self.n += 1
        if self.n % 12 == 0:
            hp = struct.unpack('<h', self.e.read_mem(HEALTH, 2))[0]
            if hp <= 0:
                self.deaths += 1
            else:
                self.e.write_mem(HEALTH, struct.pack('<h', 5)); self.e.write_mem(G.LIVES, struct.pack('<H', 9))
            if G.dialog_open(self.e):
                G.dismiss_dialogs(self.e)
            if time.time() > self.end:
                raise Stop('time is up')

    def go(self, goal, where, seconds, near=100):
        """Walks to a point that may move. where() gives it, or None when it is over. Returns True when there."""
        room = self.rooms[where]; way = []; still = 0; end = self.e.r32(emu.LOOPS) + seconds * 30; jump = False; tick = 0; air = 0; free = 0
        while self.e.r32(emu.LOOPS) < end:
            self.care()
            if self.area != where or self.mode not in PLAYING:
                return None
            q = goal()
            if q is None:
                return False
            at = G.player_pos(self.e); far = math.hypot(q[0] - at[0], q[2] - at[2])
            if far < near and abs(q[1] - at[1]) < 260:
                return True
            a, b = room.nearest(at), room.nearest(q)
            if a is None and air < 40:      # in the middle of a jump: no way can be planned before he lands
                air += 1; self.e.ticks(3); continue
            if a is None or b is None:
                return False
            air = 0
            if a == b or (len(a) == 2 and abs(q[1] - at[1]) < 90 and room.clear(at, q)):
                to = q; step = False
            else:
                if tick % 6 == 0 or not way or a not in way or way[-1] != b:
                    way = room.way(a, b)
                    if way is None:
                        # Hanging on an edge, or in a corner the map takes for closed.
                        if free == 16:
                            return False
                        self.about(free); free += 1; way = []; continue
                k = way.index(a) if a in way else 0
                to = room.mid(way[min(k + 1, len(way) - 1)]); step = abs(to[1] - room.mid(a)[1]) > 60
                if not step and len(a) == 2:
                    for c in way[k + 2:k + 9]:
                        m = room.mid(c)
                        if len(c) > 2 or not room.clear(at, m):
                            break
                        to = m
                elif math.hypot(at[0] - room.mid(a)[0], at[2] - room.mid(a)[2]) > 330:
                    to = room.mid(a)
            tick += 1
            if os.environ.get('PLAY_TALK') and tick % 15 == 0:
                print('     ', tick, 'Spike', [round(v) for v in at], 'goal', [round(v) for v in q], round(far), flush=True)
            d = math.hypot(to[0] - at[0], to[2] - at[2])
            wet = room.wet and -at[1] < room.wet - 40
            # Between two jumps the button has to be let go, or the game sees only one.
            jump = not jump and (still > 2 or (wet and tick % 8 == 0))
            if jump:
                self.e.set_buttons(emu.BUTTONS['R1'])
            now, _ = self.steer.step(to[0] - at[0], to[2] - at[2], frames=24 if jump and not wet else (16 if d > 1100 else 8 if d > 500 else 4) if far > 700 and not room.pit else 6 if d > 500 else 4, mag=1.0 if d > 300 or far > 500 and not step else 0.85)
            self.e.set_buttons(0)
            gain = d - math.hypot(to[0] - now[0], to[2] - now[2])
            still = still + 1 if gain < 8 else 0
            if still > 8:
                self.steer.off *= 0.5
            if still > 40:
                if free >= 16:
                    return False
                self.about(free); free += 4; still = 0; way = []
        return False

    def about(self, k):
        """Jumps about, as anybody would who does not get on: each time another way."""
        w = k * 3 * math.pi / 4; dx, dz = 600 * math.sin(w), 600 * math.cos(w)
        for button, n in ((0, 4), (emu.BUTTONS['R1'], 6), (0, 6), (emu.BUTTONS['R1'], 6), (0, 16)):
            self.e.set_buttons(button); self.steer.step(dx, dz, frames=n)
        G.set_sticks(self.e); self.e.wait_frames(20)

    # -- monkeys --------------------------------------------------------------------------------------------
    def swing(self, i):
        """Turns to the monkey and swings the net at where it is about to be."""
        a = G.monkeys(self.e)[i]['pos']; self.e.wait_frames(2); b = G.monkeys(self.e)[i]['pos']; at = G.player_pos(self.e)
        x, z = b[0] + (b[0] - a[0]) * 4 - at[0], b[2] + (b[2] - a[2]) * 4 - at[2]
        w = G._wrap(math.atan2(x, z) - G.view_yaw(self.e)); self.swings += 1; c0 = self.caught
        lx, ly = 0x80, 0x80
        if RUN:   # keeps running while he swings
            l = G._wrap(w + self.steer.off); lx, ly = max(0, min(255, int(0x80 + 140 * math.sin(l)))), max(0, min(255, int(0x7F - 140 * math.cos(l))))
        G.set_sticks(self.e, lx, ly, *G.to_the_rim(w))
        if os.environ.get('PLAY_TALK'):
            self.say('   swing at', [round(v) for v in b], 'from', [round(v) for v in at], 'far', round(math.hypot(b[0] - at[0], b[2] - at[2])), 'its speed', round(math.hypot(b[0] - a[0], b[2] - a[2])), 'gadget', self.e.read_mem(G.GADGET, 1)[0])
        for k in range(14):
            self.e.wait_frames(4)
            if k == 2:
                G.set_sticks(self.e)
            if self.mode not in PLAYING or self.caught > c0 or G.monkeys(self.e)[i]['state'] == 3:
                G.set_sticks(self.e); return True
        G.set_sticks(self.e)
        if os.environ.get('PLAY_TALK'):
            m = G.monkeys(self.e)[i]['pos']; p = G.player_pos(self.e); self.say('     missed: now', round(math.hypot(m[0] - p[0], m[2] - p[2])), 'apart, Spike moved', round(math.hypot(p[0] - at[0], p[2] - at[2])), 'monkey', round(math.hypot(m[0] - b[0], m[2] - b[2])), 'gadget', self.e.read_mem(G.GADGET, 1)[0])
        return False

    def hunt(self, i, where, seconds=75):
        end = self.e.r32(emu.LOOPS) + seconds * 30
        where_is = lambda: (lambda m: None if m['state'] in (2, 3) else m['pos'])(G.monkeys(self.e)[i])
        while self.e.r32(emu.LOOPS) < end:
            r = self.go(where_is, where, max(1, (end - self.e.r32(emu.LOOPS)) // 30), near=NEAR)
            if r is None:
                return None
            if not r:
                return False
            if self.swing(i):
                return True
        return False

    def ready(self):
        """Net in hand."""
        for _ in range(8):
            if self.e.read_mem(G.GADGET, 1)[0] == 1:
                return
            self.e.press('CROSS', 4, 8)

    # -- a level --------------------------------------------------------------------------------------------
    def level(self, stage):
        rooms = {a for a, r in self.rooms.items() if r.stage == stage}; name = self.rooms[min(rooms)].name
        self.say(f'== {name} (stage {stage:#x}): {self.need} monkeys needed'); t0 = time.time(); need = self.need; h0, s0 = self.helped, self.swings; tired = {}; visits = {}; dry = 0; before = None
        self.pic(name)
        while True:
            if not self.settle('the room', lambda: self.mode in PLAYING and self.area in rooms or self.area == HUB or self.area in RACES):
                return False
            if self.area == HUB or self.area in RACES:   # Jake waits right behind the last monkey
                break
            here = self.area; visits[here] = visits.get(here, 0) + 1
            for k in [k for k in tired if k[0] == here]:      # whoever got away is hunted anew
                del tired[k]
            self.e.wait_frames(30, stall=20); self.exact(True); self.steer = G.Steer(self.e); self.e.press('CROSS', 4, 8)
            # Enough monkeys, but the level is not over before its boss is beaten: to the boss's door.
            boss = BOSSES[stage][0] if stage in BOSSES and BOSSES[stage][0] not in self.bosses and self.caught >= self.need else None
            if boss is not None and self.errand_before(boss, here):
                boss = self.errand_before(boss, here)            # something in another room has to be done first
                door = None
            else:
                door = boss is not None and next((x for x in self.rooms[here].exits if x['to'] == boss), None)
            if self.area != here:
                continue
            if door:
                if not self.boss(here, door, BOSSES[stage][1]):
                    return False
                continue
            left = self.stay(here, tired) if boss is None else True
            if left is None or boss is None and stage in BOSSES and BOSSES[stage][0] not in self.bosses and self.caught >= self.need:
                continue
            # Nothing more to do here: on to the room visited least.
            have = self.caught, len(self.bosses)
            dry = dry + 1 if have == before else 0; before = have
            if dry > 6 * len(rooms) + 6 or dry > 1 and self.hopeless(rooms, visits):
                all_of = struct.unpack('<h', self.e.read_mem(ALL_AT, 2))[0]
                self.say(f'   THE LEVEL DOES NOT END: {self.caught} caught, {self.need} needed, {all_of} in all'); self.pic('no end'); return False
            outs = [x for x in self.rooms[here].exits if x['to'] in rooms]
            aim = boss if boss is not None else self.aim(here, rooms, visits) if dry > 1 else None
            outs.sort(key=lambda x: (x['to'] == here, self.rooms_to(x['to'], aim) if aim is not None else visits.get(x['to'], 0), self.steps(here, x)))    # doors back into the same room: last
            for x in outs * 4:
                self.settle('the talk', lambda: self.mode in PLAYING and not G.dialog_open(self.e), 10); self.exact(True); self.steer = G.Steer(self.e)
                if self.area != here:
                    break
                self.say(f'  from {here:02x} to {x["to"]:02x}')
                r = self.go(lambda: x['pos'], here, 90, near=20)
                if r is None or self.area != here:
                    break
                if r and self.settle('the door', lambda: self.area != here, 6):
                    break
                self.say(f'   did not get there ({r}), now at {[round(v) for v in G.player_pos(self.e)]}'); self.pic('stuck')
            else:
                self.say('  no way on from', hex(here), 'at', [round(v) for v in G.player_pos(self.e)]); self.pic('lost'); return False
        self.got[stage] = max(self.got.get(stage, 0), self.caught, need); t = time.time() - t0
        self.say(f'   done after {t:.0f} s, {self.swings - s0} swings, helped {self.helped - h0} times'); return True

    def rest(self, order):
        """After the credits: into every level that still has monkeys, in the order in which the game offered them; the way
        into the first one leads through the last training. With all monkeys caught, the last place opens."""
        import specter
        self.behind = {}; last = len(order) + 1; total = lambda s: sum(r.monkeys for r in self.rooms.values() if r.stage == s)
        for k, first in enumerate(order):
            stage = None if first in RACES else self.rooms[first].stage
            if stage is None or self.got.get(stage, 0) >= total(stage):
                continue
            self.say(f'== back to level {k + 1} for {total(stage) - self.got.get(stage, 0)} more'); self.done = k; here = self.choose() if self.choosing() else self.next_level()
            if here not in self.rooms or self.rooms[here].stage != stage:
                self.say('   that led to', here and hex(here)); self.pic('elsewhere'); return False
            if not self.level(stage):                # not all of them: out by the menu, and on to the next level
                self.behind[stage] = total(stage) - self.caught; self.got[stage] = self.caught; self.say(f'   {self.behind[stage]} stay behind in {self.rooms[first].name}')
                if not self.leave():
                    self.say('   he cannot leave the level'); return False
        for _ in range(3):                       # Specter's Land: only the rooms where somebody was missed
            if not self.missed:
                break
            self.say('== back to Specter\'s Land, into', [f'{a:02x}' for a in sorted(self.missed)]); self.done = len(order); here = self.choose() if self.choosing() else self.next_level()
            if here != GATE:
                self.say('   that led to', here and hex(here)); self.pic('elsewhere'); return False
            specter.again(self)
        if self.behind or self.missed:           # the last place opens only for all monkeys
            self.say(f'== {sum(self.behind.values())} monkeys stay behind in {len(self.behind)} levels {({hex(s): n for s, n in self.behind.items()})}, and in Specter\'s Land in', [f'{a:02x}' for a in sorted(self.missed)]); return False
        self.say('== all monkeys of all levels'); self.done = last; here = self.next_level()
        if here != 0x57:
            self.say('   the last place did not open, but', here and hex(here)); self.pic('not open'); return False
        end = specter.End(self); end.goal = None; end.play(500)
        self.say('   THE VERY LAST FIGHT:', 'won, the ending seen' if getattr(end, 'ended', False) else 'not won'); return getattr(end, 'ended', False)

    def leave(self):
        """Out of a level by the pause screen: Exit, Yes. The game goes to the choice of a level."""
        e = self.e
        for _ in range(4):
            self.settle('the room', lambda: self.mode in PLAYING and not G.dialog_open(e), 30); self.exact(False); G.set_sticks(e); e.set_buttons(0); e.wait_frames(30)
            for key in ('START', 'SQUARE', 'UP', 'CROSS'):
                e.press(key, 5, 60)                      # counted in frames: UP held for longer jumps back and forth
            if self.wait_choice(15):
                return True
        return False

    def hopeless(self, rooms, visits):
        """Whether nobody is left in a level whom he could catch."""
        return False

    def errand_before(self, boss, here):
        """The room he has to see to before the boss's door opens, or None (docs/re/story-events.md; random land has a plain door)."""
        return None

    def aim(self, here, rooms, visits):
        """Where to go when the last rooms brought nobody. None: wherever he was least."""
        return None

    def rooms_to(self, here, goal):
        """How many doors away a room is."""
        if here == goal:
            return -1
        seen, edge, n = {here}, [here], 0
        while edge:
            if any(x['to'] == goal for a in edge if a in self.rooms for x in self.rooms[a].exits):
                return n
            edge = [x['to'] for a in edge if a in self.rooms for x in self.rooms[a].exits if x['to'] not in seen and x['to'] in self.rooms and self.rooms[x['to']].stage == self.rooms[here].stage]
            seen |= set(edge); n += 1
        return 99

    def boss(self, here, door, event):
        """Through the boss's door, and beats him (bosses.py)."""
        import bosses
        room = door['to']; self.say(f'  from {here:02x} to the boss in {room:02x}')
        for _ in range(4):
            r = self.go(lambda: door['pos'], here, 90, near=20)
            if self.area != here or (r and self.settle('the door', lambda: self.area != here, 6)):
                break
        if not self.settle('the boss', lambda: self.area == room and self.mode in PLAYING, 40):
            self.pic('no boss'); return False
        for n in range(3):
            if bosses.Fight(self).play(event):
                break
            if n == 2 or self.area != room:
                return False
            self.say('   once more against the boss')
        self.bosses.append(room); return True

    def race(self, area):
        """Runs Jake's race: along the course, with the Super Hoop if the game has given it to him by now."""
        if not self.settle('the race', lambda: self.mode in PLAYING and self.area == area, 90):
            return False
        e = self.e; P = self.courses[str(area)]; hoop = bool(e.r32(GADGETS) & 0x10); wrap = G._wrap
        self.say(f'== race in {area:02x}, {"with the hoop" if hoop else "on foot"}'); self.exact(True); self.pic('race')
        far = [0]
        for a, b in zip(P, P[1:]):
            far.append(far[-1] + math.hypot(b[0] - a[0], b[2] - a[2]))
        def line(s):
            for i in range(len(P) - 1):
                if far[i + 1] >= s:
                    t = (s - far[i]) / ((far[i + 1] - far[i]) or 1); return [P[i][k] + t * (P[i + 1][k] - P[i][k]) for k in (0, 2)]
            return [P[-1][0], P[-1][2]]
        def onto(at, s0):
            best = (1e9, s0)
            for i in range(len(P) - 1):
                if far[i + 1] < s0 - 400 or far[i] > s0 + 1500:
                    continue
                a, b = P[i], P[i + 1]; L = far[i + 1] - far[i] or 1
                t = max(0, min(1, ((at[0] - a[0]) * (b[0] - a[0]) + (at[2] - a[2]) * (b[2] - a[2])) / L / L))
                best = min(best, (math.hypot(a[0] + t * (b[0] - a[0]) - at[0], a[2] + t * (b[2] - a[2]) - at[2]), far[i] + t * L))
            return best
        if hoop:
            e.write_mem(0x800F51A8, bytes([4])); e.ticks(3); e.press('TRIANGLE', 3, 3)
        t0 = e.r32(emu.LOOPS); was = e.r16(emu.ENTRANCE); s = 0; n = 0; stuck = 0; last = G.player_pos(e); byte = lambda v: max(0, min(255, round(v))); told = 0
        while self.area == area and self.mode in PLAYING and e.r16(emu.ENTRANCE) == was and e.r32(emu.LOOPS) - t0 < 4500 and time.time() < self.end:
            at = G.player_pos(e); off, s = onto(at, s); stuck = stuck + 1 if math.hypot(at[0] - last[0], at[2] - last[2]) < 4 else 0; last = at; wet = -at[1] < 800
            h = lambda u, v: math.atan2(line(v)[0] - line(u)[0], line(v)[1] - line(u)[1])
            sharp = max(abs(wrap(h(s + k, s + k + 250) - h(s, s + 250))) for k in (300, 550, 800)) > 0.9 or off > 260
            q = line(s + (300 if off > 400 or not hoop else 380 if sharp or off >= 200 else 560)); a = wrap(math.atan2(q[0] - at[0], q[1] - at[2]) - G.view_yaw(e))
            for _ in range(2):
                r = 2 * math.pi * n / 6; n += 1
                e.set_buttons(emu.BUTTONS['R1'] if (stuck > 5 or wet) and n % 16 < 4 else 0)
                G.set_sticks(e, byte(128 + 140 * math.sin(a)), byte(127 - 140 * math.cos(a)), *((byte(128 + 127 * math.cos(r)), byte(128 + 127 * math.sin(r))) if hoop and not wet else (128, 128)))
                try:
                    e.ticks(1)
                except TimeoutError:
                    break
            if s > told + 12000:
                told = s; m = G.monkeys(e); self.say(f'   {round(s)} of {round(far[-1])}, tick {e.r32(emu.LOOPS) - t0}, {round(off)} off the line, Jake at {m and m[0]["pos"]}')
        G.set_sticks(e); e.set_buttons(0); won = self.area == area and e.r16(emu.ENTRANCE) == 2
        self.say(f'   the race is over after {(e.r32(emu.LOOPS) - t0) / 30:.0f} s of play: {"Spike won" if won else "Jake was first" if s > far[-1] - 1500 else "gave up"} ({round(s)} of {round(far[-1])})'); self.pic('race over')
        return s > far[-1] - 1500 or won

    def steps(self, here, x):
        r = self.rooms[here]; w = r.way(r.nearest(G.player_pos(self.e)), r.nearest(x['pos'])); return len(w) if w else 999

    def stay(self, here, tired):
        """Catches what is in the room. None: the room or the level is over; else nobody is left."""
        room = self.rooms[here]
        while True:
            if self.area != here:
                return None
            if self.mode not in PLAYING:
                self.settle('the catch', lambda: self.mode in PLAYING or self.area != here)
                if self.area != here:
                    return None
                self.exact(True); continue
            self.ready()
            at = room.nearest(G.player_pos(self.e)); best = None
            for m in G.monkeys(self.e):
                if m['state'] in (2, 3) or tired.get((here, m['index']), 0) >= self.patience:
                    continue
                c = room.nearest(m['pos']); w = c and room.way(at, c)
                if w and (best is None or len(w) + 30 * tired.get((here, m['index']), 0) < best[0]):
                    best = (len(w), m['index'])
            if best is None or (room.stage in BOSSES and BOSSES[room.stage][0] not in self.bosses and self.caught >= self.need):
                return True
            i = best[1]; c0 = self.caught; r = self.hunt(i, here)
            if r is not None and not r and self.caught == c0:
                tired[here, i] = tired.get((here, i), 0) + 1
                self.say(f'  monkey {i} in {here:02x} got away (Spike {[round(v) for v in G.player_pos(self.e)]}, monkey {G.monkeys(self.e)[i]["pos"]}, state {G.monkeys(self.e)[i]["state"]})')
                if tired[here, i] == self.patience:
                    try:
                        if G.capture_monkey(self.e, i, log=lambda *_: None):
                            self.helped += 1; self.say('   caught with help')
                    except Exception as x:
                        self.say('   ', repr(x)[:90])
            elif self.caught > c0:
                self.netted += 1; self.say(f'  caught {self.caught} of {self.need}: monkey {i} in {here:02x}')

    def training(self):
        """A new gadget is practised before the level that needs it. Plays the room (train.py) and walks out of its
        last door, into the level. Returns the room he is in then."""
        import train
        here = self.area
        for _ in range(3):
            if train.Course(self).play():
                self.trained.append(here); break
            if self.area != here or self.mode not in PLAYING:
                break
        else:
            raise Stop(f'stuck in training {here:02x}')
        self.settle('the level after the training', lambda: self.mode in PLAYING and self.area != here, 40)
        self.say('  after the training', hex(here), '->', hex(self.area)); return self.area

    def next_level(self):
        """In the Time Station: to the disc straight ahead, onto it, and into the level the game offers. Returns its first room."""
        for _ in range(4):
            a = self.offered()
            while a in TRAINING:
                a = self.training()
            if a is not None and a != HUB:
                return a
        return None

    def offered(self):
        if not self.settle('the Time Station', lambda: self.mode in PLAYING, 60):
            self.say('  not in the Time Station:', hex(self.area), hex(self.mode))
        e = self.e; jumps = 0
        self.exact(True); at = G.player_pos(e)
        if self.area == HUB and self.mode in PLAYING and abs(at[0]) > 120 and not G.dialog_open(e):   # beside the way: to its middle first
            G.walk_to(e, 0, min(at[2], 700), radius=60)
        for n in range(90):
            if self.area != HUB or self.mode not in PLAYING:
                break
            if G.dialog_open(e):
                e.press('CROSS', 4, 8); continue
            before = G.player_pos(e)[2]
            G.set_sticks(e, ly=0); e.ticks(6)
            if before > 1300 and abs(G.player_pos(e)[2] - before) < 20:      # he stands before the steps: onto the disc
                e.set_buttons(emu.BUTTONS['R1']); e.ticks(20); e.set_buttons(0)
                for _ in range(20):
                    if self.mode not in PLAYING:
                        break
                    e.ticks(1)
        G.set_sticks(e); self.exact(False)
        if self.area != HUB:
            return self.area
        return self.choose()

    def wait_choice(self, seconds):
        """The screen for choosing a level: its program is there, and the game's main loop stands still."""
        end = time.time() + seconds
        while time.time() < end:
            if self.choosing():
                return True
            if self.area == HUB and self.mode in PLAYING and G.dialog_open(self.e):
                G.dismiss_dialogs(self.e, 30)
            time.sleep(0.2)
        return False

    def choose(self):
        """Goes to level number `done` (from 0; in the story the newest one) and enters it. The game starts at the level visited last."""
        e = self.e; was = self.area
        if not self.wait_choice(20):
            self.say('  the choice of a level never came; area', hex(was), 'mode', hex(self.mode)); self.pic('no choice')
            return self.area if self.area != was else None
        try:
            e.wait_frames(400, stall=25)
            same = 0; at = self.selected(); end = time.time() + 120
            while at != self.done and same < 6 and time.time() < end:      # a press can get lost, and at either end nothing moves
                e.press('LEFT' if at > self.done else 'RIGHT', 6, 90); now = self.selected(); same = same + 1 if now == at else 0; at = now
            self.pic('choice')
            if at != self.done:
                self.say(f'   level {self.done + 1} cannot be chosen, only {at + 1}')
            e.press('CROSS', 6, 60)
        except TimeoutError:
            pass
        self.settle('the next level', lambda: not self.choosing() and self.mode in PLAYING, 40)
        return self.area

    done = 0
    got = {}                         # monkeys caught, by level
    behind = {}                      # and those left behind for good
    trained = []
    bosses = []
    courses = {}

    def selected(self):
        """The number of the level chosen just now, from 0: the worlds before it, and its place in its world."""
        world, k = self.e.r32(WORLD), self.e.r32(WORLD + 8)
        if world > len(WORLDS) or k > 2:
            raise Stop(f'no choice of a level: world {world:#x}, level {k:#x}')
        return sum(WORLDS[:world]) + k

    def choosing(self):
        """The program for choosing a level is in memory (it stays there afterwards) and is running."""
        return self.mode == 7 and bytes(self.e.read_mem(CHOICE_AT, 48)) == CHOICE

    def sheet(self, name):
        if not self.pics:
            return
        w = Image.new('RGB', (1600, 300 * ((len(self.pics) + 3) // 4)))
        for i, (_, p) in enumerate(self.pics):
            w.paste(p, (400 * (i % 4), 300 * (i // 4)))
        w.save(f'{self.out}/{name}.png' if name == 'chain' else f'{self.out}/{name}.jpg', quality=92)
        open(f'{self.out}/{name}.txt', 'w').write('\n'.join(f'{i // 4} {i % 4} {n}' for i, (n, _) in enumerate(self.pics)))


def mend(p, what):
    """With PLAY_RELOAD: the game stays open where the player got stuck, until its script was corrected (90 minutes at most)."""
    if not os.environ.get('PLAY_RELOAD') or not hasattr(p, 'renew') or p.e.proc.poll() is not None:
        return False
    p.waits = getattr(p, 'waits', 0) + 1; p.say(f'   WAITS for a corrected player: {what}, in {p.area:02x} at {[round(v) for v in G.player_pos(p.e)]}'); end = time.time() + 5400
    try:
        p.exact(False)
        while time.time() < end and p.e.proc.poll() is None:
            if p.renew():
                return True
            time.sleep(2)
    except (TimeoutError, RuntimeError, OSError) as x:
        p.say('   nothing more to wait for:', repr(x)[:120])
    return False


def chain(cue, rooms, out, minutes, quick, courses, everything=False, make=Player):
    """The game as it comes: level 1, the Time Station, the level it offers, and so on to the credits. everything: then
    back into the levels for all other monkeys, and Specter himself."""
    order = []
    p = make(cue, rooms, out, minutes * 60); done = 0; p.trained = []; p.bosses = []; p.through = p.whole = False; p.patience = 4 if everything else 2; p.missed = set()
    try:
        p.courses = {a: c['points'] if isinstance(c, dict) else c for a, c in courses.items()}      # inside: the emulator runs by now
        for k in range(3):                       # now and then the emulator hangs while the game starts
            try:
                p.e.boot_to_gameplay(1, timeout=60); break
            except TimeoutError:
                if k == 2:
                    raise
                p.say('the game did not start, again'); p.e.quit(); time.sleep(3); p.e = emu.launch(cue); p.steer = G.Steer(p.e)
        here = 1
        while here is not None:
            if here == GATE:                         # Specter's Land has its own way through (specter.py)
                import specter
                p.say('== Specter\'s Land'); p.through = specter.last_level(p, all_monkeys=everything)
                while not p.through and mend(p, 'Specter\'s Land'):
                    k = p.step + (p.area != specter.ROUTE[p.step]); p.through = sys.modules['specter'].last_level(p, k, everything)
                if p.through and everything:
                    p.done = done; p.whole = p.rest(order)
                break
            order.append(here)
            if os.environ.get('PLAY_STATES'):        # the whole memory at the start of each level, to look things up later
                open(os.path.join(out, f'state-{len(order):02d}-{here:02x}.ram'), 'wb').write(bytes(p.e.ram[:]))
            r = p.rooms.get(here)
            if here in RACES and p.courses:
                for n in range(6):                   # lost by a fall: the Time Station offers it again
                    if p.race(here):
                        break
                    p.say(f'   the race was not finished, try {n + 1}'); p.falls = getattr(p, 'falls', 0) + 1
                    if p.area != here and p.next_level() != here:
                        break
                else:
                    break
                done += 1; p.done = done; here = p.next_level(); p.say('   the game offers', here and hex(here)); continue
            if r is None or here in RACES:
                p.say('== room', hex(here), 'has another task: the player cannot do that'); p.pic('other'); break
            if quick:
                p.e.write_mem(0x800F44D8, b'\1\0')
            ok = p.level(r.stage) or p.again() and p.level(r.stage)
            while not ok and mend(p, 'the level does not end'):
                ok = p.again() and p.level(r.stage)
            if not ok:
                break
            done += 1; p.done = done; here = p.area if p.area in RACES else p.next_level(); p.say('   the game offers', here and hex(here))
    except (Stop, TimeoutError, RuntimeError, OSError, train.Lost) as x:
        p.say('STOPPED:', repr(x)[:200])
    finally:
        try:
            p.exact(False); p.pic('end')
        except Exception:
            pass
        keep = os.environ.get('PLAY_KEEP') and not (p.whole if everything else p.through)      # to look into what went wrong
        if not keep:
            p.e.quit()
        p.sheet('chain')
    p.say(f'IN ONE GO {done} levels, monkeys netted {p.netted}, helped {p.helped}, swings {p.swings}, lives lost {p.deaths}, trainings played {[hex(a) for a in p.trained]}, bosses beaten {[hex(a) for a in p.bosses]}, Specter\'s Land {"played to the credits" if p.through else "not finished"}' + (f', all monkeys and the very last fight {"done" if p.whole else "not done"}' if everything else ''))
    if keep:
        sys.stdout.flush(); os._exit(3)


def main():
    """Every level by itself, from the start of the game: only so does the game know how many monkeys are needed."""
    a = sys.argv[1:]; opt = lambda n, d: (int(a[a.index(n) + 1], 0) if n in a else d)
    os.makedirs(a[2], exist_ok=True); rooms = json.load(open(a[1]))
    if '--chain' in a:
        return chain(a[0], rooms, a[2], opt('--minutes', 60), '--quick' in a, json.load(open(a[a.index('--courses') + 1])) if '--courses' in a else {}, '--all' in a)
    first = opt('--from', 1); total = [0, 0, 0, 0, 0, 0]
    only = [int(x, 16) for x in a[a.index('--only') + 1].split(',')] if '--only' in a else None
    for stage in only or range(first, opt('--to', first) + 1):
        mine = sorted(int(r) for r, d in rooms.items() if d['stage'] == stage)
        if not mine or mine[0] in RACES:
            continue
        p = Player(a[0], rooms, a[2], opt('--minutes', 9) * 60); ok = False; p.bosses = []
        try:
            p.e.boot_to_gameplay(mine[0], timeout=60)
            ok = p.level(stage)
        except (Stop, TimeoutError, RuntimeError, OSError) as x:
            p.say('STOPPED:', repr(x)[:200], 'area', hex(p.area) if p.e.proc.poll() is None else '-', 'caught', p.caught if p.e.proc.poll() is None else '-')
        finally:
            try:
                p.exact(False); p.pic('end')
            except Exception:
                pass
            p.e.quit(); p.sheet(f'play-{stage:02x}')
        for k, v in enumerate((1, ok, p.netted, p.helped, p.swings, p.deaths)):
            total[k] += v
    print('LEVELS %d, done %d, monkeys netted %d, helped %d, swings %d, lives lost %d' % tuple(total))


if __name__ == '__main__':
    main()
