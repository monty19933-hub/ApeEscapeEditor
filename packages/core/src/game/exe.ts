/** PS-X EXE container (main executable SCUS_944.23). */
export class PsxExe {
  readonly pc0: number;
  readonly gp0: number;
  readonly tAddr: number;
  readonly tSize: number;
  private readonly view: DataView;

  constructor(readonly bytes: Uint8Array) {
    if (String.fromCharCode(...bytes.subarray(0, 8)) !== 'PS-X EXE') throw new Error('Not a PS-X EXE');
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pc0 = this.view.getUint32(0x10, true);
    this.gp0 = this.view.getUint32(0x14, true);
    this.tAddr = this.view.getUint32(0x18, true);
    this.tSize = this.view.getUint32(0x1c, true);
  }

  offsetOf(addr: number): number {
    const o = addr - this.tAddr + 0x800;
    if (addr < this.tAddr || o >= this.bytes.length) throw new RangeError(`address 0x${addr.toString(16)} outside EXE`);
    return o;
  }

  contains(addr: number): boolean {
    return addr >= this.tAddr && addr < this.tAddr + this.tSize;
  }

  u8(a: number) { return this.view.getUint8(this.offsetOf(a)); }
  u16(a: number) { return this.view.getUint16(this.offsetOf(a), true); }
  i16(a: number) { return this.view.getInt16(this.offsetOf(a), true); }
  u32(a: number) { return this.view.getUint32(this.offsetOf(a), true); }

  setU16(a: number, v: number) { this.view.setUint16(this.offsetOf(a), v, true); }
  setU32(a: number, v: number) { this.view.setUint32(this.offsetOf(a), v >>> 0, true); }
}
