"""crash.py <cue> <area hex> [seconds]: boot straight into a room that does not load and say where the game stopped.

An exception the game does not handle ends in the console's BIOS, which keeps the registers of the
crashed thread: [[0x80000108]] is the thread block, +0x08 r0..r31, +0x88 EPC, HI, LO, SR, CAUSE.
CAUSE >> 2 & 31: 9 = `break` (7 = division by zero, 6 = overflow), 4/5 = bad address, 10 = no such instruction.
"""
import signal
import struct
import sys

import aelib
import emu


def main(cue, area, seconds=25):
    def late(*_):
        raise TimeoutError("time limit")
    signal.signal(signal.SIGALRM, late)
    signal.alarm(int(seconds) + 60)
    e = emu.launch(cue)
    try:
        try:
            e.boot_to_gameplay(area, timeout=seconds)
            print("the room loads")
            return
        except TimeoutError as x:
            print(x)
        tcb = e.r32(e.r32(0x80000108) | 0x80000000) | 0x80000000
        regs = struct.unpack("<32I", e.read_mem(tcb + 8, 128))
        epc, _hi, _lo, _sr, cause = struct.unpack("<5I", e.read_mem(tcb + 0x88, 20))
        print(f"epc {epc:#x}  cause {cause >> 2 & 31}  ra {regs[31]:#x}")
        print(" ".join(f"r{i}={v:#x}" for i, v in enumerate(regs) if v))
        if 0x80010000 <= epc < 0x80200000:
            print("\n".join(aelib.disasm(e.read_mem(epc - 96, 128), epc - 96)))
    finally:
        e.quit()


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2], 16), *(float(a) for a in sys.argv[3:4]))
