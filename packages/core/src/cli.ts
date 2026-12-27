/**
 * Developer CLI.
 *   aee info <game.cue>                 fingerprint + disc summary
 *   aee areas <game.cue>                area/room load table
 *   aee extract <game.cue> <member> <out>
 *   aee new <project dir> <game.cue> [name]
 *   aee build <project dir>
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BinImage } from './disc/image.js';
import { findFile, readIso } from './disc/iso9660.js';
import { Hed, hex, readMember } from './game/archive.js';
import { readAreas } from './game/areas.js';
import { PsxExe } from './game/exe.js';
import { binFromCue, fingerprint } from './game/fingerprint.js';
import { Project } from './project/project.js';
import { build } from './build/build.js';

function openGame(cue: string) {
  const img = new BinImage(binFromCue(cue));
  const vol = readIso(img);
  const f = findFile(vol, '/SCUS_944.23');
  return { img, vol, hed: Hed.read(img), exe: new PsxExe(img.read(f.lba, f.size)) };
}

const [cmd, ...args] = process.argv.slice(2);
switch (cmd) {
  case 'info': {
    const bin = binFromCue(args[0]);
    const fp = fingerprint(bin);
    console.log(`Image: ${bin}\nSize: ${fp.size}\nSHA-1: ${fp.sha1}`);
    console.log(fp.known ? `Identified: ${fp.known.title} [${fp.known.serial}] ${fp.known.region}` : 'Unknown image');
    const { vol, hed } = openGame(args[0]);
    console.log(`Volume: ${vol.volumeId || vol.systemId}, ${vol.volumeSpaceSize} sectors, ${vol.files.length} files`);
    console.log(`Archive members: ${hed.members().length}`);
    break;
  }
  case 'areas': {
    const { exe } = openGame(args[0]);
    for (const a of readAreas(exe)) {
      if (!a.records.length) continue;
      console.log(`${hex(a.id, 2)} info=${hex(a.info, 5)} level=${a.levelMember !== undefined ? hex(a.levelMember, 3) : '-'} tex=${a.textureMember !== undefined ? hex(a.textureMember, 3) : '-'} code=${a.codeMember !== undefined ? hex(a.codeMember, 3) : '-'} snd=${a.soundMember !== undefined ? hex(a.soundMember, 3) : '-'}`);
    }
    break;
  }
  case 'extract': {
    const { img, hed } = openGame(args[0]);
    fs.writeFileSync(args[2], readMember(img, hed, parseInt(args[1])));
    break;
  }
  case 'new': {
    const [dir, cue, name] = args;
    const fp = fingerprint(binFromCue(cue));
    Project.create(dir, name ?? path.basename(dir, '.aeproj'), cue, fp);
    console.log(`Created project ${dir}`);
    break;
  }
  case 'build': {
    const r = build(Project.open(args[0]), { log: console.log });
    console.log(r.cue);
    break;
  }
  default:
    console.log('usage: aee info|areas|extract|new|build …');
    process.exit(cmd ? 1 : 0);
}
