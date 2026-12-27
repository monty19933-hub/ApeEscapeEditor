import { BinImage } from './image.js';

export interface IsoFile {
  path: string;
  lba: number;
  size: number;
  /** XA attributes (big-endian u16 from the system-use area), if present. */
  xaAttr?: number;
  /** Byte offset of this directory record within the image's user data, for patching. */
  recordLba: number;
  recordOffset: number;
}

export interface IsoVolume {
  systemId: string;
  volumeId: string;
  volumeSpaceSize: number;
  files: IsoFile[];
}

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const ascii = (b: Uint8Array) => String.fromCharCode(...b).trim();

export function readIso(img: BinImage): IsoVolume {
  const pvd = img.read(16, 2048);
  if (pvd[0] !== 1 || ascii(pvd.subarray(1, 6)) !== 'CD001') throw new Error('No ISO9660 primary volume descriptor at LBA 16');
  const v = dv(pvd);
  const files: IsoFile[] = [];

  const walk = (lba: number, size: number, prefix: string, depth: number) => {
    if (depth > 16) throw new Error('ISO directory nesting too deep');
    const data = img.read(lba, size);
    let i = 0;
    while (i < data.length) {
      const len = data[i];
      if (len === 0) {
        i = (Math.floor(i / 2048) + 1) * 2048;
        continue;
      }
      const rec = data.subarray(i, i + len);
      const r = dv(rec);
      const elba = r.getUint32(2, true);
      const esz = r.getUint32(10, true);
      const flags = rec[25];
      const nl = rec[32];
      const nameBytes = rec.subarray(33, 33 + nl);
      const su = rec.subarray(33 + nl + ((nl + 1) % 2));
      const isSelfOrParent = nl === 1 && (nameBytes[0] === 0 || nameBytes[0] === 1);
      if (!isSelfOrParent) {
        const name = ascii(nameBytes);
        if (flags & 2) {
          walk(elba, esz, `${prefix}${name}/`, depth + 1);
        } else {
          const xa = su.length >= 14 && su[6] === 0x58 && su[7] === 0x41 ? (su[4] << 8) | su[5] : undefined;
          files.push({
            path: prefix + name.replace(/;1$/, ''),
            lba: elba,
            size: esz,
            xaAttr: xa,
            recordLba: lba + Math.floor(i / 2048),
            recordOffset: i % 2048,
          });
        }
      }
      i += len;
    }
  };

  const root = pvd.subarray(156, 190);
  walk(dv(root).getUint32(2, true), dv(root).getUint32(10, true), '/', 0);
  files.sort((a, b) => a.lba - b.lba);
  return {
    systemId: ascii(pvd.subarray(8, 40)),
    volumeId: ascii(pvd.subarray(40, 72)),
    volumeSpaceSize: v.getUint32(80, true),
    files,
  };
}

export function findFile(vol: IsoVolume, path: string): IsoFile {
  const f = vol.files.find((x) => x.path.toUpperCase() === path.toUpperCase());
  if (!f) throw new Error(`File not found on disc: ${path}`);
  return f;
}
