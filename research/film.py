"""Films a level being played in the hidden emulator.

    AE_EMU_SPEED=1 research/.venv/bin/python research/film.py <cue> <out dir> climb|catch|ride

The game is held while each picture is taken and the pictures are timed by its own 60 Hz counter,
so the film is smooth however busy the computer is. (The game can miss a push of the right stick
while it is held again and again, so swings are only filmed once they have started.)
Writes <out>/<part>.mp4. Played here: the tutorial level "Monkey Mesa", and with `ride` the project
"Moving Park" (lift, ferry, falling platforms, wheel, a block to push). DRY=1 plays without filming.
"""
import math
import os
import shutil
import struct
import subprocess
import sys
import time

from PIL import Image, ImageDraw, ImageFont

import emu
import gameplay as g

emu.wait_gameplay.__defaults__ = (None, 90, 1.5)
HERE = os.path.dirname(os.path.abspath(__file__))
FFMPEG = shutil.which('ffmpeg') or '/opt/homebrew/bin/ffmpeg'
SIZE = (1600, 1000)
FPS = 30
FONT = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'


def recorder():
    """The helper, compiled when it is missing or older than its source."""
    src, exe = f'{HERE}/filmwindow.swift', f'{emu.WORK}/filmwindow'
    if not os.path.exists(exe) or os.path.getmtime(exe) < os.path.getmtime(src):
        subprocess.check_call(['swiftc', '-O', '-o', exe, src])
    return exe


