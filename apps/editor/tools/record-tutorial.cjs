/**
 * Builds the tutorial level "Monkey Mesa" in the real editor, with real mouse and keyboard
 * events, and records it:
 *
 *   npm -w @aee/editor run build && npm -w @aee/editor run record:tutorial
 *
 * Writes the project (projects/MonkeyMesa.aeproj), pictures for the guide
 * (docs/tutorial/images) and the frames of the video (<OUT>/frames + frames.txt for ffmpeg).
 *   OUT=<dir>   where the frames go (default: a temporary folder)
 *   PACE=0.2    speed up all pauses for a trial run      BUILD=0   do not build at the end
 */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '../../..');
const out = process.env.OUT ?? path.join(os.tmpdir(), 'aee-tutorial');
const images = path.join(root, 'docs/tutorial/images');
const projectDir = path.join(root, 'projects/MonkeyMesa.aeproj');
const PACE = Number(process.env.PACE ?? 1);
process.env.AEE_PROJECT = projectDir;
process.env.AEE_OPEN ??= path.join(root, 'Ape Escape (USA)/Ape Escape (USA)/Ape Escape (USA).cue');
/** What the project looked like when this script had finished it. */
const marker = path.join(projectDir, '.made-by-tutorial');
const editsHash = () => createHash('sha1').update(fs.readFileSync(path.join(projectDir, 'edits.json'))).digest('hex');
if (fs.existsSync(projectDir)) {
  // Only ever replaces what an earlier run made, and only while nobody has changed it since.
  const made = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
  if (made !== 'unfinished' && made !== editsHash()) {
    console.error(`${projectDir} has been changed since it was made. Rename it to keep it, or delete it, then run this again.`);
    process.exit(1);
  }
  fs.rmSync(projectDir, { recursive: true });
}
fs.rmSync(path.join(out, 'frames'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'frames'), { recursive: true });
fs.mkdirSync(images, { recursive: true });
app.setPath('userData', path.join(out, 'user-data'));

/** @type {Electron.BrowserWindow} */ let win;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (ms) => sleep(ms * PACE);
const js = (code) => win.webContents.executeJavaScript(`(async()=>{const S=()=>window.__editor.getState();const T=window.__tutorial;${code}})()`);
async function until(what, code, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await js(`return !!(${code})`)) return; await sleep(50); }
  throw new Error(`Timed out waiting for: ${what}`);
}

