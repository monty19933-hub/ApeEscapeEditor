/**
 * Works with the finished program in dist/, as a player does: opens a disc, moves something, adds something, undoes, builds,
 * closes the program, opens it again, builds and starts the emulator, and looks at the disc that came out. The disc is one made from nothing
 * (packages/core/test/homemade.ts), so this also runs where there is no game: on GitHub's Mac and Windows machines.
 *
 *     npm -w @aee/editor run package && npm run test:package
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { BinImage } from '../../../packages/core/src/disc/image.js';
import { parseLevel } from '../../../packages/core/src/formats/level.js';
import { Hed, readMember } from '../../../packages/core/src/game/archive.js';
import { sha1File } from '../../../packages/core/src/game/fingerprint.js';
import { LEVEL_MEMBER, ROOMS, homemadeDisc } from '../../../packages/core/test/homemade.js';

const dist = path.resolve(import.meta.dirname, '../../../dist');
const folder = path.join(dist, fs.readdirSync(dist).filter((f) => f.startsWith('ApeEscapeEditor-V') && !f.endsWith('.zip')).sort().at(-1)!);
const program = process.platform === 'darwin' ? path.join(folder, 'Ape Escape Editor.app/Contents/MacOS/Ape Escape Editor') : path.join(folder, 'Ape Escape Editor.exe');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aee-package-')), home = path.join(tmp, 'Spiele für Jörg');
fs.mkdirSync(home);
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }));
const disc = homemadeDisc(home), sha1 = sha1File(disc.bin), project = path.join(home, 'Mein Spiel.aeproj');

// The emulator chosen in the settings is a tiny program that writes down what it was given to play.
const settings = path.join(tmp, 'settings'), given = path.join(tmp, 'given.txt');
fs.mkdirSync(settings);
fs.writeFileSync(path.join(settings, 'editor-config.json'), JSON.stringify({ emulator: standIn() }));
function standIn(): string {
  if (process.platform !== 'win32') {
    const file = path.join(tmp, 'Emulator');
    fs.writeFileSync(file, `#!/bin/sh\nprintf %s "$1" > '${given}'\n`, { mode: 0o755 });
    return file;
  }
  const file = path.join(tmp, 'Emulator.exe'), source = path.join(tmp, 'Emulator.cs');
  fs.writeFileSync(source, `class E { static void Main(string[] a) { System.IO.File.WriteAllText(@"${given}", a[0]); } }`);
  const r = spawnSync(path.join(process.env.SystemRoot!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', `/out:${file}`, source], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`no stand-in for the emulator: ${r.error ?? r.stdout}`);
  return file;
}

/** Starts the program, runs a script in its window, and gives back what the script returned. */
function operate(name: string, script: string): Record<string, unknown> {
  const said = path.join(tmp, `${name}.txt`), picture = path.join(dist, `${name}.png`);
  // The answer goes through the page's text, which the program writes down before it quits.
  const js = `(async()=>{const S=()=>window.__editor.getState(),wait=(ms)=>new Promise(r=>setTimeout(r,ms));
    const until=async(what,f)=>{for(let i=0;i<300;i++){if(f())return;await wait(100)}throw new Error('waited in vain for '+what+': '+document.body.innerText.slice(0,300))};
    const press=(label)=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes(label));if(!b)throw new Error('no button '+label);b.click()};
    let out;try{await until('the disc',()=>S().game&&S().project);window.confirm=()=>true;await S().selectArea(${ROOMS[0]});await until('the room',()=>S().scene?.areaId===${ROOMS[0]});out=await(async()=>{${script}})()}
    catch(e){out={error:String(e.message)}}
    const p=document.createElement('p');p.style.cssText='position:fixed;bottom:0;font-size:1px';p.textContent='ANSWER'+JSON.stringify(out)+'REWSNA';document.body.append(p)})()`;
  const r = spawnSync(program, [`--user-data-dir=${settings}`], {
    env: { ...process.env, AEE_OPEN: disc.cue, AEE_PROJECT: project, AEE_TEST_DISC: sha1, AEE_SNAPSHOT: picture, AEE_SNAPSHOT_TEXT: said, AEE_SNAPSHOT_DELAY: '1500', AEE_SNAPSHOT_JS: js },
    timeout: 120_000, encoding: 'utf8',
  });
  const text = fs.existsSync(said) ? fs.readFileSync(said, 'utf8') : '', answer = /ANSWER(.*)REWSNA/s.exec(text);
  if (!answer) throw new Error(`no answer (exit ${r.status}, ${r.error ?? 'no error'}): ${text.slice(0, 400)} ${`${r.stdout}${r.stderr}`.slice(0, 2000)}`);
  return JSON.parse(answer[1]) as Record<string, unknown>;
}

const items = (bin: string) => {
  const img = new BinImage(bin);
  try {
    return parseLevel(readMember(img, Hed.read(img), LEVEL_MEMBER)).items.map((i) => i.pos);
  } finally {
    img.close();
  }
};
const built = path.join(project, 'build/latest/Ape Escape (Modified).bin');

it('opens a disc, changes a room, undoes, saves and builds', { timeout: 150_000 }, () => {
  const r = operate('package-build', `
    const m=S().scene.markers.filter(m=>m.kind==='item');
    S().moveMarker(m[1],[256,-128,-256]);S().moveMarker(m[2],[512,-128,512]);S().undo();S().addItem(3,[-256,-64,-256]);
    await wait(1500);press('Build');await until('the build',()=>S().toast);
    return {things:m.length,built:S().toast.ok,says:S().toast.message,changes:Object.keys(S().edits).length}`);
  expect(r).toMatchObject({ things: 3, built: true, changes: 2 });
  expect(items(built)).toEqual([[-200, -64, 300], [256, -128, -256], [200, -64, 300], [-256, -64, -256]]);
  expect(sha1File(disc.bin)).toBe(sha1);
});

it('finds everything again after a restart, builds once more and starts the emulator', { timeout: 150_000 }, async () => {
  const r = operate('package-again', `
    const before=Object.keys(S().edits).length;S().moveMarker(S().scene.markers.find(m=>m.kind==='item'),[0,-128,0]);
    await wait(1500);press('Build & Play');await until('the emulator',()=>/Starting Emulator/.test(S().toast?.message));
    return {before,built:S().toast.ok,says:S().toast.message}`);
  expect(r).toMatchObject({ before: 2, built: true });
  for (let i = 0; i < 50 && !fs.existsSync(given); i++) await new Promise((done) => setTimeout(done, 100));
  expect(fs.readFileSync(given, 'utf8')).toBe(built.replace(/bin$/, 'cue'));
  expect(items(built)).toEqual([[0, -128, 0], [256, -128, -256], [200, -64, 300], [-256, -64, -256]]);
  expect(items(built.replace('latest', 'previous'))[0]).toEqual([-200, -64, 300]);
});