class Film:
    """Takes pictures while it rolls, whenever the script waits for the game."""

    def __init__(self, e, out, name, every=2):
        self.e, self.out, self.name, self.every = e, out, name, every
        self.pictures, self.rolling, self.text, self.scene = [], False, '', 0
        shutil.rmtree(f'{out}/{name}', ignore_errors=True)
        os.makedirs(f'{out}/{name}')
        self.process = subprocess.Popen([recorder(), str(e.window_id())], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        if self.process.stdout.readline().strip() != 'ready':
            raise RuntimeError('the emulator window cannot be recorded')
        e.wait_frames = self.wait

    def wait(self, n, poll=0.012, stall=20):
        e = self.e
        now = e.vcount()
        target, last, since = now + n, now, time.time()
        while now < target:
            e.run(poll)
            with e.frozen():
                now = e.vcount()
                if self.rolling and (not self.pictures or not 0 <= now - self.pictures[-1][1] < self.every):
                    self.take(now)
            if now != last:
                last, since = now, time.time()
            elif time.time() - since > stall:
                raise TimeoutError('the game stopped running (crash?)')

    def take(self, now):
        f = f'{self.out}/{self.name}/{len(self.pictures):05d}.jpg'
        self.process.stdin.write(f + '\n')
        self.process.stdin.flush()
        answer = self.process.stdout.readline().strip()
        if answer == 'ok':
            self.pictures.append((f, now, self.text, self.scene))
        elif not answer:
            raise RuntimeError('the emulator window cannot be recorded')

    def roll(self, text=None):
        """Film from now on, with this caption (or the last one)."""
        if text is not None and text != self.text:
            self.text = text
            self.scene += 1
        self.rolling = True

    def cut(self):
        self.rolling = False
        self.scene += 1

    def drop(self, keep):
        """Forget the pictures after the first `keep`."""
        del self.pictures[keep:]

    def finish(self):
        """The film from the pictures: one scene per caption or cut."""
        self.process.stdin.close()
        scenes = []
        for k, (f, t, text, scene) in enumerate(self.pictures):
            if not k or self.pictures[k - 1][3] != scene:
                scenes.append((text, []))
            after = self.pictures[k + 1] if k + 1 < len(self.pictures) else None
            same = after and after[3] == scene and 0 < after[1] - t < 40
            scenes[-1][1].append((f, (after[1] - t if same else self.every) / 60))
        x, y, w, h = self.picture_box(self.pictures[0][0])
        clips = []
        for k, (text, shots) in enumerate(scenes):
            base = f'{self.out}/{self.name}/scene{k:02d}'
            with open(f'{base}.txt', 'w') as f:
                f.writelines(f"file '{n}'\nduration {d:.4f}\n" for n, d in shots)
                f.write(f"file '{shots[-1][0]}'\n")
            self.caption(text, f'{base}.png')
            high = SIZE[1]
            look = (f'[0:v]crop={w}:{h}:{x}:{y},scale={high * 4 // 3 // 2 * 2}:{high}:flags=lanczos,'
                    f'pad={SIZE[0]}:{SIZE[1]}:(ow-iw)/2:0:color=0x0f1324[a];[a][1:v]overlay,scale={SIZE[0]}:{SIZE[1]},setsar=1,fps={FPS},format=yuv420p')
            subprocess.check_call([FFMPEG, '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', f'{base}.txt', '-i', f'{base}.png',
                                   '-filter_complex', look, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', f'{base}.mp4'])
            clips.append(f"file '{base}.mp4'\n")
        with open(f'{self.out}/{self.name}/scenes.txt', 'w') as f:
            f.writelines(clips)
        subprocess.check_call([FFMPEG, '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', f'{self.out}/{self.name}/scenes.txt', '-c', 'copy', f'{self.out}/{self.name}.mp4'])
        return [(text, round(sum(d for _, d in shots), 1)) for text, shots in scenes]

    def picture_box(self, path):
        """Where the game's picture is in the window: inside the title bar, status bar and black borders."""
        im = Image.open(path).convert('L')
        w, h = im.size
        inner = im.crop((0, int(h * 0.06), w, int(h * 0.94))).point(lambda v: 255 if v > 24 else 0)
        x0, y0, x1, y1 = inner.getbbox()
        y0, y1 = y0 + int(h * 0.06), y1 + int(h * 0.06)
        return x0 // 2 * 2, y0 // 2 * 2, (x1 - x0) // 2 * 2, (y1 - y0) // 2 * 2

    @staticmethod
    def caption(text, path):
        page = Image.new('RGBA', SIZE, (0, 0, 0, 0))
        if text:
            font, d = ImageFont.truetype(FONT, 25), ImageDraw.Draw(page)
            w = d.textlength(text, font=font)
            x, y = (SIZE[0] - w) / 2, SIZE[1] - 78
            d.rounded_rectangle((x - 24, y - 5, x + w + 24, y + 45), 25, fill=(90, 70, 10, 255))
            d.rounded_rectangle((x - 24, y - 10, x + w + 24, y + 38), 24, fill=(255, 210, 63, 255))
            d.text((x, y), text, font=font, fill=(42, 29, 0, 255))
        page.save(path)


def hop(e, x, z, double=False):
    """Jump towards (x, z), from close enough to land there."""
    for _ in range(12):
        p = g.player_pos(e)
        dx, dz = x - p[0], z - p[2]
        if math.hypot(dx, dz) < 590:
            break
        a = math.atan2(dx, dz) - g.view_yaw(e)
        g.set_left_stick_vec(e, 0.75 * math.sin(a), 0.75 * math.cos(a))
        e.wait_frames(3)
    # The game takes no jump in the moment the stick moves (seen 2026-12-27): first the button alone.
    e.set_buttons(emu.BUTTONS['R1'])
    e.wait_frames(4)
    for k in range(11):
        e.set_buttons(emu.BUTTONS['R1'] if k < 3 or (double and 5 <= k < 8) else 0)
        p = g.player_pos(e)
        dx, dz = x - p[0], z - p[2]
        far = math.hypot(dx, dz)
        if far < 60:
            g.set_sticks(e)
        else:
            a = math.atan2(dx, dz) - g.view_yaw(e)
            m = 1 if far > 200 else 0.75
            g.set_left_stick_vec(e, m * math.sin(a), m * math.cos(a))
        e.wait_frames(4)
    e.set_buttons(0)
    g.set_sticks(e)
    e.wait_frames(14)


def read(e, pages, wait=150):
    for _ in range(pages):
        e.wait_frames(wait)
        e.press('CROSS', 4, 16)
    g.dismiss_dialogs(e)


def climb(e, f, say):
    """Welcome robot, stone steps, secret tip, extra life, cookie robot."""
    s = g.Steer(e)
    f.roll('Monkey Mesa in the game')
    e.wait_frames(70)
    # To the welcome robot; it talks when Spike comes near.
    end = time.time() + 240
    while not g.dialog_open(e) and time.time() < end:
        p = g.player_pos(e)
        s.step(1024 - p[0], -2048 - p[2], frames=4)
    g.set_sticks(e)
    say('robot talks', g.dialog_open(e))
    f.roll('The hint robot says your text')
    read(e, 2, 170)
    f.roll('Up the stone steps')
    g.walk_to(e, 700, -2350, steer=s, timeout=240, stop=False)      # around the robot
    g.walk_to(e, 400, -1500, steer=s, timeout=240, stop=False)
    steps = ((-256, 2560, 0), (-256, 3072, 0), (-256, 3584, 0), (-256, 3990, 0))
    for attempt in range(5):
        keep = len(f.pictures)
        say('walk', g.walk_to(e, -256, 1700, steer=s, timeout=240, stop=False))
        say('walk', g.walk_to(e, -256, 1960, steer=s, timeout=240, radius=70))
        e.wait_frames(10)
        for k, (x, z, double) in enumerate(steps):
            hop(e, x, z, double)
            p = g.player_pos(e)
            say('hop', (x, z), p)
            if p[1] > -1536 - 230 * (k + 1):
                break       # fell off
        else:
            break
        # Leave a fall out of the film and go back to the foot of the steps.
        f.drop(keep)
        f.cut()
        g.teleport(e, -256, -1560, 1100)
        e.wait_frames(40)
        g.center_camera(e)
        s = g.Steer(e)
        f.roll()
    else:
        raise RuntimeError('could not climb the steps')
    f.roll('The secret tip on top')
    for a in (0, 1.57, 3.14, -1.57):
        if g.dialog_open(e):
            break
        g.swing(e, a)
    say('tip', g.dialog_open(e))
    read(e, 1, 190)
    f.roll('An extra life')
    g.walk_to(e, 256, 3840, steer=s, timeout=240)
    e.wait_frames(50)
    say(g.counters(e))
    f.cut()
    g.teleport(e, -1536, -1560, 2560)
    e.wait_frames(40)
    g.center_camera(e)
    f.roll('The cookie robot')
    for a in (0, 1.57, 3.14, -1.57):
        g.swing(e, a)
    e.wait_frames(40)
    f.cut()


def catch(e, f, say):
    """All three monkeys, until the level is cleared."""
    g._net_ready(e, g.Steer(e), say)        # gadgets only work after Spike has walked a few steps
    for i in range(3):
        for _ in range(30):
            keep = len(f.pictures)
            if g.capture_monkey(e, i, tries=1, log=say, on_swing=lambda: f.roll('Catch all three monkeys')):
                e.wait_frames(100)
                break
            f.cut()             # a miss: leave it out of the film
            f.drop(keep)
        if i < 2:
            f.cut()
            e.run(0.5)
            g.wait_capture_cutscene(e)
        say('monkey', i, g.counters(e))
    f.roll('Level cleared!')
    e.wait_frames(330)


class NoFilm:
    """In place of Film, to rehearse at full speed."""
    pictures = ()

    def __init__(self, e, *_):
        def wait(n):
            end = e.vcount() + n
            while e.vcount() < end:
                e.run(0.004)
        e.wait_frames = wait

    def roll(self, text=None):
        print('--', text)

    cut = finish = lambda self: None


def ride(e, f, say):
    """Up with the lift, across with the ferry, over the falling platforms, round with the wheel; then a block is pushed."""
    vols = lambda: (e.r32(0x800F455C), e.r16(0x800F45D4))
    vol = lambda i: struct.unpack('<28h', e.read_mem(vols()[0] + i * 56, 56))
    place = lambda i: vol(i)[:3]
    ground = lambda: struct.unpack('<h', e.read_mem(0x800EC238, 2))[0]      # the volume Spike stands on
    at = lambda x, y, z: next(i for i in range(vols()[1]) if place(i) == (x, y, z))
    lift, fall, goal = at(1280, -1536, -2048), at(-320, -2560, 2624), at(-1120, -2560, 2624)
    ways = [i for i in range(vols()[1]) if vol(i)[9] == 2 and i != lift]
    ferry, wheel = next(i for i in ways if place(i)[0] == 1280), next(i for i in ways if place(i)[2] == -512)
    block = next(i for i in range(vols()[1]) if vol(i)[9] == 1)

    def until(what, true, most=900):
        for _ in range(most // 2):
            if true():
                return
            e.wait_frames(2)
        raise RuntimeError(f'waited in vain: {what}; Spike {g.player_pos(e)} on {ground()}')

    s = g.Steer(e)
    f.roll('A lift that starts when Spike steps on it')
    e.wait_frames(50)
    g.walk_to(e, 1280, -2860, steer=s, timeout=240)
    e.wait_frames(20)
    hop(e, 1280, -2100)
    until('on the lift', lambda: ground() == lift)
    until('lift up', lambda: place(lift)[1] == -2560)
    g.walk_to(e, 1280, -760, steer=s, timeout=240)
    say('up', g.player_pos(e), ground())
    f.roll('A ferry that goes to and fro by itself')
    until('ferry away', lambda: place(ferry)[2] > 1000)
    until('ferry here', lambda: place(ferry)[2] == 32)
    g.walk_to(e, 1280, 60, steer=s, timeout=240)
    until('on the ferry', lambda: ground() == ferry)
    until('ferry over', lambda: place(ferry)[2] == 1568)
    g.walk_to(e, 1280, 2624, steer=s, timeout=240)
    say('over', g.player_pos(e), ground())
    f.roll('Platforms that shake and fall')
    e.wait_frames(30)
    g.walk_to(e, -1120, 2624, steer=s, timeout=240)
    until('at the goal', lambda: ground() == goal)
    say('goal', g.player_pos(e))
    e.wait_frames(50)
    g.walk_to(e, -340, 2624, steer=s, timeout=240)
    say('back on', g.player_pos(e), ground(), place(fall))
    until('fallen', lambda: place(fall)[1] == -1536)
    e.wait_frames(60)
    f.cut()
    until('wheel low', lambda: place(wheel)[1] == -1792 or abs(place(wheel)[0] + 2304) < 40 and place(wheel)[1] > -2000, 1800)
    p = place(wheel)
    g.teleport(e, p[0], p[1] - 300, p[2])
    until('on the wheel', lambda: ground() == wheel)
    g.center_camera(e)
    e.wait_frames(120)      # until the camera has caught up
    f.roll('A big wheel: one platform and three copies')
    for k in range(6):
        e.wait_frames(100)
        say('wheel', place(wheel), g.player_pos(e), ground() == wheel)
    f.cut()
    p = place(block)
    g.teleport(e, p[0], p[1] - 60, p[2] - 900)
    e.wait_frames(50)
    g.center_camera(e)
    s = g.Steer(e)
    e.wait_frames(40)
    f.roll('A block that Spike can push')
    for k in range(110):
        q, b = g.player_pos(e), place(block)
        s.step((b[0] - q[0]) * 2, b[2] - q[2] + 200)
    g.set_sticks(e)
    e.wait_frames(40)
    say('block from', p, 'to', place(block))


def main(cue, out, part):
    t0 = time.time()
    say = lambda *a: print(f'[{time.time() - t0:4.0f}]', *a, flush=True)
    e = g.boot(cue, 1, log=lambda *_: None)
    try:
        f = (NoFilm if os.environ.get('DRY') else Film)(e, out, part)
        {'climb': climb, 'catch': catch, 'ride': ride}[part](e, f, say)
        say('end', g.counters(e), hex(e.r16(emu.GAME_MODE)), len(f.pictures), 'pictures')
    finally:
        e.quit()
    say('done', f.finish())


if __name__ == '__main__':
    main(*sys.argv[1:4])
