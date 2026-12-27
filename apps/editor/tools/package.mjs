/**
 * Puts the built editor and Electron together into an app of its own, for the system this runs on:
 *   node apps/editor/tools/package.mjs [--out <dir>]        (after `npm -w @aee/editor run build`)
 * Makes dist/ApeEscapeEditor-V<version>-osx-arm64/ or …-win-x64/, ready to be zipped.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';

const NAME = 'Ape Escape Editor', ID = 'local.apeescape.editor';
const editor = path.resolve(import.meta.dirname, '..'), root = path.resolve(editor, '../..');
const { version } = JSON.parse(fs.readFileSync(path.join(editor, 'package.json'), 'utf8'));
const mac = process.platform === 'darwin', win = process.platform === 'win32';
if (!mac && !win) throw new Error('Only macOS and Windows packages are made.');

const electron = path.join(path.dirname(createRequire(path.join(editor, 'package.json')).resolve('electron/package.json')), 'dist');
const flag = process.argv.indexOf('--out');
const dist = path.resolve(flag > 0 ? process.argv[flag + 1] : path.join(root, 'dist'));
const folder = path.join(dist, `ApeEscapeEditor-V${version.replace(/\.0$/, '')}-${mac ? `osx-${process.arch}` : `win-${process.arch}`}`);
if (!fs.existsSync(path.join(editor, 'out/main/index.js'))) throw new Error('Build the editor first: npm -w @aee/editor run build');

fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });
const copy = (from, to) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });

let resources;
if (mac) {
  const app = path.join(folder, `${NAME}.app`), contents = path.join(app, 'Contents');
  copy(path.join(electron, 'Electron.app'), app);
  resources = path.join(contents, 'Resources');
  const plist = (file, values) => {
    for (const [key, value] of Object.entries(values)) execFileSync('plutil', ['-replace', key, '-string', value, file]);
  };
  fs.renameSync(path.join(contents, 'MacOS/Electron'), path.join(contents, 'MacOS', NAME));
  copy(path.join(editor, 'build/icon.icns'), path.join(resources, 'icon.icns'));
  fs.rmSync(path.join(resources, 'electron.icns'), { force: true });
  plist(path.join(contents, 'Info.plist'), {
    CFBundleName: NAME, CFBundleDisplayName: NAME, CFBundleExecutable: NAME, CFBundleIdentifier: ID, CFBundleIconFile: 'icon.icns',
    CFBundleShortVersionString: version, CFBundleVersion: version, LSApplicationCategoryType: 'public.app-category.developer-tools',
  });
  // The helpers carry the app's name too: that is what the Activity Monitor shows.
  const frameworks = path.join(contents, 'Frameworks');
  for (const f of fs.readdirSync(frameworks).filter((x) => x.startsWith('Electron Helper'))) {
    const old = f.slice(0, -4), name = old.replace('Electron', NAME), at = path.join(frameworks, `${name}.app`);
    fs.renameSync(path.join(frameworks, f), at);
    fs.renameSync(path.join(at, 'Contents/MacOS', old), path.join(at, 'Contents/MacOS', name));
    const kind = /\((.+)\)/.exec(old)?.[1];
    plist(path.join(at, 'Contents/Info.plist'), { CFBundleName: name, CFBundleDisplayName: name, CFBundleExecutable: name, CFBundleIdentifier: `${ID}.helper${kind ? `.${kind}` : ''}` });
  }
} else {
  copy(electron, folder);
  resources = path.join(folder, 'resources');
  fs.renameSync(path.join(folder, 'electron.exe'), path.join(folder, `${NAME}.exe`));
}

fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
const app = path.join(resources, 'app');
fs.mkdirSync(app);
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'ape-escape-editor', productName: NAME, version, main: 'out/main/index.js' }, null, 2));
copy(path.join(editor, 'out'), path.join(app, 'out'));
copy(path.join(editor, 'build/icon.png'), path.join(app, 'icon.png'));

// Licences of everything that is inside.
for (const [from, to] of [['LICENSE', 'LICENSE.electron.txt'], ['LICENSES.chromium.html', 'LICENSES.chromium.html']]) {
  if (win) fs.rmSync(path.join(folder, from), { force: true });
  fs.copyFileSync(path.join(electron, from), path.join(folder, to));
}
fs.writeFileSync(path.join(folder, 'LICENSES.libraries.txt'), libraries());
fs.copyFileSync(path.join(editor, 'build/READ ME FIRST.txt'), path.join(folder, 'READ ME FIRST.txt'));

// Signed for this computer only ("ad hoc"): Apple Silicon starts nothing without a signature.
if (mac) execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(folder, `${NAME}.app`)], { stdio: 'inherit' });
console.log(folder);

/** The licence texts of the libraries that the editor's own files contain, found from its package.json downwards. */
function libraries() {
  const seen = new Map();
  const visit = (name, from) => {
    let dir = from;
    while (!fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) {
      const up = path.dirname(dir);
      if (up === dir) return;
      dir = up;
    }
    const at = fs.realpathSync(path.join(dir, 'node_modules', name));
    if (seen.has(at)) return;
    const p = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8'));
    const file = fs.readdirSync(at).find((f) => /^(licen[cs]e|copying)/i.test(f));
    seen.set(at, name.startsWith('@aee/') ? '' : `${p.name} ${p.version} (${p.license ?? 'see below'})\n\n${file ? fs.readFileSync(path.join(at, file), 'utf8').trim() : 'No licence file in the package.'}\n`);
    for (const d of Object.keys(p.dependencies ?? {})) visit(d, at);
  };
  for (const d of Object.keys(JSON.parse(fs.readFileSync(path.join(editor, 'package.json'), 'utf8')).dependencies)) visit(d, editor);
  return [...seen.values()].filter(Boolean).sort().join(`\n${'-'.repeat(80)}\n\n`);
}
