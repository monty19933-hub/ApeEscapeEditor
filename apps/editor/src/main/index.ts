import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { ITEM_TYPES, Project, build, decodePng, encodePng, recordRgba } from '@aee/core';
import { GameSession } from './session';
import type { LandEdit, BuildOutcome, LevelEdit, LookEdit, MenuCommand, ModelId, ProjectInfo } from '@shared/api';

let win: BrowserWindow | null = null;
let session: GameSession | null = null;
let project: Project | null = null;

const isMac = process.platform === 'darwin';
/** What the system calls its file window. */
const fileWindow = isMac ? 'Finder' : process.platform === 'win32' ? 'Explorer' : 'File Manager';
const WEBSITE = 'https://github.com/monty19933-hub/ApeEscapeEditor';

/** True for scripted UI checks, which must not touch the user's settings. */
const automated = !!(process.env.AEE_SNAPSHOT || process.env.AEE_PROJECT);

interface Config { lastGame?: string; lastProject?: string; emulator?: string }
const configFile = () => path.join(app.getPath('userData'), 'editor-config.json');
function readConfig(): Config {
  // Started from the source code, the editor keeps its settings under another name: a first start of the app takes them over.
  for (const file of [configFile(), path.join(app.getPath('appData'), '@aee/editor/editor-config.json')]) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      // Not there, or unreadable.
    }
  }
  return {};
}
function writeConfig(c: Config) {
  if (automated) return;
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify({ ...readConfig(), ...c }, null, 2));
}

const projectsDir = () => path.join(app.getPath('documents'), 'Ape Escape Editor');
const isProject = (dir: string) => fs.existsSync(path.join(dir, 'project.json'));

/** Open a project for the given game; its image may have moved since the project was made. */
function openProjectAt(dir: string, game: GameSession): Project {
  const p = Project.open(dir);
  const { sha1, cuePath, binPath } = game.summary().info;
  if (p.meta.source.sha1 !== sha1) throw new Error(`The project "${p.meta.name}" belongs to a different game image.`);
  p.relocateSource(cuePath, binPath);
  return p;
}

function createProjectAt(dir: string, game: GameSession): Project {
  return Project.create(dir, path.basename(dir, '.aeproj'), game.summary().info.cuePath, game.source);
}

/** The project to start in: the last one used, or "My Mod" (AEE_PROJECT overrides for automated runs). */
function startupProject(game: GameSession): Project {
  const forced = process.env.AEE_PROJECT;
  if (forced) return isProject(forced) ? openProjectAt(forced, game) : createProjectAt(forced, game);
  const last = readConfig().lastProject;
  if (last && isProject(last)) {
    try {
      return openProjectAt(last, game);
    } catch {
      // Unreadable, or for another game image: fall back to the default project.
    }
  }
  const dir = path.join(projectsDir(), 'My Mod.aeproj');
  return isProject(dir) ? openProjectAt(dir, game) : createProjectAt(dir, game);
}

const projectInfo = (): ProjectInfo | null =>
  project ? { name: project.meta.name, dir: project.dir, edits: project.edits(), textures: project.textureOverrides().length } : null;

function useProject(p: Project): ProjectInfo {
  project = p;
  writeConfig({ lastProject: p.dir });
  return projectInfo()!;
}

function send(cmd: MenuCommand) {
  win?.webContents.send('menu', cmd);
}

function buildMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Project…', accelerator: 'CmdOrCtrl+N', click: () => send('new-project') },
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: () => send('open-project') },
        { label: `Show Project in ${fileWindow}`, click: () => { if (project) shell.showItemInFolder(project.dir); } },
        { type: 'separator' },
        { label: 'Open Game Image…', accelerator: 'Shift+CmdOrCtrl+O', click: () => send('open-game') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => send('redo') },
        { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', click: () => send('duplicate') },
        // Plain keys are handled by the window, which knows when you are typing in a field.
        { label: isMac ? 'Delete (⌫)' : 'Delete (Del)', click: () => send('delete') },
      ],
    },
    {
      label: 'Add',
      submenu: [
        { label: 'Monkey', click: () => send('add:monkey') },
        { label: 'Hint Robot', click: () => send('add:hint') },
        { type: 'separator' },
        ...ITEM_TYPES.map((t): Electron.MenuItemConstructorOptions => ({ label: t.name, click: () => send(`add:item:${t.id}`) })),
        { type: 'separator' },
        { label: 'Bar to Hang From', click: () => send('add:bar') },
        { type: 'separator' },
        { label: 'Solid Box', click: () => send('add:box:solid') },
        { label: 'Slippery Box', click: () => send('add:box:slippery') },
        { label: 'Damage Box', click: () => send('add:box:damage') },
      ],
    },
    { label: 'Level', submenu: [{ label: 'Create Fresh Level…', click: () => send('fresh-level') }, { label: 'Level Order…', click: () => send('level-order') }, { type: 'separator' }, { label: 'Random Level…', click: () => send('random-level') }, { label: 'Random Game…', click: () => send('random-game') }, { type: 'separator' }, { label: 'Randomizer…', click: () => send('randomizer') }] },
    {
      label: 'View',
      submenu: [
        { label: 'Focus Selection (F)', click: () => send('focus') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Build',
      submenu: [
        { label: 'Build Game', accelerator: 'CmdOrCtrl+B', click: () => send('build') },
        { label: 'Build && Play', accelerator: 'CmdOrCtrl+R', click: () => send('build-and-play') },
        { type: 'separator' },
        { label: 'Choose Emulator…', click: () => { void chooseEmulator(); } },
      ],
    },
    {
      label: 'Tools',
      submenu: [{ label: 'Advanced Mode', type: 'checkbox', click: (item) => send(item.checked ? 'advanced-on' : 'advanced-off') }],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'About Ape Escape Editor', click: about },
        { label: 'How to Make a Level', click: () => shell.openExternal(`${WEBSITE}/blob/main/docs/tutorial/README.md`) },
        { label: 'Newer Versions', click: () => shell.openExternal(`${WEBSITE}/releases`) },
        { label: 'Technical Documentation', click: () => shell.openExternal(`${WEBSITE}/tree/main/docs`) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function about() {
  const opts: Electron.MessageBoxOptions = {
    type: 'info', title: 'About', message: `Ape Escape Editor ${app.getVersion()}`,
    detail: 'A visual level editor for Ape Escape (PlayStation, USA).\n\nYou need your own copy of the game. The original disc image is only ever read; every build is a separate copy.',
  };
  if (win) dialog.showMessageBox(win, opts);
  else dialog.showMessageBox(opts);
}

function createWindow() {
  buildMenu(); // a new window starts with Advanced Mode off, so the menu's tick must match
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#14182b',
    title: 'Ape Escape Editor',
    show: !automated,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    icon: isMac ? undefined : path.join(app.getAppPath(), 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: !automated,
    },
  });
  if (automated) win.showInactive(); // scripted runs must not take the keyboard away from the user
  win.on('closed', () => { win = null; });
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(path.join(__dirname, '../renderer/index.html'));

  // Automated UI checks: AEE_SNAPSHOT=<png> [AEE_SNAPSHOT_DELAY=ms] [AEE_SNAPSHOT_JS=<script>]
  // runs an optional script in the renderer, captures the window, then quits.
  const snap = process.env.AEE_SNAPSHOT;
  if (snap) {
    win.webContents.once('did-finish-load', async () => {
      const delay = Number(process.env.AEE_SNAPSHOT_DELAY ?? 2500);
      await new Promise((r) => setTimeout(r, delay));
      if (process.env.AEE_SNAPSHOT_JS) {
        await win!.webContents.executeJavaScript(process.env.AEE_SNAPSHOT_JS);
        await new Promise((r) => setTimeout(r, delay));
      }
      const img = await win!.webContents.capturePage();
      fs.writeFileSync(snap, img.toPNG());
      if (process.env.AEE_SNAPSHOT_TEXT) fs.writeFileSync(process.env.AEE_SNAPSHOT_TEXT, await win!.webContents.executeJavaScript('document.body.innerText'));
      app.quit();
    });
  }
}

ipcMain.handle('open-game-dialog', async () => {
  const r = await dialog.showOpenDialog(win!, {
    title: 'Open your Ape Escape game image',
    properties: ['openFile'],
    filters: [{ name: 'PlayStation disc image', extensions: ['cue'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('last-game', () => {
  const g = process.env.AEE_OPEN ?? readConfig().lastGame;
  return g && fs.existsSync(g) ? g : null;
});

ipcMain.handle('load-game', async (_e, cuePath: string) => {
  // Only let go of the open game once the new one (and its project) has opened.
  const next = await GameSession.open(cuePath, (label, f) => win?.webContents.send('progress', label, f));
  let p: Project;
  try {
    p = startupProject(next);
  } catch (e) {
    next.close();
    throw e;
  }
  session?.close();
  session = next;
  session.textureOverrides = (member) => (project?.textureOverrides() ?? [])
    .filter((o) => member === undefined || o.member === member)
    .map((o) => ({ member: o.member, record: o.record, png: new Uint8Array(fs.readFileSync(path.join(project!.dir, o.png))) }));
  useProject(p);
  writeConfig({ lastGame: cuePath });
  return session.summary();
});

ipcMain.handle('load-area', (_e, areaId: number, land?: LandEdit, colours?: string) => {
  if (!session) throw new Error('No game is open');
  return session.loadArea(areaId, land, colours);
});

ipcMain.handle('project', projectInfo);

ipcMain.handle('new-project', async (): Promise<ProjectInfo | null> => {
  if (!session) throw new Error('Open your game image first.');
  fs.mkdirSync(projectsDir(), { recursive: true });
  const r = await dialog.showSaveDialog(win!, {
    title: 'New Project', buttonLabel: 'Create', nameFieldLabel: 'Project name:',
    defaultPath: path.join(projectsDir(), 'New Mod.aeproj'), filters: [{ name: 'Ape Escape Editor project', extensions: ['aeproj'] }],
  });
  if (r.canceled || !r.filePath) return null;
  const dir = r.filePath.endsWith('.aeproj') ? r.filePath : `${r.filePath}.aeproj`;
  // Never replace anything, even if the dialog offered to.
  if (fs.existsSync(dir)) throw new Error(`There is already something called "${path.basename(dir)}" there. Pick another name, or open it with File → Open Project.`);
  return useProject(createProjectAt(dir, session));
});

ipcMain.handle('open-project', async (): Promise<ProjectInfo | null> => {
  if (!session) throw new Error('Open your game image first.');
  const r = await dialog.showOpenDialog(win!, {
    title: 'Open Project', message: 'Choose a project folder (its name ends in .aeproj)', defaultPath: projectsDir(), properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  if (!isProject(r.filePaths[0])) throw new Error('That folder is not an Ape Escape Editor project.');
  return useProject(openProjectAt(r.filePaths[0], session));
});

ipcMain.handle('fresh-level', (_e, areaId: number, id: string) => {
  if (!session) throw new Error('No game is open');
  return session.freshLevel(areaId, id);
});

ipcMain.handle('randomize', (_e, code: string, areas: number[], order: boolean) => {
  if (!session) throw new Error('No game is open');
  return session.randomize(code, areas, order, (label, fraction) => win?.webContents.send('progress', label, fraction));
});

ipcMain.handle('land-rooms', () => {
  if (!session) throw new Error('No game is open');
  return session.landRooms();
});

ipcMain.handle('colour-rooms', () => {
  if (!session) throw new Error('No game is open');
  return session.colourRooms();
});

ipcMain.handle('style-colours', () => {
  if (!session) throw new Error('No game is open');
  return session.styleColours();
});

let stopLand = false;
ipcMain.on('stop-land', () => { stopLand = true; });
ipcMain.handle('random-land', (_e, code: string, areas: number[], order: boolean) => {
  if (!session) throw new Error('No game is open');
  stopLand = false;
  return session.randomLand(code, areas, (label, fraction) => win?.webContents.send('progress', label, fraction), () => stopLand);
});

ipcMain.handle('ground-preview', (_e, areaId: number, flatten?: number, ground?: LookEdit['ground']) => {
  if (!session) throw new Error('No game is open');
  return session.groundPreview(areaId, flatten, ground);
});

ipcMain.handle('sky-preview', (_e, areaId: number) => {
  if (!session) throw new Error('No game is open');
  return session.skyPreview(areaId);
});

ipcMain.handle('room-assets', (_e, from: number) => {
  if (!session) throw new Error('No game is open');
  return session.roomAssets(from);
});

ipcMain.handle('visitors', (_e, areaId: number, land?: LandEdit) => {
  if (!session) throw new Error('No game is open');
  return session.visitors(areaId, land);
});

ipcMain.handle('room-usage', (_e, areaId: number, edits: LevelEdit[]) => {
  if (!session) throw new Error('No game is open');
  return session.roomUsage(areaId, edits);
});

ipcMain.handle('preview-collision', (_e, areaId: number, edits: LevelEdit[]) => {
  if (!session) throw new Error('No game is open');
  return session.previewCollision(areaId, edits);
});

ipcMain.handle('scene-piece', (_e, areaId: number, instance: number) => {
  if (!session) throw new Error('No game is open');
  return session.scenePiece(areaId, instance);
});

ipcMain.handle('object-model', (_e, areaId: number, model: ModelId) => {
  if (!session) throw new Error('No game is open');
  return session.objectModel(areaId, model);
});

ipcMain.handle('list-textures', (_e, areaId: number) => {
  if (!session) throw new Error('No game is open');
  return session.listTextures(areaId);
});

function packMember(areaId: number): number {
  const pack = session?.packRecords(areaId);
  if (!pack) throw new Error('This room has no texture pack.');
  return pack.member;
}

ipcMain.handle('export-texture', async (_e, areaId: number, index: number): Promise<BuildOutcome> => {
  try {
    const pack = session!.packRecords(areaId)!;
    const r = pack.records[index];
    const { w, h, rgba } = recordRgba(r);
    const res = await dialog.showSaveDialog(win!, { title: 'Export texture as PNG', defaultPath: `texture-${index + 1}.png`, filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (res.canceled || !res.filePath) return { ok: false, cancelled: true, message: 'Export cancelled.' };
    fs.writeFileSync(res.filePath, encodePng(w, h, rgba));
    return { ok: true, message: `Saved ${path.basename(res.filePath)} (${w}×${h}).` };
  } catch (e) {
    return { ok: false, message: 'Could not export the texture.', details: (e as Error).message };
  }
});

ipcMain.handle('replace-texture', async (_e, areaId: number, index: number): Promise<BuildOutcome> => {
  try {
    if (!project) return { ok: false, message: 'No project is open.' };
    const member = packMember(areaId);
    const r = session!.packRecords(areaId)!.records[index];
    const { w, h } = recordRgba(r);
    const chosen = process.env.AEE_TEST_PNG ?? (await (async () => {
      const res = await dialog.showOpenDialog(win!, { title: `Choose a ${w}×${h} PNG`, properties: ['openFile'], filters: [{ name: 'PNG image', extensions: ['png'] }] });
      return res.canceled ? null : res.filePaths[0];
    })());
    if (!chosen) return { ok: false, cancelled: true, message: 'Replace cancelled.' };
    const png = new Uint8Array(fs.readFileSync(chosen));
    const img = decodePng(png);
    if (img.width !== w || img.height !== h) return { ok: false, message: `That image is ${img.width}×${img.height}; this texture needs ${w}×${h}.` };
    project.setTextureOverride(member, index, png);
    const n = (r.pmode & 3) === 0 ? 16 : 256;
    const note = (r.pmode & 3) === 2 ? '' : ` It was reduced to ${n} colours.`;
    return { ok: true, message: `Texture ${index + 1} replaced.${note}` };
  } catch (e) {
    return { ok: false, message: 'Could not replace the texture.', details: (e as Error).message };
  }
});

ipcMain.handle('revert-texture', (_e, areaId: number, index: number): BuildOutcome => {
  if (!project) return { ok: false, message: 'No project is open.' };
  project.removeTextureOverride(packMember(areaId), index);
  return { ok: true, message: `Texture ${index + 1} restored to the original.` };
});

function saveEdits(dir: string, edits: LevelEdit[]) {
  if (!project || project.dir !== dir) throw new Error('That project is no longer open.');
  project.setEdits(edits);
}

ipcMain.handle('save-edits', (_e, dir: string, edits: LevelEdit[]) => saveEdits(dir, edits));

ipcMain.on('save-edits-now', (e, dir: string, edits: LevelEdit[]) => {
  try {
    saveEdits(dir, edits);
    e.returnValue = null;
  } catch (err) {
    e.returnValue = (err as Error).message; // always answer: the window is waiting for it
  }
});

ipcMain.handle('build', async (): Promise<BuildOutcome> => {
  if (!project) return { ok: false, message: 'No project is open.' };
  try {
    const r = build(project, { log: (msg) => win?.webContents.send('progress', msg, 0.5) });
    const n = r.manifest.members.length;
    const what = n ? `Built with ${n} changed game file${n === 1 ? '' : 's'}.` : 'Built. The project has no changes yet, so this is a copy of the original game.';
    return { ok: true, cue: r.cue, message: what, details: JSON.stringify(r.manifest, null, 2) };
  } catch (e) {
    return { ok: false, message: `Could not build the game. ${(e as Error).message}`, details: 'Your project and the previous build are unchanged.' };
  }
});

/** The program inside what somebody picked: on a Mac that is an app folder. */
function emulatorProgram(chosen: string): string | null {
  if (!isMac || !chosen.endsWith('.app')) return fs.existsSync(chosen) ? chosen : null;
  const dir = path.join(chosen, 'Contents/MacOS'), name = path.basename(chosen, '.app');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir), file = files.find((f) => f === name) ?? files[0];
  return file ? path.join(dir, file) : null;
}

/** The emulator chosen before, or DuckStation where it is usually found. */
function findEmulator(): string | null {
  const { emulator } = readConfig(), chosen = emulator && emulatorProgram(emulator);
  if (chosen) return chosen;
  const home = app.getPath('home'), env = process.env;
  const places = isMac
    ? ['/Applications', path.join(home, 'Applications')].map((d) => path.join(d, 'DuckStation.app/Contents/MacOS/DuckStation'))
    : process.platform === 'win32'
      ? [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, home, path.join(home, 'Documents'), app.getPath('downloads'), app.getPath('desktop')]
        .flatMap((d) => (d ? ['DuckStation', 'duckstation', 'duckstation-windows-x64-release'].map((n) => path.join(d, n, 'duckstation-qt-x64-ReleaseLTCG.exe')) : []))
      : [];
  return places.find((f) => fs.existsSync(f)) ?? null;
}

async function chooseEmulator(): Promise<string | null> {
  if (!win) return null;
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose your PlayStation emulator', message: 'Choose your PlayStation emulator, for example DuckStation', buttonLabel: 'Use This', properties: ['openFile'],
    defaultPath: isMac ? '/Applications' : undefined,
    filters: isMac ? [{ name: 'Applications', extensions: ['app'] }] : process.platform === 'win32' ? [{ name: 'Programs', extensions: ['exe'] }] : [],
  });
  const program = r.canceled || !r.filePaths[0] ? null : emulatorProgram(r.filePaths[0]);
  if (program) writeConfig({ emulator: r.filePaths[0] });
  return program;
}

ipcMain.handle('play', async (_e, cue: string): Promise<BuildOutcome> => {
  const exe = findEmulator() ?? (await chooseEmulator());
  if (!exe) return { ok: true, cue, message: 'Built. No emulator is chosen, so open the game\'s .cue file in your emulator yourself, or pick one with Build → Choose Emulator.' };
  const name = path.basename(exe).replace(/\.(exe|AppImage)$/i, '');
  return new Promise((done) => {
    const p = spawn(exe, [cue], { detached: true, stdio: 'ignore' });
    p.once('error', (e) => done({ ok: false, message: `${name} could not be started. Pick another emulator with Build → Choose Emulator.`, details: e.message }));
    p.once('spawn', () => { p.unref(); done({ ok: true, message: `Starting ${/^duckstation/i.test(name) ? 'DuckStation' : name}…` }); });
  });
});

ipcMain.handle('reveal', (_e, file: string) => {
  // Only things inside the open project can be shown.
  if (project && path.resolve(file).startsWith(project.dir + path.sep)) shell.showItemInFolder(file);
});

if (automated && process.platform === 'darwin') app.setActivationPolicy('accessory');
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // On macOS the app stays open and a new window may load a game again.
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  session?.close();
  session = null;
});
