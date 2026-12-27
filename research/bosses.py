"""Beats the two bosses a player has to beat on the way to Specter's Land: the knight in room 0x30 and the ship above
the TV Tower in 0x44. On foot, with the club and the gadgets he owns; docs/re/bosses.md says what hurts each of them.
His health is topped up while he fights (`Player.care`): how well this player dodges is not what is tested.

    python research/bosses.py <cue> <area hex> <folder for pictures> [seconds]
"""
import math
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu  # noqa: E402
import gameplay as G  # noqa: E402
import train  # noqa: E402

EVENTS, ONFOOT = 0x800DFDD8, (3, 4, 5)
R1 = emu.BUTTONS['R1']
CLUB, NET, HOOP = 0, 1, 4


class Fight(train.Course):
    """The same way of moving as in the trainings, one pass of the main loop at a time."""

    def menu(self, *gadgets):
        """Gadgets onto the buttons triangle, square, circle and cross, as in the Select menu."""
        self.e.write_mem(0x800F51A8, bytes(gadgets))

    want = None

    def hold(self, n):
        self.want = n
        for _ in range(8):
            if self.e.read_mem(G.GADGET, 1)[0] == n:
                return
            slot = list(self.e.read_mem(0x800F51A8, 4)).index(n)
            self.tick(buttons=emu.BUTTONS[('TRIANGLE', 'SQUARE', 'CIRCLE', 'CROSS')[slot]], n=3); self.rest(3)

    def strike(self, q, wait=5):
        if self.want is not None and self.e.read_mem(G.GADGET, 1)[0] != self.want:      # while he walks in, a change of gadget is lost
            self.hold(self.want)
        self.tick((q[0], q[2]), (q[0], 0, q[2]), n=2); self.rest(wait)

    def play(self, event, seconds=240):
        p = self.p; p.settle('the boss', lambda: p.mode in ONFOOT and not G.dialog_open(self.e), 60); p.exact(True)
        self.at = G.player_pos(self.e); t0 = self.e.r32(emu.LOOPS); began = time.time(); d0 = p.deaths; self.say(f'== boss in {self.area:02x}'); self.pic('the boss')
        while p.area == self.area and time.time() - began < seconds:
            try:
                getattr(self, f'boss{self.area:02x}')(began + seconds)
            except TimeoutError as x:            # the main loop stands still: a scene, or a room is loading
                self.say('    (', x, 'at', self.at, 'mode', p.mode, ')')
            p.exact(False)
            if p.settle('after the boss', lambda: p.area != self.area or p.mode in ONFOOT and not self.e.r16(0x800F4450), 40) and p.area == self.area:
                if self.e.read_mem(EVENTS + event, 1)[0] == 5:
                    p.settle('the way home', lambda: p.area != self.area, 40); break
                self.say('    back at', G.player_pos(self.e)); p.exact(True); self.at = G.player_pos(self.e)
        p.exact(False); p.settle('the next room', lambda: p.mode in ONFOOT, 40)
        won = self.e.read_mem(EVENTS + event, 1)[0] == 5 and p.area != self.area
        self.say(f'   boss in {self.area:02x}: {"BEATEN" if won else "not beaten"} after {time.time() - began:.0f} s, lives lost {p.deaths - d0}, event {event} = {self.e.read_mem(EVENTS + event, 1)[0]}, now in {p.area:02x}')
        self.pic('after the boss'); return won

    def tell(self, now, text):
        if now != getattr(self, '_told', None):
            self._told = now; self.say('   ', text)

    # -- 0x30: the knight ----------------------------------------------------------------------------------------
    def boss30(self, end):
        """20 hit points, four a blow: five blows with the club, each after one of his own."""
        self.menu(CLUB, 0xFF, 0xFF, NET); self.hold(CLUB)
        while self.here() and time.time() < end:
            raw = self.e.read_mem(train.OBJECTS, train.OBJECT * train.SLOTS)
            o = next((raw[k:k + train.OBJECT] for k in range(0, len(raw), train.OBJECT) if raw[k + 0x7E] == 0x1E and raw[k + 0x18:k + 0x1C] != bytes(4)), None)
            if o is None:
                self.rest(4); continue
            q = struct.unpack_from('<3i', o, 0x24); hp = o[0x81]; self.tell(hp, f'the knight has {hp} left')
            if hp == 0:
                self.rest(4); continue
            if math.hypot(q[0] - self.at[0], q[2] - self.at[2]) > 300:
                self.tick((q[0], q[2]), n=2)
            else:
                self.strike(q)

    # -- 0x44: the ship above the TV Tower ------------------------------------------------------------------------
    def boss44(self, end):
        """Up on the pad at (0, -4026); the ship lands at (0, 5120), blows him away, and then its crystal
        is open for about 250 passes of the main loop, in the last round only 102: a dash with the hoop, one blow."""
        self.menu(CLUB, HOOP, 0xFF, NET); self.hold(CLUB)
        while self.here() and time.time() < end:
            b = self.e.read_mem(0x80143D70, 0xC4); q = struct.unpack_from('<3i', b, 0x24); hp = b[0xAF]; at = self.at
            if at[2] < -2300:                      # below: onto the pad, wait for the lift, off it
                self.tell(('lift', hp), 'takes the lift up')
                if at[2] < -4100:
                    self.tick((0, -4026), mag=1.0 if at[2] < -4400 else .8)
                elif at[2] < -2900:
                    self.rest(4); self.at = G.player_pos(self.e)
                    if self.e.r32(emu.LOOPS) % 600 < 4:
                        self.tick((0, at[2] + 600), n=2)
                else:
                    self.tick((0, 500), None, R1, 14); self.tick((0, 500), n=14)
                continue
            self.tell(hp, f'the ship has {hp} left')
            if q[1] == -4096 and q[2] == 5120:
                if b[0x71] == 3 and at[2] > 3650:  # the crystal is open, and he stands right below it
                    self.hold(CLUB); self.strike((0, 0, 5300))
                elif b[0x71] <= 3:                 # on foot he would come too late in the last round
                    self.hold(HOOP); self.tick((0, 3900), 'spin')
                else:
                    self.tick((0, 3000))
            else:
                w = self.e.r32(emu.LOOPS) / 40; self.tick((300 * math.sin(w), 3000 + 300 * math.cos(w)), n=2)


def main():
    import play_game
    cue, area, out = sys.argv[1], int(sys.argv[2], 16), sys.argv[3]; os.makedirs(out, exist_ok=True)
    p = play_game.Player(cue, {}, out, float(sys.argv[4]) if len(sys.argv) > 4 else 90)
    try:
        p.e.boot_to_gameplay(area, timeout=60); p.e.w32(0x800F51C4, 0xFF)      # what a player owns by then
        Fight(p).play({0x30: 1, 0x44: 0}[area])
    except Exception as x:
        p.say('ENDED:', repr(x)[:200])
    finally:
        p.exact(False); p.e.quit(); p.sheet(f'boss{area:02x}')


if __name__ == '__main__':
    main()
