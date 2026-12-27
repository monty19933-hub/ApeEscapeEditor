/**
 * Editor project: a directory that references an original image by hash and
 * holds the user's edits. The original image is never modified.
 *
 *   MyMod.aeproj/
 *     project.json         metadata + source fingerprint
 *     members/0x061.bin    compiled archive member overrides (produced by editors)
 *     edits.json           structured level edits (compiled at build time)
 *     textures.json        texture replacements, PNGs under textures/
 *     exe-patches.json     executable patches [{addr, bytes(hex), note}]
 *     backups/             previous versions of project.json/overrides (rotating)
 *     build/               build outputs (latest/, previous/)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Fingerprint } from '../game/fingerprint.js';
import { EditsFile, LevelEdit, editKey } from './levelEdits.js';
import { TextureOverride, TexturesFile, textureKey } from './textureEdits.js';

export const PROJECT_FORMAT = 1;

export interface ProjectMeta {
  format: number;
  name: string;
  source: { cue: string; bin: string; sha1: string; size: number; serial: string };
  created: string;
  modified: string;
}

export interface ExePatch {
  addr: number;
  bytes: string; // hex
  note?: string;
}

export class Project {
  constructor(readonly dir: string, public meta: ProjectMeta) {}

  static create(dir: string, name: string, cue: string, fp: Fingerprint): Project {
    if (!fp.known?.supported) throw new Error('This game image is not a supported Ape Escape version.');
    if (fs.existsSync(path.join(dir, 'project.json'))) throw new Error(`A project already exists at ${dir}`);
    fs.mkdirSync(path.join(dir, 'members'), { recursive: true });
    const now = new Date().toISOString();
    const p = new Project(dir, {
      format: PROJECT_FORMAT,
      name,
      source: { cue: path.resolve(cue), bin: path.resolve(fp.path), sha1: fp.sha1, size: fp.size, serial: fp.known.serial },
      created: now,
      modified: now,
    });
    p.save();
    return p;
  }

  static open(dir: string): Project {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')) as ProjectMeta;
    if (meta.format !== PROJECT_FORMAT) throw new Error(`Unsupported project format ${meta.format}`);
    return new Project(dir, meta);
  }

  /** Point the project at the same game image in a new place (the caller has checked the hash). */
  relocateSource(cue: string, bin: string): void {
    const c = path.resolve(cue), b = path.resolve(bin);
    if (this.meta.source.cue === c && this.meta.source.bin === b) return;
    this.meta.source = { ...this.meta.source, cue: c, bin: b };
    this.save();
  }

  save(): void {
    this.meta.modified = new Date().toISOString();
    atomicWrite(path.join(this.dir, 'project.json'), JSON.stringify(this.meta, null, 2));
  }

  get buildDir(): string {
    return path.join(this.dir, 'build');
  }

  memberOverrides(): Map<number, Uint8Array> {
    const out = new Map<number, Uint8Array>();
    const dir = path.join(this.dir, 'members');
    if (!fs.existsSync(dir)) return out;
    for (const f of fs.readdirSync(dir)) {
      const m = /^0x([0-9a-f]+)\.bin$/i.exec(f);
      if (m) out.set(parseInt(m[1], 16), new Uint8Array(fs.readFileSync(path.join(dir, f))));
    }
    return out;
  }

  setMemberOverride(index: number, data: Uint8Array): void {
    const file = path.join(this.dir, 'members', `0x${index.toString(16).padStart(3, '0')}.bin`);
    this.backup(file);
    atomicWrite(file, data);
  }

  removeMemberOverride(index: number): void {
    const file = path.join(this.dir, 'members', `0x${index.toString(16).padStart(3, '0')}.bin`);
    if (fs.existsSync(file)) {
      this.backup(file);
      fs.unlinkSync(file);
    }
  }

  /** Structured level edits (compiled into member overrides at build time). */
  edits(): LevelEdit[] {
    const f = path.join(this.dir, 'edits.json');
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as EditsFile).edits : [];
  }

  /** Replace the edit list; later edits to the same target supersede earlier ones. */
  setEdits(edits: LevelEdit[]): void {
    const latest = new Map<string, LevelEdit>();
    for (const e of edits) latest.set(editKey(e), e);
    const f = path.join(this.dir, 'edits.json');
    // Autosave runs after every change: space the backups out so they reach back in time.
    this.backup(f, { keep: 20, everyMs: 5 * 60_000 });
    const file: EditsFile = { format: 1, edits: [...latest.values()] };
    atomicWrite(f, JSON.stringify(file, null, 2));
    this.meta.modified = new Date().toISOString();
    atomicWrite(path.join(this.dir, 'project.json'), JSON.stringify(this.meta, null, 2));
  }

  textureOverrides(): TextureOverride[] {
    const f = path.join(this.dir, 'textures.json');
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as TexturesFile).overrides : [];
  }

  /** Store a replacement PNG for one pack record (replacing any earlier one). */
  setTextureOverride(member: number, record: number, png: Uint8Array): TextureOverride {
    fs.mkdirSync(path.join(this.dir, 'textures'), { recursive: true });
    const rel = `textures/0x${member.toString(16).padStart(3, '0')}-${record}.png`;
    const o: TextureOverride = { member, record, png: rel };
    this.backup(path.join(this.dir, rel));
    atomicWrite(path.join(this.dir, rel), png);
    const list = this.textureOverrides().filter((x) => textureKey(x) !== textureKey(o));
    list.push(o);
    this.writeTextures(list);
    return o;
  }

  removeTextureOverride(member: number, record: number): void {
    const list = this.textureOverrides();
    const gone = list.find((x) => x.member === member && x.record === record);
    if (!gone) return;
    const file = path.join(this.dir, gone.png);
    if (fs.existsSync(file)) {
      this.backup(file);
      fs.unlinkSync(file);
    }
    this.writeTextures(list.filter((x) => x !== gone));
  }

  private writeTextures(overrides: TextureOverride[]): void {
    const f = path.join(this.dir, 'textures.json');
    this.backup(f);
    const file: TexturesFile = { format: 1, overrides };
    atomicWrite(f, JSON.stringify(file, null, 2));
    this.meta.modified = new Date().toISOString();
    atomicWrite(path.join(this.dir, 'project.json'), JSON.stringify(this.meta, null, 2));
  }

  exePatches(): ExePatch[] {
    const f = path.join(this.dir, 'exe-patches.json');
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as ExePatch[]) : [];
  }

  setExePatches(patches: ExePatch[]): void {
    const f = path.join(this.dir, 'exe-patches.json');
    this.backup(f);
    atomicWrite(f, JSON.stringify(patches, null, 2));
  }

  /** Keep the last few versions of a file before it is replaced. */
  private backup(file: string, { keep = 5, everyMs = 0 } = {}): void {
    if (!fs.existsSync(file)) return;
    const dir = path.join(this.dir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(file);
    if (everyMs) {
      const newest = fs.readdirSync(dir).filter((f) => f.startsWith(base + '.')).sort().at(-1);
      if (newest && Date.now() - fs.statSync(path.join(dir, newest)).mtimeMs < everyMs) return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    // Written as a new file so its timestamp is the backup's, not the original's.
    fs.writeFileSync(path.join(dir, `${base}.${stamp}`), fs.readFileSync(file));
    const old = fs.readdirSync(dir).filter((f) => f.startsWith(base + '.')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.unlinkSync(path.join(dir, f));
  }
}

/** Write via temp file + rename so a crash never leaves a half-written file. */
export function atomicWrite(file: string, data: string | Uint8Array): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