// ---- Recording ----------------------------------------------------------------------------
const frames = [];
/** Playback speed of what is recorded from now on (repeated steps go faster). */
let rate = 1;
function startRecording() {
  const d = win.webContents.debugger;
  d.on('message', (_e, method, p) => {
    if (method !== 'Page.screencastFrame') return;
    d.sendCommand('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    // At most 30 pictures a second: a newer one within that time takes the place of the last.
    const t = p.metadata.timestamp;
    if (!frames.length || t - frames.at(-1).t >= 0.033) frames.push({ file: `${String(frames.length).padStart(5, '0')}.jpg`, t, rate });
    const { file } = frames.at(-1);
    fs.writeFileSync(path.join(out, 'frames', file), Buffer.from(p.data, 'base64'));
  });
  return d.sendCommand('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1600, maxHeight: 1000 });
}
function writeFrameList() {
  // Waiting for the computer is not interesting: no still picture stays longer than this.
  const LONGEST = 2.6;
  const lines = frames.map((f, i) => {
    const next = frames[i + 1]?.t ?? f.t + 2;
    return `file 'frames/${f.file}'\nduration ${Math.min(LONGEST, Math.max(0.01, next - f.t) / f.rate).toFixed(3)}`;
  });
  if (frames.length) lines.push(`file 'frames/${frames.at(-1).file}'`);
  fs.writeFileSync(path.join(out, 'frames.txt'), `${lines.join('\n')}\n`);
}

// ---- Mouse, keyboard, captions --------------------------------------------------------------
const mouse = { x: 900, y: 420 };
const send = (e) => win.webContents.sendInputEvent(e);
async function installOverlay() {
  await js(`
    const layer=document.createElement('div');layer.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:9999';
    layer.innerHTML='<div id="t-cap" style="position:absolute;top:112px;left:50%;transform:translateX(-50%);background:#ffd23f;color:#2a1d00;font:800 19px var(--font);padding:9px 20px;border-radius:22px;box-shadow:0 5px 0 #0006;opacity:0;transition:opacity .25s;white-space:nowrap"></div>'
      +'<div id="t-ring" style="position:absolute;width:34px;height:34px;margin:-17px;border-radius:50%;border:3px solid #ffd23f;opacity:0"></div>'
      +'<svg id="t-cur" width="26" height="30" viewBox="0 0 26 30" style="position:absolute;left:0;top:0;filter:drop-shadow(0 2px 2px #000a)"><path d="M3 2 L3 23 L8.5 18 L12 26.5 L16 24.8 L12.6 16.6 L20 16 Z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    document.body.appendChild(layer);
    const $=(i)=>document.getElementById(i);
    window.confirm=()=>true;
    window.__tutorial={
      at(x,y){$('t-cur').style.transform='translate('+(x-3)+'px,'+(y-2)+'px)'},
      ring(x,y){const r=$('t-ring');r.style.left=x+'px';r.style.top=y+'px';r.animate([{opacity:1,transform:'scale(.3)'},{opacity:0,transform:'scale(1.25)'}],{duration:420})},
      say(t){const c=$('t-cap');c.textContent=t;c.style.opacity=t?1:0},
      overlay(on){layer.style.visibility=on?'visible':'hidden'},
      find(what){const f=typeof what==='string'?document.querySelector(what):[...document.querySelectorAll(what.in)].find(e=>e.textContent.replace(/^[^A-Za-z0-9+]+/,'').startsWith(what.text)&&!e.disabled);return f},
    };T;window.__tutorial.at(${mouse.x},${mouse.y});`);
}
async function moveTo(x, y, held) {
  const x0 = mouse.x, y0 = mouse.y, far = Math.hypot(x - x0, y - y0);
  const n = Math.max(held ? 6 : 2, Math.round((8 + far / (held ? 25 : 45)) * Math.max(PACE, 0.3)));
  for (let i = 1; i <= n; i++) {
    const k = i / n, e = k * k * (3 - 2 * k);
    mouse.x = Math.round(x0 + (x - x0) * e); mouse.y = Math.round(y0 + (y - y0) * e);
    send({ type: 'mouseMove', x: mouse.x, y: mouse.y, ...(held ? { button: 'left', modifiers: ['leftButtonDown', ...held] } : {}) });
    win.webContents.executeJavaScript(`window.__tutorial.at(${mouse.x},${mouse.y})`);
    await sleep(16);
  }
}
async function clickAt(x, y, modifiers = []) {
  await moveTo(Math.round(x), Math.round(y));
  await pause(120);
  js(`T.ring(${mouse.x},${mouse.y})`);
  send({ type: 'mouseDown', x: mouse.x, y: mouse.y, button: 'left', clickCount: 1, modifiers });
  send({ type: 'mouseUp', x: mouse.x, y: mouse.y, button: 'left', clickCount: 1, modifiers });
  await sleep(120);
  await pause(160);
}
const q = (what) => (typeof what === 'string' ? JSON.stringify(what) : JSON.stringify(what));
async function where(what) {
  await until(`${q(what)} on screen`, `T.find(${q(what)})`, 5000);
  await js(`T.find(${q(what)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
  await sleep(80);
  return js(`const r=T.find(${q(what)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}`);
}
async function clickOn(what) { const p = await where(what); await clickAt(p.x, p.y); }
/** Drop-down lists open a window of the system's own, so choose directly. */
async function choose(label, value) {
  const p = await where(label);
  await moveTo(p.x, p.y);
  await pause(250);
  await js(`T.ring(${mouse.x},${mouse.y});const el=T.find(${q(label)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('change',{bubbles:true}))`);
  await pause(450);
}
async function type(text) {
  for (const ch of text) {
    if (ch === '\n') { send({ type: 'keyDown', keyCode: 'Return' }); send({ type: 'char', keyCode: '\r' }); send({ type: 'keyUp', keyCode: 'Return' }); } else send({ type: 'char', keyCode: ch });
    await sleep(Math.max(6, 26 * PACE));
  }
}
async function fill(label, text) {
  await clickOn(`[aria-label="${label}"]`);
  await js(`document.activeElement.select()`);
  await sleep(60);
  await type(text);
  await pause(250);
  await js(`document.activeElement.blur()`);
  await pause(250);
}
/** Turn the view smoothly, as with dragging. */
async function look(from, at, ms = 900) {
  const a = await js('return window.__viewport.view()');
  const n = Math.max(2, Math.round((ms * Math.max(PACE, 0.25)) / 30));
  for (let i = 1; i <= n; i++) {
    const k = i / n, e = k * k * (3 - 2 * k), mix = (p, r) => p.map((v, j) => v + (r[j] - v) * e);
    await js(`window.__viewport.look(${JSON.stringify(mix(a.from, from))},${JSON.stringify(mix(a.at, at))})`);
    await sleep(22);
  }
  await pause(200);
}
/** Click a spot in the level (game coordinates; heights count downwards). */
async function spot(p, more = false) {
  const before = await js('return Object.keys(S().edits).length');
  const s = await js(`return window.__viewport.project(${JSON.stringify(p)})`);
  await clickAt(s.x, s.y, more ? ['shift'] : []);
  // Clicks go to whatever is in front: make sure that it was the spot that was meant.
  const e = await js('return {n:Object.keys(S().edits).length,last:Object.values(S().edits).filter(e=>e.type==="add").at(-1)}');
  const at = e.last?.kind === 'monkey' ? p : e.last?.pos; // monkeys go to the nearest path point
  if (e.n <= before || !at || Math.abs(at[0] - p[0]) > 260 || Math.abs(at[2] - p[2]) > 260) throw new Error(`Placed at ${at} instead of ${p}`);
}
/** Press the left button at one point of the screen and let go at another. */
async function dragMouse(from, to, keys = []) {
  await moveTo(Math.round(from.x), Math.round(from.y));
  await pause(180);
  js(`T.ring(${mouse.x},${mouse.y})`);
  send({ type: 'mouseDown', x: mouse.x, y: mouse.y, button: 'left', clickCount: 1, modifiers: keys });
  await sleep(40);
  await moveTo(Math.round(to.x), Math.round(to.y), keys);
  await sleep(60);
  await pause(220);
  send({ type: 'mouseUp', x: mouse.x, y: mouse.y, button: 'left', clickCount: 1, modifiers: keys });
  await sleep(160);
  await pause(160);
}
const project = (p) => js(`return window.__viewport.project(${JSON.stringify(p)})`);
const chosen = () => js(`const m=window.__markers().find(m=>m.id===S().selection);return m&&{id:m.id,pos:S().markerPos(m),size:m.size}`);
const close = (a, b, d) => !!a && a.every((v, i) => Math.abs(v - b[i]) <= d);
/** Drag a card of the library to a spot in the level. */
async function drop(what, p, off = 1) {
  const before = await js('return Object.keys(S().edits).length');
  await dragMouse(await where(typeof what === 'string' && what[0] !== '.' ? { in: '.asset-card', text: what } : what), await project(p));
  const n = await js('return Object.keys(S().edits).length'), m = await chosen();
  if (n <= before || !m || !close([m.pos[0], 0, m.pos[2]], [p[0], 0, p[2]], off)) throw new Error(`${JSON.stringify(what)} dropped at ${m?.pos} instead of ${p}`);
}
/** Drag what is selected to another place: along the ground, or with Shift straight up. */
async function slide(to) {
  const m = await chosen(), lift = to[0] === m.pos[0] && to[2] === m.pos[2];
  // Somewhere on it, as near to its middle as possible, and not on a handle of a box.
  const s = await js(`const m=window.__markers().find(m=>m.id===S().selection),p=S().markerPos(m),V=window.__viewport,at=[];
    if(m.size)for(const [i,k] of [[.5,.5],[-.5,.5],[.5,-.5],[-.5,-.5],[.8,0],[-.8,0],[.3,.8],[-.3,.8]])at.push(V.project([p[0]+m.size[0]*i,p[1]-m.size[1],p[2]+m.size[2]*k]));
    else{const c=V.project(p);for(let r=0;r<160;r+=12)for(let a=0;a<12;a++)at.push({x:c.x+r*Math.cos(a*.5236),y:c.y+r*Math.sin(a*.5236)})}
    return at.map(q=>({x:Math.round(q.x),y:Math.round(q.y)})).find(q=>V.thing(q.x,q.y)===m.id)`);
  if (!s) throw new Error(`No place to take hold of ${m.id}`);
  const a = await project(m.pos), b = await project([to[0], lift ? to[1] : m.pos[1], to[2]]);
  await dragMouse(s, { x: s.x + b.x - a.x, y: s.y + b.y - a.y }, lift ? ['shift'] : []);
  const now = await chosen();
  if (now.id !== m.id || !close([now.pos[0], lift ? now.pos[1] : 0, now.pos[2]], [to[0], lift ? to[1] : 0, to[2]], 1)) throw new Error(`${m.id} went to ${now.pos} instead of ${to}`);
}
/** Pull a handle of the selected box (0 = x, 1 = top, 2 = z) until that side is at `to`. */
async function pull(axis, side, to) {
  const m = await chosen(), handle = [m.pos[0], m.pos[1] - (axis === 1 ? m.size[1] : m.size[1] / 2), m.pos[2]];
  if (axis !== 1) handle[axis] += side * m.size[axis];
  const target = [...handle];
  target[axis] = to;
  await dragMouse(await project(handle), await project(target));
  const n = await chosen(), end = axis === 1 ? n.pos[1] - n.size[1] : n.pos[axis] + side * n.size[axis];
  if (Math.abs(end - to) > 1) throw new Error(`Side ${axis}/${side} of the box is at ${end} instead of ${to}`);
}
const say = async (t) => { await js(`T.say(${JSON.stringify(t)})`); await pause(t ? 900 : 0); };
async function still(name) {
  await js('T.overlay(false)');
  await sleep(350);
  await win.webContents.capturePage();
  const img = await win.webContents.capturePage();
  await js('T.overlay(true)');
  fs.writeFileSync(path.join(images, `${name}.jpg`), img.resize({ width: 1500, quality: 'best' }).toJPEG(86));
}
const tab = (text) => clickOn({ in: '.asset-tab', text });
const card = (text) => clickOn({ in: '.asset-card', text });
const button = (text) => clickOn({ in: 'button', text });

// ---- The level ------------------------------------------------------------------------------
const F = -1536; // the ground of Fossil Field
const BLOCK = 272; // height of a stone block
async function level() {
  await say('1 · Pick a level to build in');
  await clickOn({ in: '.stage-name', text: 'Fossil Field' });
  await until('the room', 'S().scene && S().scene.areaId===1');
  await until('the piece pictures', 'S().scene.batches.length>0');
  await pause(900);
  await still('01-open-level');

  await say('2 · Clear it: Create fresh level');
  await button('Create fresh level');
  await until('the fresh level', 'S().isFresh()');
  await pause(1200);
  await still('02-fresh-level');
  await clickOn({ in: '.toast button', text: 'Dismiss' });

  await say('3 · Stone steps: drag pieces into the level');
  await look([-3300, -6400, -1900], [0, F, 2700]);
  await choose('select[title="Grid size"]', '1024');
  await tab('Platforms & Scenery');
  const steps = [[3584, 3], [3072, 2], [2560, 1]]; // far ones first, so nothing is in the way
  for (const [z, high] of steps) for (let h = 0; h < high; h++) await drop('Piece 40', [-256, F - BLOCK * h, z]);
  await pause(500);
  await js('S().select(null)');
  await still('03-steps');

  await say('4 · A big rock: drop it, rotate it, push it into place');
  await look([4300, -5600, -700], [300, F, 3200]);
  await drop('Piece 37', [1536, F, 3584]);
  await pause(300);
  for (let i = 0; i < 3; i++) await button('Rotate');
  await slide([256, F, 3584]);
  await pause(500);
  await still('04-rock');

  await say('5 · Make it firm: collision boxes, pulled to size');
  await choose('select[title="Grid size"]', '256');
  await tab('Collision Boxes');
  await drop('Solid box', [1536, F, 3840]);
  await pull(1, -1, F - 1024);
  await pull(2, -1, 3328);
  await pull(2, 1, 4352);
  await slide([256, F, 3840]);
  await look([-3600, -6000, -300], [-300, F, 3400]);
  await drop('Solid box', [-1536, F, 4096]);
  await pull(1, -1, F - 1024);
  await slide([-256, F, 4096]);
  await pause(500);
  await still('05-boxes');

  await say('6 · Invisible walls, so nobody falls off');
  await look([0, -17500, -5200], [0, F, 300]);
  await choose('select[title="Grid size"]', '1024'); // large things, large steps
  await drop('Solid box', [2048, F, 4608]); // beside the rock, which hides the middle
  await pull(0, -1, -4608);
  await pull(0, 1, 4608);
  await pull(1, -1, F - 2048);
  await say('Duplicate, Rotate: the other three walls');
  await button('Duplicate');
  await slide([0, F, -4608]);
  await button('Duplicate');
  await button('Rotate');
  await slide([4608, F, 0]);
  await button('Duplicate');
  await slide([-4608, F, 0]);
  await pause(300);
  await still('06-walls');
  await js('S().select(null)');

  await say('7 · Palm trees: a trunk, and leaves on top');
  await look([600, -7200, -5600], [0, F, 600]);
  await choose('select[title="Grid size"]', '256');
  await tab('Platforms & Scenery');
  let first = true;
  for (const [x, z] of [[2560, -1536], [-2048, -2304], [2304, 2560], [-2560, 1536]]) {
    await drop('Piece 13', [x, F, z]);
    await clickOn('input[type=checkbox]');
    await drop('Piece 48', [x + 768, F, z]);
    if (first) await say('Shift lifts things straight up');
    await slide([x + 768, -2816, z]);
    await slide([x, -2816, z]);
    if (first) { await pause(500); await still('07-tree'); first = false; rate = 3; await say('Three more of them'); }
  }
  rate = 1;
  await say('Plants: Shift+click places one after the other');
  rate = 2;
  await card('Piece 24');
  for (const [x, z] of [[1792, -2048], [2048, -512], [-1024, -2560], [-1280, 1024], [1536, 1792], [-3072, -512]]) await spot([x, F, z], true);
  await js('S().setPlacing(null)');
  rate = 1;
  await say('A landmark from the original level');
  await drop('Piece 6', [-2304, F, 3840]);
  await clickOn('input[type=checkbox]');
  await pause(600);

  await say('8 · Monkeys, with their own names and clothes');
  await tab('Monkeys & Pickups');
  await look([-900, -2900, -3000], [-1888, F - 100, -1088]);
  await drop('Monkey', [-1888, F, -1088], 260);
  await fill('Name', 'Mossy');
  await fill('About', 'Naps under the palm trees');
  await clickOn('[role=radio]:nth-of-type(2)');
  await pause(500);
  await still('08-monkey');
  await look([2300, -2900, 0], [1312, F - 100, 1856]);
  await drop('Monkey', [1312, F, 1856], 260);
  await fill('Name', 'Rocky');
  await fill('About', 'Guards the stone steps');
  await fill('Monkeys to catch', '3');
  await pause(500);

  await say('9 · A hint robot that says what you want');
  await look([-900, -3300, -4700], [900, F - 300, -1500]);
  await drop('Hint', [1024, F, -2048]);
  await fill('Direction in degrees', '180');
  await clickOn('.hint-text');
  await js('document.activeElement.select()');
  await type('Welcome to Monkey Mesa, Spike!\n\nThis level was made with the level editor.');
  await pause(700);
  await button('+ Page');
  await choose('[aria-label="Who is talking"]', 'natalie');
  await clickOn('.hint-text');
  await type('Press {R1} to jump, and {R1} again to jump higher.\n\nClimb the stone steps!');
  await pause(1500);
  await still('09-hint-robot');
  await js('document.activeElement.blur()');

  await say('10 · A secret tip on top, and a cookie robot');
  await look([-2900, -5600, 300], [-100, F - 500, 3500]);
  await drop('Secret tip', [-256, F - 1040, 4096], 64);
  await fill('Direction in degrees', '180');
  await clickOn('.hint-text');
  await js('document.activeElement.select()');
  await type('You made it to the top!\n\nSneak up on the monkeys. If you run, they hear you coming.');
  await pause(900);
  await still('10-secret-tip');
  await drop('Cookie', [-1536, F, 2816]);
  await fill('Direction in degrees', '180');

  await say('11 · Pickups show the way');
  await card('Energy Chip');
  for (const p of [[-256, F - BLOCK * 3, 3584], [-256, F - BLOCK * 2, 3072], [-256, F - BLOCK, 2560]]) await spot(p, true);
  await js('S().setPlacing(null)');
  await drop('Extra Life', [256, F - 1040, 3840], 64);
  await look([600, -7200, -5600], [0, F, 600]);
  await card('Energy Chip');
  for (const [x, z] of [[1024, -1280], [768, -512], [512, 256], [256, 1024], [0, 1792]]) await spot([x, F, z], true);
  await js('S().setPlacing(null)');
  await pause(400);
  await still('11-pickups');

  await say('12 · Something to fight');
  await tab('Objects');
  await js(`document.querySelector('.asset-card').setAttribute('data-first','1')`);
  await drop('.asset-card[data-first]', [2048, F, 512]);
  await drop('.asset-card[data-first]', [-1280, F, -256]);
  await pause(400);

  await js('S().select(null)');
  await say('Monkey Mesa is ready!');
  await look([300, -4100, -4300], [100, F - 300, 1300], 1600);
  await js(`if(S().layers.boxes)S().toggleLayer('boxes')`);
  await still('12-finished');
  await pause(1200);

  if (process.env.BUILD !== '0') {
    await say('13 · Build');
    await clickOn({ in: 'button', text: 'Build' });
    await until('the build', '!S().building && S().toast', 240000);
    await pause(1500);
    await still('13-built');
    console.log('build:', await js('return S().toast.message'));
  }
}

app.on('browser-window-created', (_e, w) => { win ??= w; });
app.whenReady().then(async () => {
  try {
    await sleep(1200);
    win.webContents.debugger.attach();
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await until('the game to open', 'S().game && S().project');
    fs.writeFileSync(marker, 'unfinished');
    await installOverlay();
    await startRecording();
    await pause(700);
    await level();
    await pause(1500);
    console.log('edits', await js('return Object.keys(S().edits).length'), 'frames', frames.length, 'seconds', frames.length ? (frames.at(-1).t - frames[0].t).toFixed(0) : 0);
  } catch (e) {
    console.error(String(e?.stack ?? e));
    try { fs.writeFileSync(path.join(out, 'failed.png'), (await win.webContents.capturePage()).toPNG()); } catch { /* window gone */ }
    process.exitCode = 1;
  }
  writeFrameList();
  await sleep(1500); // autosave
  if (!process.exitCode) fs.writeFileSync(marker, editsHash());
  app.exit(process.exitCode ?? 0);
});

require('../out/main/index.js');
