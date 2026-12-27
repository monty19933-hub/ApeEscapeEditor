/** Starts the packaged editor in dist/ once, without a game, and checks that its welcome screen comes up. */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const dist = path.resolve(import.meta.dirname, '../../../dist');
const folder = path.join(dist, fs.readdirSync(dist).filter((f) => f.startsWith('ApeEscapeEditor-V') && !f.endsWith('.zip')).sort().at(-1));
const exe = process.platform === 'darwin' ? path.join(folder, 'Ape Escape Editor.app/Contents/MacOS/Ape Escape Editor') : path.join(folder, 'Ape Escape Editor.exe');
const picture = path.join(dist, 'start.png'), said = path.join(dist, 'start.txt');
for (const f of [picture, said]) fs.rmSync(f, { force: true });
const r = spawnSync(exe, [`--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'aee-start-'))}`], {
  env: { ...process.env, AEE_SNAPSHOT: picture, AEE_SNAPSHOT_TEXT: said, AEE_SNAPSHOT_DELAY: '4000' }, timeout: 90_000, encoding: 'utf8',
});
if (r.stdout || r.stderr) console.log(`${r.stdout}${r.stderr}`.slice(0, 4000));
const text = fs.existsSync(said) ? fs.readFileSync(said, 'utf8') : '';
if (r.status !== 0 || !text.includes('Ape Escape') || !fs.existsSync(picture)) {
  console.error(`The packaged editor did not start properly (exit ${r.status}, ${r.error ?? 'no error'}). On screen: ${text.slice(0, 300)}`);
  process.exit(1);
}
console.log(`Started: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
