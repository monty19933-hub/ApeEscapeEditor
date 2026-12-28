/**
 * UI test: runs the built editor and drives it with real mouse and keyboard events.
 *
 *   npm -w @aee/editor run test:ui        (needs the original game image in place)
 *
 * Works in a temporary project that is deleted afterwards. Set UI_SHOTS=<dir> to keep screenshots.
 */
const { app, BrowserWindow, dialog, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const part = process.argv.at(-1);
if (!['editing', 'rooms', 'dragging', 'models', 'mixing', 'ordering', 'random', 'drawing', 'colours', 'moving', 'bars', 'projects'].includes(part)) {
  // Run every part in its own editor, side by side.
  const { spawn } = require('node:child_process');
  const parts = ['editing', 'rooms', 'dragging', 'models', 'mixing', 'ordering', 'random', 'drawing', 'colours', 'moving', 'bars', 'projects'].map((p) => new Promise((done) => {
    const c = spawn(process.execPath, [__filename, p], { env: process.env });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => { console.log(`== ${p}\n${out.replace(/^\s*\n/gm, '')}`); done(code); });
  }));
  Promise.all(parts).then((codes) => app.exit(codes.some(Boolean) ? 1 : 0));
  return;
}

const root = path.resolve(__dirname, '../../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aee-ui-'));
const projectDir = path.join(tmp, 'UI Test.aeproj');
process.env.AEE_PROJECT = projectDir;
process.env.AEE_OPEN ??= path.join(root, 'Ape Escape (USA)/Ape Escape (USA)/Ape Escape (USA).cue');
app.setPath('userData', path.join(tmp, 'user-data'));

let failed = 0, passed = 0;
const check = (name, ok, extra = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok || extra === '' ? '' : `  (${typeof extra === 'string' ? extra : JSON.stringify(extra)})`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @type {Electron.BrowserWindow} */ let win;
const js = (code) => win.webContents.executeJavaScript(`(async()=>{const E=window.__editor;const S=()=>E.getState();${code}})()`);
async function until(what, code, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await js(`return !!(${code})`)) return true;
    await sleep(60);
  }
  check(`waiting for: ${what}`, false);
  return false;
}
const send = (e) => win.webContents.sendInputEvent(e);
async function key(keyCode, modifiers = []) {
  send({ type: 'keyDown', keyCode, modifiers });
  if (keyCode.length === 1) send({ type: 'char', keyCode, modifiers });
  send({ type: 'keyUp', keyCode, modifiers });
  await sleep(60);
}
async function click(x, y, modifiers = []) {
  send({ type: 'mouseMove', x, y });
  await sleep(40);
  send({ type: 'mouseDown', x, y, button: 'left', clickCount: 1, modifiers });
  send({ type: 'mouseUp', x, y, button: 'left', clickCount: 1, modifiers });
  await sleep(120);
}
async function drag(x0, y0, x1, y1) {
  send({ type: 'mouseMove', x: x0, y: y0 });
  await sleep(80);
  send({ type: 'mouseDown', x: x0, y: y0, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 12; i++) {
    send({ type: 'mouseMove', x: Math.round(x0 + ((x1 - x0) * i) / 12), y: Math.round(y0 + ((y1 - y0) * i) / 12), button: 'left', modifiers: ['leftButtonDown'] });
    await sleep(20);
  }
  send({ type: 'mouseUp', x: x1, y: y1, button: 'left', clickCount: 1 });
  await sleep(150);
}
const canvas = () => js(`const r=document.querySelector('.viewport canvas').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}`);
async function shot(name) {
  if (!process.env.UI_SHOTS) return;
  fs.mkdirSync(process.env.UI_SHOTS, { recursive: true });
  await sleep(300); // let the window paint its latest state
  await win.webContents.capturePage();
  fs.writeFileSync(path.join(process.env.UI_SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG());
}
const room = async (id) => { await js(`S().selectArea(${id})`); await until(`room ${id}`, `S().scene && S().scene.areaId===${id}`); await sleep(400); };
const savedEdits = () => { try { return JSON.parse(fs.readFileSync(path.join(projectDir, 'edits.json'), 'utf8')).edits; } catch { return []; } };
const focusField = (label) => js(`const i=document.querySelector('input[aria-label="${label}"]');i.focus();i.select();`);

async function open() {
  await until('the game to open', `S().game && S().project`, 60000);
  await js(`window.confirm=()=>true`);
  await room(2);
  const c = await canvas();
  const mid = { x: c.x + Math.round(c.w / 2), y: c.y + Math.round(c.h / 2) };
  return mid;
}

/** Parts are independent, so that they can run at the same time. */
const PARTS = {
  async editing(mid) {
  await shot('room');
  console.log('Typing in fields');
  await js(`S().addMonkey([0,-2560,0])`);
  check('a new monkey has a name the game can show', (await js(`return Object.values(S().edits)[0].name`)) === 'New Ape');
  await sleep(200);
  await focusField('Name');
  for (const k of ['F', 'r', 'e', 'd']) await key(k);
  await key('Backspace');
  check('Backspace in a field edits text, not the level', await js(`return S().selection && Object.keys(S().edits).length===1`));
  check('nothing is changed until Enter', (await js(`return Object.values(S().edits)[0].name`)) === 'New Ape');
  await key('Return');
  check('Enter applies the name', (await js(`return Object.values(S().edits)[0].name`)) === 'Fre', await js(`return Object.values(S().edits)[0].name`));
  check('typing a name is one undo step', (await js(`return S().undoStack.length`)) === 2);
  await js(`document.activeElement.blur()`);
  await key('Backspace');
  check('Backspace outside a field deletes the selection', (await js(`return Object.keys(S().edits).length`)) === 0);

  console.log('Naming a level');
  await js(`S().select(null)`);
  const levelName = () => js(`return document.querySelector('input[aria-label="Level name"]')?.value`), listed = () => js(`return [...document.querySelectorAll('.stage-name')][1].textContent`);
  const typeName = async (t) => { await focusField('Level name'); await key('Backspace'); for (const k of t) await key(k); await key('Return'); };
  check('the field shows the game’s name of the level', (await levelName()) === 'Primordial Ooze', await levelName());
  await typeName('Soup');
  check('a new name goes into the project and the list', (await js(`return JSON.stringify(Object.values(S().edits))`)) === '[{"type":"stage","stage":2,"name":"Soup"}]' && /^Soup.*was Primordial Ooze/.test(await listed()), [await js(`return Object.values(S().edits)`), await listed()]);
  await js(`S().setStageRequired(2,5)`);
  await typeName('Primordial Ooze');
  check('the old name again leaves the other rule as it is', (await js(`return JSON.stringify(Object.values(S().edits))`)) === '[{"type":"stage","stage":2,"required":5}]', await js(`return Object.values(S().edits)`));
  await js(`S().undo();S().undo();S().undo()`);
  check('names can be undone', (await js(`return Object.keys(S().edits).length`)) === 0 && (await levelName()) === 'Primordial Ooze');

  console.log('Clicking and dragging in the level');
  await js(`S().select(null)`);
  await drag(mid.x - 60, mid.y + 60, mid.x + 60, mid.y + 40);
  check('orbiting the camera selects nothing', (await js(`return S().selection`)) === null, await js(`return S().selection`));
  let hit = null;
  for (const [dx, dy] of [[0, 40], [60, 80], [-80, 60], [0, 0], [120, 20]]) {
    await click(mid.x + dx, mid.y + dy);
    hit = await js(`return S().selection`);
    if (hit) break;
  }
  check('a click selects what is under it', !!hit);
  await js(`S().select(null);S().setPlacing(3)`);
  await click(mid.x, mid.y + 40);
  check('a click places the chosen pickup', (await js(`return Object.values(S().edits).filter(e=>e.type==='add'&&e.kind==='item'&&e.itemType===3).length`)) === 1);
  check('placing ends after one', (await js(`return S().placing`)) === null);

  console.log('Moving');
  // Put the pickup at a deliberately off-grid height, look at it, and drag the vertical arrow.
  await js(`const m=S().scene.markers.find(m=>m.kind==='item');S().moveMarker(m,[m.pos[0]+7,m.pos[1]+13,m.pos[2]+5]);S().select(m.id);S().setTool('move');S().focus()`);
  await sleep(700);
  const before = await js(`const m=S().scene.markers.find(m=>m.kind==='item');return S().markerPos(m)`);
  await shot('move-gizmo');
  let after = before;
  for (const reach of [45, 60, 75, 90]) {
    await drag(mid.x, mid.y - reach, mid.x, mid.y - reach - 90);
    after = await js(`const m=S().scene.markers.find(m=>m.kind==='item');return S().markerPos(m)`);
    if (after[1] !== before[1]) break;
  }
  check('dragging up moves it up, onto the grid', after[1] < before[1] && after[1] % 256 === 0, { before, after });
  check('the other two axes keep their exact place', after[0] === before[0] && after[2] === before[2], { before, after });
  check('using the arrows keeps the selection', !!(await js(`return S().selection`)));
  await js(`S().setTool('select')`);
  await js(`S().setTool('move')`);
  send({ type: 'mouseMove', x: mid.x, y: mid.y - 60 });
  await sleep(80);
  send({ type: 'mouseDown', x: mid.x, y: mid.y - 60, button: 'left', clickCount: 1 });
  await key('Escape');
  send({ type: 'mouseUp', x: mid.x, y: mid.y - 60, button: 'left', clickCount: 1 });
  await js(`S().setTool('select');S().setPlacing(3)`);
  await sleep(400);
  const n0 = await js(`return Object.keys(S().edits).length`);
  await click(mid.x, mid.y + 60);
  const edits = () => js(`return Object.keys(S().edits).length`);
  // A busy computer may need a moment.
  for (let i = 0; i < 20 && (await edits()) === n0; i++) await sleep(100);
  check('Esc during a drag does not break later clicks', (await edits()) === n0 + 1);
  await js(`S().undo();S().select(S().scene.markers.find(m=>m.kind==='item').id)`);

  console.log('Selection tools');
  const first = await js(`return S().selection`);
  await js(`S().stepSelection(1)`);
  check('Next steps to another of the same kind', (await js(`return S().selection`)) !== first);
  await key('Escape');
  check('Esc clears the selection', (await js(`return S().selection`)) === null);
  await js(`S().select(S().scene.markers.find(m=>m.kind==='monkey').id);S().duplicateSelection()`);
  check('a monkey can be duplicated onto a free path point', await js(`const e=Object.values(S().edits).find(e=>e.type==='add'&&e.kind==='monkey');return e && !S().scene.markers.some(m=>m.kind==='monkey'&&m.target.index===e.node)`));
  await js(`S().select(S().scene.markers.find(m=>m.kind==='start').id)`);
  await key('Delete');
  check('deleting a player start explains why not', /can be moved, but not deleted/.test(await js(`return S().toast?.message ?? ''`)));
  await js(`S().addScenery(S().scene.markers.find(m=>m.kind==='geometry'&&m.solid).target.index,[0,-2560,0])`);
  await key('R');
  check('R turns a scenery copy', (await js(`return Object.values(S().edits).find(e=>e.kind==='scenery').turn`)) === 1);
  await sleep(300);
  await shot('scenery-copy');

  console.log('Hint robots');
  const hintEdit = `Object.values(S().edits).find(e=>e.kind==='hint')`;
  const change = (what, value) => js(`const el=document.querySelector('[aria-label="${what}"]');Object.getOwnPropertyDescriptor(el.constructor.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))`);
  const buttons = () => js(`return [...document.querySelectorAll('.selected-item > .row-buttons button')].map(b=>b.textContent)`);
  const duplicate = Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items ?? []).find((i) => i.label === 'Duplicate');
  await js(`S().select(S().scene.markers.find(m=>m.kind==='hint').id)`);
  await sleep(400);
  check('an original robot shows its text', /\w{4}/.test(await js(`return document.querySelector('.hint-text').value`)), await js(`return document.querySelector('.hint-text')?.value`));
  check('…and can be duplicated, turned and deleted', (await buttons()).join() === 'Duplicate,Rotate,Delete', await buttons());
  const inked = () => js(`const c=document.querySelector('.hint-preview');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]>220&&d[i+1]>220&&d[i+2]>200)n++;return n`);
  check('the preview draws letters', (await inked()) > 200, await inked());
  await shot('hint-robot');
  const undos = await js(`return S().undoStack.length`);
  await js(`const t=document.querySelector('.hint-text');t.focus();t.select()`);
  for (const ch of 'Hi') await key(ch);
  check('typing alone does not change the project yet', !(await js(`return ${hintEdit}`)));
  await change('What the robot says', 'Catch the monkey behind the big rock, then press {cross}!');
  await sleep(100);
  await js(`document.querySelector('.hint-text').blur()`);
  await sleep(100);
  check('leaving the field writes the text as one step', (await js(`return ${hintEdit}?.pages[0].text`)) === 'Catch the monkey behind the big rock, then press {cross}!' && (await js(`return S().undoStack.length`)) === undos + 1);
  await change('Who is talking', 'natalie');
  await change('Insert a picture', 'L1');
  check('speaker and pictures', await js(`const p=${hintEdit}.pages[0];return p.speaker==='natalie'&&p.text.includes('{L1}')`), await js(`return ${hintEdit}`));
  await sleep(200);
  await shot('hint-text');
  await change('What the robot says', Array.from({ length: 11 }, (_, i) => `Line ${i + 1}`).join('\n'));
  await sleep(150);
  check('a page with too many lines offers to split', /11 lines, but the box shows 8/.test(await js(`return document.querySelector('.hint-pages').textContent`)));
  await shot('hint-too-long');
  await js(`[...document.querySelectorAll('.hint-pages .link')][0].click()`);
  await sleep(150);
  check('…into pages that fit', await js(`const p=${hintEdit}.pages;return p.length===originalLength+1&&p[1].text==='Line 9\\nLine 10\\nLine 11'`.replace('originalLength', '(' + `S().scene.markers.find(m=>m.id===S().selection).hint.pages.length` + ')')), await js(`return ${hintEdit}.pages`));
  await js(`[...document.querySelectorAll('.row-buttons button')].find(b=>b.textContent==='Restore').click()`);
  check('Restore gives the original text back', !(await js(`return ${hintEdit}`)));
  await js(`S().select(S().scene.markers.find(m=>m.kind==='hint').id)`);
  await key('R');
  const turned = await js(`return [${hintEdit}?.angle, S().scene.markers.find(m=>m.kind==='hint').hint.angle]`);
  check('R turns a robot', turned[0] === ((turned[1] + 1024) & 4095), turned);
  await js(`S().undo()`);
  const count = await js(`return S().scene.markers.filter(m=>m.kind==='hint').length`);
  await js(`S().setAssetTab('things')`);
  await sleep(150);
  const robotCard = () => js(`return [...document.querySelectorAll('.asset-card')].find(b=>b.textContent.startsWith('Hint'))?.disabled`);
  check('a room with four robots takes no more', count !== 4 || (await robotCard()) === true, count);
  await js(`S().duplicateSelection()`);
  check('…and says so', count !== 4 || /places for 4 hint robots/.test(await js(`return S().toast?.message ?? ''`)), await js(`return S().toast?.message`));
  await key('Delete');
  check('deleting one removes its place in the room', await js(`return Object.values(S().edits).some(e=>e.type==='remove'&&e.kind==='volume')`));
  await sleep(100);
  check('…which makes room for a new one', (await robotCard()) === false);
  await js(`S().setPlacing({hint:'hint'})`);
  await click(mid.x, mid.y);
  check('a new robot is placed, selected and has something to say', await js(`const e=${hintEdit};return e?.type==='add'&&S().selection==='hint-new-'+e.id&&e.pages[0].text.length>5`), await js(`return ${hintEdit}`));
  await change('What the robot does', 'gift');
  await sleep(100);
  check('a robot that gives something has no text', await js(`return !document.querySelector('.hint-text')`));
  await js(`S().undo();S().undo();S().undo()`);
  check('undo takes it all back', !(await js(`return Object.values(S().edits).some(e=>e.type==='remove'||e.kind==='hint')`)));

  console.log('Objects with rules of their own');
  const card = (name) => js(`return [...document.querySelectorAll('.asset-card')].find(b=>b.textContent.includes('${name}'))?.disabled`);
  await room(7);
  await js(`S().setAssetTab('objects')`);
  await sleep(300);
  check('an extra ball of leaves is not offered', (await card('Bouncing ball')) === true);
  check('…other objects are', (await card('')) === false);
  await js(`S().select(S().scene.markers.find(m=>m.kind==='object'&&m.objectType===0x50).id)`);
  duplicate.click(duplicate, win);
  await sleep(150);
  check('duplicating it says why not', /cannot have another bouncing ball of leaves/.test(await js(`return S().toast?.message ?? ''`)), await js(`return S().toast?.message`));
  check('…and changes nothing', !(await js(`return Object.values(S().edits).some(e=>e.area===7)`)));
  await js(`S().deleteSelection()`);
  await sleep(150);
  check('after deleting one, it can be placed again', (await card('Bouncing ball')) === false);
  await js(`S().undo()`);
  await room(0x1d);
  check('a second mammoth can be placed', (await card('Mammoth')) === false);
  await js(`S().select(S().scene.markers.find(m=>m.kind==='object'&&m.objectType===7).id)`);
  duplicate.click(duplicate, win);
  await sleep(300);
  check('model parts are not offered', await js(`return ![...document.querySelectorAll('.asset-card')].some(b=>/Type 0x/.test(b.textContent))`));
  check('the copy brings its route along', await js(`return S().selection.startsWith('new-')||S().selection!==null&&!S().scene.markers.some(m=>m.id===S().selection)`) && await js(`return document.body.innerText.includes('12 points')&&document.body.innerText.includes('purple route')`));
  await shot('objects-tab');
  await js(`S().undo()`);
  await room(2);

  console.log('Undo across rooms');
  await room(4);
  await js(`S().undo()`);
  await until('the changed room', `S().areaId===2 && S().scene`);
  check('undoing a change made in another room goes there and says so', /Undid .Restore hint robot. in Primordial Ooze/.test(await js(`return S().toast?.message ?? ''`)), await js(`return S().toast?.message`));

  },
  async rooms(mid) {
  console.log('Room checks');
  await js(`const m=S().scene.markers.find(m=>m.kind==='item');S().moveMarker(m,[40000,0,0])`);
  await until('the problem to be found', `S().usage?.problem`);
  check('an impossible edit is explained before building', await js(`return document.querySelector('.problem')?.textContent.includes('too far')`));
  const bad = await js(`return window.aee.saveEdits(S().project.dir,Object.values(S().edits)).then(()=>window.aee.build())`);
  check('the build error names the room', !bad.ok && /Primordial Ooze: /.test(bad.message), bad.message);
  await js(`S().undo()`);
  await until('the problem to clear', `S().usage && !S().usage.problem`);

  console.log('Fresh level');
  await js(`await S().freshLevel()`);
  await until('the flat ground', `S().isFresh()`);
  await sleep(700);
  check('counts as one change', await js(`return document.querySelector('.project-name').textContent.endsWith(' · 1 change')`), await js(`return document.querySelector('.project-name').textContent`));
  check('hint robots are cleared away', await js(`const h=S().scene.markers.filter(m=>m.kind==='hint');return h.length===4&&h.every(m=>Object.values(S().edits).some(e=>e.type==='remove'&&e.kind==='volume'&&e.area===2&&e.index===m.target.index))`));
  check('the monkey stands on the new ground', await js(`const m=S().scene.markers.find(m=>m.kind==='monkey');return S().markerPos(m)[1]===S().scene.floorY`));
  await shot('fresh-outdoor');
  await room(0x0c);
  await js(`await S().freshLevel()`);
  await sleep(400);
  await js(`S().setPlacing({box:'solid'})`);
  await click(mid.x, mid.y);
  check('a cleared indoor room can be built in', (await js(`return Object.values(S().edits).filter(e=>e.type==='add'&&e.area===12&&!e.id.startsWith('fresh-')).length`)) === 1);
  const base = await js(`return Object.values(S().edits).find(e=>e.type==='add'&&e.area===12&&!e.id.startsWith('fresh-')).pos`);
  check('…with things on its floor', base[1] === (await js(`return S().scene.floorY`)), base);
  await js(`S().setPlacing(null);S().focus()`);
  await sleep(500);
  await js(`S().setPlacing(1)`);
  const top = await js(`const e=Object.values(S().edits).find(e=>e.type==='add'&&e.area===12&&e.kind==='volume'&&!e.id.startsWith('fresh-'));return window.__viewport.project([e.pos[0],e.pos[1]-e.size[1],e.pos[2]])`);
  await click(Math.round(top.x), Math.round(top.y));
  const item = await js(`return Object.values(S().edits).find(e=>e.type==='add'&&e.area===12&&e.kind==='item')?.pos`);
  check('things can be placed on top of boxes', !!item && item[1] < base[1] - 128, item);
  await shot('fresh-indoor');

  console.log('Building a level');
  await js(`S().select(null);[...document.querySelectorAll('.stage-head')].find(b=>/Fossil Field/.test(b.textContent)).click()`);
  check('a level with one room opens at once', await until('Fossil Field', `S().scene?.areaId===1&&S().scene.batches.length>0`));
  await js(`await S().freshLevel();S().setTab?.('platforms');[...document.querySelectorAll('.asset-tab')].find(b=>/Platforms/.test(b.textContent)).click()`);
  await sleep(600);
  check('scenery pieces have pictures', await until('the pictures', `(()=>{const c=[...document.querySelectorAll('.asset-card.piece')];return c.length>10&&c.every(b=>b.querySelector('img')?.naturalWidth>0)})()`));
  const spot = async (p) => { const q = await js(`return window.__viewport.project(${JSON.stringify(p)})`); await click(Math.round(q.x), Math.round(q.y)); };
  const last = () => js(`return Object.values(S().edits).filter(e=>e.type==='add'&&e.area===1&&!e.id.startsWith('fresh-')).at(-1)`);
  await js(`window.__viewport.look([0,-6000,-6000],[0,-1536,0]);S().setPlacing({scenery:36})`);
  await sleep(300);
  await spot([1024, -1536, 512]);
  const rock = await last();
  check('a piece stands where you click', rock?.template === 36 && rock.pos[1] === -1536 && Math.abs(rock.pos[0] - 1024) < 200 && Math.abs(rock.pos[2] - 512) < 200, rock);
  check('a piece without collision is not solid', rock?.collision === false);
  await js(`[...document.querySelectorAll('.prop')].find(p=>/^Solid/.test(p.textContent)).querySelector('input').click()`);
  await sleep(200);
  check('…until you tick Solid', (await last()).collision === true && await js(`return S().undoStack.at(-1).label==='Make scenery solid'`), await last());
  // A wall between the camera and the spot: what is placed goes to the spot, not onto the wall's side.
  await js(`S().select(null);const id=S().addBox('solid',[0,-1536,-2048]);S().setBox(Object.values(S().edits).filter(e=>e.kind==='volume'&&e.type==='add').at(-1).id,{size:[4000,2048,64]});S().select(null);window.__viewport.look([0,-2600,-6000],[0,-1536,0]);S().setPlacing(3)`);
  await sleep(400);
  await spot([-512, -1536, -512]);
  const chip = await last();
  check('things go behind an invisible wall you look through', chip?.kind === 'item' && Math.abs(chip.pos[2] + 512) < 300, chip);
  await shot('building');
  // A room without a ground grid gets a floor box instead.
  await room(0x0d);
  await js(`await S().freshLevel();S().select(null)`);
  await sleep(400);
  await shot('fresh-floor-box');

  },
  async models() {
  const thing = (id) => js(`const m=S().scene.markers.find(m=>m.id===${JSON.stringify(id)});return S().markerPos(m)`);
  const project = async (p) => { const q = await js(`return window.__viewport.project(${JSON.stringify(p)})`); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  /** Looks at a thing from the side it faces, and returns where its body is on screen. */
  const lookAt = async (id, up = 100, far = 700) => {
    const [x, y, z] = await thing(id);
    await js(`S().select(null);window.__viewport.look([${x + far * 0.7},${y - up - far * 0.5},${z + far * 0.7}],[${x},${y - up},${z}])`);
    await sleep(500);
    return project([x, y - up, z]);
  };
  /** What stands in the room and has to be there as a model: monkeys, robots, pickups, and objects that are not parts of others. */
  const modelOf = `(m)=>m.look??(m.hint?'robot-'+m.hint.robot:m.itemType!==undefined?'pickup'+m.itemType:m.objectType)`;
  const missing = `S().scene.markers.filter(m=>m.look||m.hint||m.kind==='item'||S().game.objectTypes.find(t=>t.id===m.objectType)?.spawned).filter(m=>!S().models[S().areaId+':'+(${modelOf})(m)]?.length).map(m=>m.id)`;

  console.log('Models in the level');
  await until('all models of the room', `!(${missing}).length`);
  for (const id of [0x1d, 0x13, 0x47, 0x4e]) {
    await room(id);
    check(`room ${id}: everything in it has a model`, await until(`models of room ${id}`, `!(${missing}).length`), await js(`return ${missing}`));
  }
  await room(0x13);
  check('Jake goes by his name', (await js(`return S().scene.markers.find(m=>m.kind==='monkey').label`)) === 'Jake');
  await room(2);
  await until('all models of the room', `!(${missing}).length`);
  let p = await lookAt('monkey-1-0');
  await shot('model-monkey');
  await click(p.x, p.y);
  check('a click on a monkey selects it', (await js(`return S().selection`)) === 'monkey-1-0', await js(`return S().selection`));
  await js(`document.activeElement?.blur()`);
  await key('F');
  await sleep(300);
  const monkey = await thing('monkey-1-0'), { at: aim } = await js(`return window.__viewport.view()`);
  check('Focus aims at its body', Math.hypot(aim[0] - monkey[0], aim[2] - monkey[2]) < 60 && aim[1] < monkey[1] - 60 && aim[1] > monkey[1] - 200, { aim, monkey });
  p = await lookAt('object-2');
  await click(p.x, p.y);
  check('a click on an enemy selects it', (await js(`return S().selection`)) === 'object-2', await js(`return S().selection`));
  const before = await thing('object-2');
  p = await lookAt('object-2');
  await drag(p.x, p.y, p.x + 90, p.y + 10);
  const after = await thing('object-2');
  check('an enemy can be dragged by its body', Math.hypot(after[0] - before[0], after[2] - before[2]) > 30, { before, after });
  await js(`S().undo()`);

  await room(0x1d);
  await js(`S().select('monkey-0-2')`);
  await sleep(200);
  check('a monkey with several places to start says so', await js(`const a=S().scene.markers.filter(m=>m.monkeyRow===0);return a.length===4&&a.filter(m=>m.alternative).length===3&&/one monkey with 4 places/.test(document.body.textContent)`));
  await js(`S().dressMonkey(__markers().find(m=>m.id==='monkey-0-2'),{clothes:'green'})`);
  check('dressed, it is so in all of its places', await js(`const a=__markers().filter(m=>m.monkeyRow===0);return a.length===4&&a.every(m=>m.look==='monkey0/green/missiles')`));
  await js(`S().undo()`);
  await room(2);
  await until('all models of the room', `!(${missing}).length`);

  console.log('Pickups turn');
  const chips = await js(`return __markers().filter(m=>m.itemType!==undefined).slice(0,2).map(m=>m.id)`);
  const turns = () => js(`await new Promise(requestAnimationFrame);return [performance.now(),...${JSON.stringify(chips)}.map(id=>window.__viewport.turn(id))]`);
  const t0 = await turns();
  await sleep(700);
  const t1 = await turns(), went = [1, 2].map((i) => (((t0[i] - t1[i]) % 360) + 360) % 360), due = ((t1[0] - t0[0]) / 1000) * 168.75;
  check('as fast as in the game, each from its own start', went.every((w) => Math.abs(w - due) < 15) && t0[1] !== t0[2], JSON.stringify([t0, t1, went, due]));
  check('monkeys do not', await js(`return window.__viewport.turn('monkey-0-0')===window.__viewport.turn('monkey-0-0')&&window.__viewport.turn('monkey-0-0')!==null`));

  console.log('Ways in and out');
  check('Spike stands where the level begins, and see-through where he comes back', await js(`const a=S().scene.markers.filter(m=>m.kind==='start');return a.every(m=>m.look==='spike')&&!a[0].alternative&&a[1].alternative&&S().models['2:spike'].length>0`));
  check('water is see-through', await js(`return S().scene.batches.some(b=>b.blend===1&&b.uvs)`));
  await room(1);
  await until('all models of the room', `!(${missing}).length`);
  // In Fossil Field a monkey sits on the stone where Spike comes back.
  p = await lookAt('monkey-0-0', 80, 900);
  await shot('start-and-monkey');
  await click(p.x, p.y);
  check('a monkey in the same place can be clicked', (await js(`return S().selection`)) === 'monkey-0-0', await js(`return S().selection`));
  const [sx, sy, sz] = await thing('start-1');
  await lookAt('monkey-0-0', 80, 900);
  p = await project([sx + 145, sy - 32, sz + 145]);
  await click(p.x, p.y);
  check('so can the start, by its ring', (await js(`return S().selection`)) === 'start-1', await js(`return S().selection`));
  await room(3);
  const [ex, ey, ez] = await thing('exit-1');
  const lookOut = async () => { await js(`S().select(null);window.__viewport.look([${ex},${ey - 1100},${ez - 3500}],[${ex},${ey},${ez - 500}])`); await sleep(500); return project([ex - 500, ey, ez - 1024]); };
  p = await lookOut();
  const view1 = await js(`return window.__viewport.view()`);
  await drag(p.x, p.y, p.x + 50, p.y);
  check('dragging across an exit turns the camera', JSON.stringify(await js(`return window.__viewport.view()`)) !== JSON.stringify(view1) && (await js(`return Object.keys(S().edits).length`)) === 0);
  p = await lookOut();
  await click(p.x, p.y);
  await shot('exit');
  check('a click anywhere on an exit selects it', (await js(`return S().selection`)) === 'exit-1', await js(`return S().selection`));
  check('it says where it leads', /Exit 2 → Molten Lava, Room 3/.test(await js(`return document.querySelector('.marker-label')?.textContent??''`)));
  await js(`S().select(null)`);
  await room(2);
  await until('all models of the room', `!(${missing}).length`);

  console.log('Parts of other objects');
  // Its record is there, but nothing stands in that spot in the game.
  p = await lookAt('object-4', 230);
  await click(p.x, p.y);
  check('they are not in the way', (await js(`return S().selection`)) !== 'object-4', await js(`return S().selection`));
  await js(`S().setAdvanced(true)`);
  p = await lookAt('object-4', 230);
  await click(p.x, p.y);
  check('Advanced mode shows them', (await js(`return S().selection`)) === 'object-4', await js(`return S().selection`));
  await js(`S().setAdvanced(false);S().select(null)`);

  console.log('Pictures on the cards');
  const cards = `[...document.querySelectorAll('.asset-card.object')]`;
  await js(`S().setAssetTab('things')`);
  check('monkeys, robots and pickups show themselves', await until('pictures of monkey, robots and pickups', `${cards}.length>=8&&${cards}.every(c=>c.querySelector('img')?.src.startsWith('data:image'))`), await js(`return ${cards}.filter(c=>!c.querySelector('img')).map(c=>c.textContent)`));
  await js(`S().setAssetTab('objects')`);
  await sleep(200);
  check('every object card shows its object', await until('pictures of the objects', `${cards}.length>=2&&${cards}.every(c=>c.querySelector('img')?.src.startsWith('data:image'))`));

  console.log('New things');
  await js(`S().addMonkey([0,-2560,0])`);
  check('a new monkey looks like the first one of the room', await js(`const e=Object.values(S().edits).at(-1);return e.kind==='monkey'&&S().selection==='monkey-new-'+e.id&&!!S().models['2:monkey0']?.length`));
  await js(`const at=S().markerPos(S().scene.markers.find(m=>m.id==='monkey-1-0'));S().moveMarker(__markers().find(m=>m.id===S().selection),at)`);
  check('moved onto another monkey, it takes a free path point beside it', await js(`const e=Object.values(S().edits).at(-1),t=S().scene.markers.find(m=>m.id==='monkey-1-0').target.index,a=S().scene.navNodes[e.node],b=S().scene.navNodes[t];return e.node!==t&&Math.hypot(a[0]-b[0],a[2]-b[2])<1000`));
  await js(`S().undo()`);
  const own = `Object.values(S().edits).at(-1)`, look = `__markers().find(m=>m.addId===${own}.id).look`;
  const press = async (sel) => { const q = await js(`const b=document.querySelector(${JSON.stringify(sel)});b?.scrollIntoView({block:'center'});const r=b?.getBoundingClientRect();return r&&{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`); if (q) await click(q.x, q.y); return !!q; };
  const [title, steps] = await js(`return [document.querySelector('.prop-group-title img')?.src,S().undoStack.length]`);
  check('a click on a colour changes its clothes', (await press('.swatch[aria-label="Red"]')) && (await js(`return ${own}.clothes`)) === 'red', await js(`return ${own}`));
  check('and gives it what goes with them', (await js(`return ${look}`)) === 'monkey0/red/gun+missiles', await js(`return ${look}`));
  check('its model and picture change', await until('the red monkey', `S().models['2:monkey0/red/gun+missiles']?.length&&document.querySelector('.prop-group-title img')&&document.querySelector('.prop-group-title img').src!==${JSON.stringify(title)}`));
  await shot('monkey-red');
  await press('.chip.gear.on');
  check('weapons can be taken away', (await js(`return ${look}`)) === 'monkey0/red/missiles', await js(`return ${look}`));
  await press('.chip.gear:last-child');
  check('and given', (await js(`return ${look}`)) === 'monkey0/red/missiles+raygun', await js(`return ${look}`));
  await press('.swatch[aria-label="White"]');
  check('chosen weapons stay with other clothes', (await js(`return ${look}`)) === 'monkey0/white/missiles+raygun', await js(`return ${look}`));
  await js(`S().duplicateSelection()`);
  check('a copy is dressed the same', (await js(`return ${look}`)) === 'monkey0/white/missiles+raygun', await js(`return ${look}`));
  await js(`S().undo()`);
  check('every choice is one step to undo', (await js(`const a=S().undoStack.length;for(let i=0;i<4;i++)S().undo();return a-S().undoStack.length===4&&S().undoStack.length===${steps}&&${look}`)) === 'monkey0');
  await js(`S().undo()`);

  console.log("The game's own monkeys");
  const mine = `S().edits['monkey:2:monkey:1']`, shown = `__markers().find(m=>m.id==='monkey-1-0')`;
  await js(`S().select('monkey-1-0')`);
  await sleep(200);
  const before1 = await js(`return {look:${shown}.look,dress:${shown}.dress,label:${shown}.label,steps:S().undoStack.length}`);
  check('they have no Restore button as long as nothing is changed', await js(`return ![...document.querySelectorAll('.row-buttons button')].some(b=>b.textContent==='Restore')`));
  check('a click on a colour dresses one too', (await press('.swatch[aria-label="Black"]')) && (await js(`return ${shown}.look`)) === 'monkey1/black/gun' && await until('the black monkey', `S().models['2:monkey1/black/gun']?.length`), await js(`return ${mine}`));
  check('the others stay as they are', await js(`return __markers().filter(m=>m.kind==='monkey'&&m.monkeyRow!==1).every(m=>!m.look.includes('/'))`));
  await press('.chip.gear:last-child');
  check('and weapons can be chosen', (await js(`return ${shown}.look`)) === 'monkey1/black/gun+raygun', await js(`return ${mine}`));
  await js(`S().setMonkeyText(${shown},'name','Captain')`);
  check('it can have a new name', (await js(`return ${shown}.label`)) === 'Captain' && (await js(`return document.querySelector('.selected-name').textContent`)) === 'Captain', await js(`return ${mine}`));
  // Sliders: a click with the mouse at the end, then the arrow keys.
  const slide = async (name, part) => { const q = await js(`const b=document.querySelector('input[aria-label="${name}"]');b?.scrollIntoView({block:'center'});const r=b?.getBoundingClientRect();return r&&{x:Math.round(r.x+8+(r.width-16)*${part}),y:Math.round(r.y+r.height/2)}`); if (q) await click(q.x, q.y); await sleep(60); };
  const temper = () => js(`return ${shown}.dress.temper`), usual = await temper();
  await slide('Speed', 1);
  check('a click on the slider makes it as fast as can be', (await temper()).speed === 5 && (await js(`return ${mine}.temper.speed`)) === 5, await js(`return ${mine}`));
  await slide('Attack', 0);
  check('and harmless', (await temper()).attack === 0 && (await temper()).alert === usual.alert && (await js(`return document.querySelector('input[aria-label="Attack"]').nextSibling.textContent`)) === 'never', await js(`return ${mine}`));
  for (const type of ['keyDown', 'keyUp']) send({ type, keyCode: 'Right' });
  await sleep(120);
  check('the arrow keys move a slider by one step and leave the monkey where it is', (await temper()).attack === 1 && !(await js(`return Object.keys(S().edits).some(k=>k.startsWith('position:'))`)), await js(`return ${mine}`));
  await shot('monkey-original');
  await js(`for(let i=0;i<3;i++)S().undo()`);
  check('each move of a slider is one step to undo', !(await js(`return ${mine}.temper`)) && JSON.stringify(await temper()) === JSON.stringify(usual), await js(`return ${mine}`));
  await js(`for(let i=0;i<2;i++)S().redo()`);
  await js(`[...document.querySelectorAll('.row-buttons button')].find(b=>b.textContent==='Restore')?.click()`);
  check('Restore makes it the original again', !(await js(`return ${mine}`)) && (await js(`return ${shown}.look`)) === before1.look && (await js(`return ${shown}.label`)) === before1.label, await js(`return ${mine}`));
  await press('.swatch[aria-label="Red"]');
  await press(`.swatch[aria-label="${{ yellow: 'Yellow', turquoise: 'Light blue', white: 'White', blue: 'Blue', red: 'Red', green: 'Green', black: 'Black' }[before1.dress.clothes]}"]`);
  check('back in its own clothes, nothing is left to build', !(await js(`return ${mine}`)), await js(`return ${mine}`));
  check('each of these was one step to undo', (await js(`return S().undoStack.length`)) === before1.steps + 8, await js(`return S().undoStack.length`));
  await js(`for(let i=0;i<8;i++)S().undo();S().reloadScene()`);
  check('the models come back when the room is read again', await until('models after reading again', `!(${missing}).length`));
  },
  async dragging() {
  const centre = (sel, text) => js(`const b=[...document.querySelectorAll('${sel}')].filter(b=>${text ? `b.textContent.includes(${JSON.stringify(text)})` : 'true'})[0];if(!b)return null;b.scrollIntoView({block:'nearest',inline:'center'});const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
  const at = async (p) => { const q = await js(`return window.__viewport.project(${JSON.stringify(p)})`); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  const near = (a, b, d = 200) => !!a && Math.abs(a[0] - b[0]) < d && Math.abs(a[2] - b[2]) < d;
  const last = () => js(`return Object.values(S().edits).filter(e=>e.type==='add'&&e.area===1&&!e.id.startsWith('fresh-')).at(-1)`);
  const steps = () => js(`return S().undoStack.length`);
  const view = () => js(`return window.__viewport.view()`);
  await room(1);
  await js(`await S().freshLevel();S().select(null);window.__viewport.look([0,-6000,-6000],[0,-1536,0])`);
  await sleep(700);

  console.log('Dragging from the library');
  await js(`S().setAssetTab('things')`);
  await sleep(200);
  let c = await centre('.asset-card', 'Monkey') && await centre('.asset-card', 'T-shirt') || await centre('.asset-grid .asset-card:nth-of-type(6)');
  let to = await at([-1024, -1536, 512]);
  let n = await steps();
  await drag(c.x, c.y, to.x, to.y);
  let e = await last();
  check('a pickup is placed where it is dropped', e?.kind === 'item' && near(e.pos, [-1024, 0, 512]) && e.pos[1] === -1536 - 128, e);
  check('…as one step, and placing is over', (await steps()) === n + 1 && (await js(`return S().placing`)) === null);
  await drag(c.x, c.y, c.x + 40, c.y - 60);
  check('dropped outside the level, nothing happens', (await steps()) === n + 1 && (await js(`return S().placing`)) === null);
  await js(`S().setAssetTab('boxes')`);
  await sleep(200);
  c = await centre('.asset-card', 'Solid box');
  to = await at([1024, -1536, 0]);
  send({ type: 'mouseMove', x: c.x, y: c.y });
  send({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
  for (const f of [0.3, 0.7, 1]) { send({ type: 'mouseMove', x: Math.round(c.x + (to.x - c.x) * f), y: Math.round(c.y + (to.y - c.y) * f), button: 'left', modifiers: ['leftButtonDown'] }); await sleep(120); }
  await shot('drag-box');
  send({ type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 });
  await sleep(200);
  const box = await last();
  check('a box too', box?.kind === 'volume' && near(box.pos, [1024, 0, 0]), box);

  console.log('Dragging things in the level');
  const boxNow = () => js(`return S().edits['add:1:volume:${box.id}']`);
  await sleep(300);
  await shot('box-handles');
  // The handle on the top of the box.
  let from = await at([box.pos[0], box.pos[1] - box.size[1], box.pos[2]]);
  n = await steps();
  await drag(from.x, from.y, from.x, from.y - 60);
  let b = await boxNow();
  check('the top handle makes a box taller', b.size[1] > box.size[1] + 100 && b.pos.join() === box.pos.join() && b.size[0] === box.size[0], b);
  check('…in one step', (await steps()) === n + 1);
  from = await at([b.pos[0] + b.size[0], b.pos[1] - b.size[1] / 2, b.pos[2]]);
  to = await at([b.pos[0] + b.size[0] + 700, b.pos[1] - b.size[1] / 2, b.pos[2]]);
  await drag(from.x, from.y, to.x, to.y);
  const w = await boxNow();
  check('a side handle moves only that side', w.size[0] > b.size[0] + 200 && Math.abs((w.pos[0] - w.size[0]) - (b.pos[0] - b.size[0])) <= 1 && w.size[2] === b.size[2], { b, w });
  await js(`S().undo();S().undo()`);
  check('undo gives the old size back', JSON.stringify(await boxNow()) === JSON.stringify(box));
  await js(`S().select('volume-new-${box.id}')`);
  await sleep(200);
  from = await at([box.pos[0] - 128, box.pos[1] - box.size[1], box.pos[2] - 128]);
  to = await at([box.pos[0] - 1500 - 128, box.pos[1] - box.size[1], box.pos[2] + 900 - 128]);
  const v0 = await view();
  await drag(from.x, from.y, to.x, to.y);
  b = await boxNow();
  check('a selected box slides over the ground', near(b.pos, [box.pos[0] - 1500, 0, box.pos[2] + 900], 420) && b.pos[1] === box.pos[1] && b.size.join() === box.size.join(), b.pos);
  check('…on the grid', b.pos[0] % 64 === 0 && b.pos[2] % 64 === 0, b.pos);
  check('…and the camera stays', JSON.stringify(await view()) === JSON.stringify(v0));
  // Boxes are pushed into rocks: they must not climb onto what lies under the mouse.
  await js(`S().addScenery(37,[0,-1536,1800]);window.__rock=S().selection;S().select('volume-new-${box.id}')`);
  await sleep(500);
  const rock = await js(`const m=window.__markers().find(m=>m.id===window.__rock);return S().markerPos(m)`);
  from = await at([b.pos[0] - 128, b.pos[1] - b.size[1], b.pos[2] - 128]);
  to = await at([rock[0] - 128, b.pos[1] - b.size[1], rock[2] - 128]);
  await drag(from.x, from.y, to.x, to.y);
  const pushed = await boxNow();
  check('a box can be pushed into scenery', near(pushed.pos, rock, 420) && pushed.pos[1] === b.pos[1], { rock, pos: pushed.pos });
  await js(`S().setBox('${box.id}',{size:[2000,256,128]});S().turnSelection()`);
  check('Rotate turns a box', (await boxNow()).size.join() === '128,256,2000', (await boxNow()).size);
  await js(`S().turnSelection();S().duplicateSelection()`);
  const twin = await last();
  check('the copy of a long wall lies beside it', twin.id !== box.id && twin.size.join() === '2000,256,128' && twin.pos[0] === pushed.pos[0] && twin.pos[2] === pushed.pos[2] - 256, twin);
  await js(`for(let i=0;i<6;i++)S().undo()`);
  check('…and undo takes all that back', JSON.stringify(await boxNow()) === JSON.stringify(b));
  await js(`S().select(null)`);
  await sleep(100);
  const p0 = await js(`return S().edits['add:1:item:${e.id}'].pos`);
  // Pickups are drawn where they are.
  const handle = async (p) => at(p);
  from = await handle(p0); to = await handle([p0[0] + 1200, p0[1], p0[2] - 700]);
  await drag(from.x, from.y, to.x, to.y);
  let p = await js(`return S().edits['add:1:item:${e.id}'].pos`);
  check('a pickup can be grabbed without selecting it first', near(p, [p0[0] + 1200, 0, p0[2] - 700], 330) && p[1] === p0[1], { p0, p });
  check('…and is selected then', (await js(`return S().selection`)) === `item-new-${e.id}`);
  // Up and down with Shift.
  from = await handle(p);
  send({ type: 'mouseMove', x: from.x, y: from.y });
  await sleep(60);
  send({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1, modifiers: ['shift'] });
  for (let i = 1; i <= 10; i++) { send({ type: 'mouseMove', x: from.x + i, y: from.y - i * 6, button: 'left', modifiers: ['leftButtonDown', 'shift'] }); await sleep(20); }
  send({ type: 'mouseUp', x: from.x + 10, y: from.y - 60, button: 'left', clickCount: 1, modifiers: ['shift'] });
  await sleep(150);
  const up = await js(`return S().edits['add:1:item:${e.id}'].pos`);
  check('Shift lifts it straight up', up[1] < p[1] - 200 && up[0] === p[0] && up[2] === p[2], { p, up });
  // It follows the mouse, and does so at every step.
  const high = await at([up[0], up[1] - 700, up[2]]), low = await at(up);
  send({ type: 'mouseMove', x: low.x, y: low.y });
  await sleep(60);
  send({ type: 'mouseDown', x: low.x, y: low.y, button: 'left', clickCount: 1, modifiers: ['shift'] });
  const heights = [];
  for (let i = 1; i <= 10; i++) { send({ type: 'mouseMove', x: Math.round(low.x + ((high.x - low.x) * i) / 10), y: Math.round(low.y + ((high.y - low.y) * i) / 10), button: 'left', modifiers: ['leftButtonDown', 'shift'] }); await sleep(40); heights.push((await js(`return S().edits['add:1:item:${e.id}'].pos`))[1]); }
  send({ type: 'mouseUp', x: high.x, y: high.y, button: 'left', clickCount: 1, modifiers: ['shift'] });
  await sleep(150);
  check('…as far as the mouse goes, without jumping back', Math.abs(up[1] - 700 - heights.at(-1)) <= 64 && heights.every((h, i) => !i || h <= heights[i - 1]), { from: up[1], heights });
  await js(`S().undo()`);
  // Esc puts it back.
  n = await steps();
  from = await handle(up);
  send({ type: 'mouseMove', x: from.x, y: from.y });
  await sleep(60);
  send({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 6; i++) { send({ type: 'mouseMove', x: from.x + i * 10, y: from.y, button: 'left', modifiers: ['leftButtonDown'] }); await sleep(25); }
  const during = await js(`return S().edits['add:1:item:${e.id}'].pos`);
  await key('Escape');
  send({ type: 'mouseUp', x: from.x + 60, y: from.y, button: 'left', clickCount: 1 });
  await sleep(150);
  check('things move while they are dragged', during[0] !== up[0], { during, up });
  check('Esc puts them back', JSON.stringify(await js(`return S().edits['add:1:item:${e.id}'].pos`)) === JSON.stringify(up) && (await steps()) === n);
  // The camera still turns when the drag starts on the ground.
  const v1 = await view(), ground = await at([-2600, -1536, 1500]);
  await drag(ground.x, ground.y, ground.x + 80, ground.y + 10);
  check('a drag that starts on the ground turns the camera', JSON.stringify(await view()) !== JSON.stringify(v1) && (await steps()) === n);
  // The monkey runs on a path: dropping it moves its spawn point.
  await js(`window.__viewport.look([0,-6000,-6000],[0,-1536,0])`);
  await sleep(300);

  console.log('Things from other levels');
  await js(`S().setAssetTab('objects')`);
  await until('the visitors', `S().visitors.length>0`);
  await sleep(150);
  check('objects from other levels are offered', await js(`return [...document.querySelectorAll('.asset-cat')].some(x=>x.textContent==='Other levels')&&S().visitors.every(v=>!S().scene.markers.some(m=>m.objectType===v.type))`), await js(`return S().visitors`));
  await shot('objects-other-levels');
  const visitor = await js(`return S().visitors.map(v=>({...v,name:S().game.objectTypes.find(t=>t.id===v.type).name.replace(/\\s*\\(.*\\)$/,'')})).find(v=>v.type===5)??null`);
  c = await centre('.asset-card', visitor.name);
  to = await at([-512, -1536, -1024]);
  await drag(c.x, c.y, to.x, to.y);
  e = await last();
  check('an enemy from another level is placed', e?.kind === 'object' && e.objectType === 5 && e.from === visitor.from && near(e.pos, [-512, 0, -1024]), e);
  await js(`S().setAssetTab('platforms')`);
  await js(`const s=document.querySelector('.library-picker select');s.value='29';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await until('the other level', `S().library&&S().assets[29]`);
  await until('its pictures', `document.querySelectorAll('.asset-card.piece img').length>3`);
  await sleep(200);
  await shot('scenery-other-level');
  c = await centre('.asset-card.piece');
  to = await at([1500, -1536, 1000]);
  send({ type: 'mouseMove', x: c.x, y: c.y });
  send({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
  for (const f of [0.3, 0.7, 1]) { send({ type: 'mouseMove', x: Math.round(c.x + (to.x - c.x) * f), y: Math.round(c.y + (to.y - c.y) * f), button: 'left', modifiers: ['leftButtonDown'] }); await sleep(200); }
  await shot('drag-piece');
  send({ type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 });
  await sleep(300);
  e = await last();
  check('scenery from another level is placed', e?.kind === 'scenery' && e.from === 29 && near(e.pos, [1500, 0, 1000]), e);
  check('…and says where it is from', await js(`return /From.*Snowy Mammoth/.test(document.querySelector('.selected-item').textContent)`), await js(`return document.querySelector('.selected-item').textContent`));
  await js(`S().setAssetTab('look')`);
  await until('the sky and ground', `document.querySelector('.asset-card.piece img')&&document.querySelector('.ground-tile')`);
  await shot('sky-and-ground');
  await js(`document.querySelector('.asset-card.piece').click();document.querySelector('.ground-tile').closest('button').click()`);
  await until('the new look to be checked', `S().usage&&!S().usage.problem&&S().edits['look:1']?.sky===29&&S().edits['look:1'].ground?.from===29&&S().usage.textures?.used>0`);
  check('the texture space is shown', await js(`return S().usage.textures.used>0&&document.body.innerText.includes('Textures from other levels')`), await js(`return S().usage`));
  await sleep(700);
  await js(`window.__viewport.look([0,-2600,-5000],[0,-2300,0])`);
  await sleep(500);
  await shot('new-look');
  check('counted as changes', await js(`return /· \\d+ changes/.test(document.querySelector('.project-name').textContent)`));
  const built = await js(`await new Promise(r=>setTimeout(r,600));return window.aee.build()`);
  check('a level with all of it builds', built.ok, built);
  },
  async mixing() {
  console.log('Randomizer');
  const text = (sel) => js(`return document.querySelector('${sel}')?.textContent ?? ''`);
  const press = (label) => js(`const b=[...document.querySelectorAll('.dialog button')].find(b=>b.textContent.includes('${label}'));b.scrollIntoView();const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),off:b.disabled}`).then((b) => click(b.x, b.y).then(() => b));
  const code = () => js(`return document.querySelector('.mix-code').value`);
  const typeCode = async (c) => { await focusField('Mix code'); await key('Backspace'); for (const ch of c) await key(ch); };
  // A room worked on by hand must survive.
  await room(4);
  await js(`S().addItem(1,[0,-2000,0])`);
  await room(1);
  const byHand = await js(`return JSON.stringify(Object.values(S().edits))`);
  const toolbar = await js(`const r=[...document.querySelectorAll('.build-group button')].find(b=>b.textContent.includes('Randomizer')).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
  await click(toolbar.x, toolbar.y);
  check('the button opens the randomizer', /same code always makes the same mix/.test(await text('.dialog')));
  check('it says which room stays as it is', /Molten Lava, Room 2 stays as it is/.test(await text('.mix-note')), await text('.mix-note'));
  const first = await code();
  await press('New code');
  check('New code gives another code', first !== (await code()) && /^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(await code()), await code());
  await typeCode('7ZG0001A');
  check('a code with a typing mistake is explained', /typing mistake/.test(await text('.dialog .error')) && (await js(`return document.querySelector('.dialog .primary').disabled`)), await text('.dialog .error'));
  const wanted = '7ZRZ-7RSX';
  await typeCode(wanted.replace('-', '').toLowerCase());
  check('a code can be typed without dash and capitals', (await code()) === wanted && !(await text('.dialog .error')), await code());
  await shot('randomizer');
  const undos = await js(`return S().undoStack.length`);
  await press('Mix!');
  await until('the mix', `document.querySelector('.mix-done')`, 60000);
  await shot('randomizer-done');
  check('it says what was done', /rooms are mixed.*monkeys start somewhere else.*enemies were swapped/.test(await text('.mix-done')), await text('.mix-done'));
  check('the mix is one undo step', (await js(`return S().undoStack.length`)) === undos + 1);
  check('the room worked on by hand has not changed', (await js(`return JSON.stringify(Object.values(S().edits).filter(e=>e.area===4))`)) === byHand);
  const mixed = await js(`return JSON.stringify(Object.values(S().edits))`);
  check('the code is kept with it', await js(`return Object.values(S().edits).filter(e=>e.mix).length>1000&&Object.values(S().edits).every(e=>e.area===4||e.mix==='${wanted}')`));
  await press('Mix again');
  await until('the second mix', `document.querySelector('.mix-done')`, 60000);
  check('the same code gives the same mix', (await js(`return JSON.stringify(Object.values(S().edits))`)) === mixed);
  await js(`S().undo()`);
  check('undo goes back to the mix before', (await js(`return JSON.stringify(Object.values(S().edits))`)) === mixed);
  await press('Close');
  check('it closes', !(await js(`return document.querySelector('.dialog')`)));
  await sleep(1200);
  await js(`S().select(null)`);
  check('the project name says it is mixed', /· mixed · 1 change$/.test(await text('.project-name')), await text('.project-name'));
  await shot('mixed-fossil-field');
  check('monkeys stand at their new places', await js(`const m=Object.values(S().edits).filter(e=>e.type==='monkey'&&e.area===1&&e.node!==undefined);return m.length>0&&m.every(e=>window.__markers().some(x=>x.monkeyRow===e.index&&x.target.index===e.node&&x.pos.join()===S().scene.navNodes[e.node].join()&&x.label===e.name))`));
  for (const a of [2, 0x20, 0x14]) { await room(a); await sleep(1200); await shot(`mixed-${a}`); check(`room ${a} has no problem`, !(await text('.problem')), await text('.problem')); }
  // Changing something of the mix makes it one's own.
  await room(1);
  await js(`const m=window.__markers().find(m=>m.kind==='monkey'&&!m.addId);S().select(m.id);S().setMonkeyText(m,'name','Mine')`);
  check('a changed monkey is no longer the mix’s', await js(`return Object.values(S().edits).some(e=>e.name==='Mine'&&e.area===1&&!e.mix)`), await js(`return Object.values(S().edits).find(e=>e.name==='Mine')`));
  await js(`S().setMixOpen(true)`);
  await sleep(200);
  await press('Take the mix out');
  check('the mix can be taken out, one’s own changes stay', (await js(`return Object.values(S().edits).map(e=>e.name??e.kind).sort().join()`)) === 'Mine,item', await js(`return Object.values(S().edits).slice(0,4)`));
  await js(`S().undo();S().undo();S().undo()`);
  check('undo takes everything back', (await js(`return JSON.stringify(Object.values(S().edits))`)) === byHand, await js(`return Object.keys(S().edits).length`));
  await js(`S().setMixOpen(false)`);

  console.log('Another ground in a level as it is');
  await room(1);
  await js(`S().setLibrary(0x25);S().setAssetTab('look')`);
  await until('the grounds', `document.querySelectorAll('.ground-tile').length>0`);
  await js(`document.querySelector('.ground-tile').closest('button').click()`);
  await sleep(1200);
  check('a room that was not cleared takes another ground', await js(`return Object.values(S().edits).some(e=>e.type==='look'&&e.area===1&&e.ground?.from===0x25)`) && !(await text('.problem')), await text('.problem'));
  await shot('other-ground');
  },
  async random(mid) {
  console.log('Random levels');
  const text = (sel) => js(`return document.querySelector('${sel}')?.textContent ?? ''`);
  const press = async (label, within = '.dialog') => {
    const at = await js(`const b=[...document.querySelectorAll('${within} button')].find(b=>b.textContent.includes('${label}'));if(!b)return null;b.scrollIntoView();const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
    if (!at) return check(`a button “${label}”`, false);
    await click(at.x, at.y);
  };
  const choose = (label, value) => js(`const s=document.querySelector('select[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${value}');s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,80))`);
  const code = () => js(`return document.querySelector('.mix-code').value`);
  const typeCode = async (c) => { await focusField('Level code'); await key('Backspace'); for (const ch of c) await key(ch); };
  const edits = () => js(`return JSON.stringify(Object.values(S().edits))`);
  const made = async () => { await until('the new land', `!document.querySelector('.dialog .progress') && document.querySelector('.mix-done')`, 90000); };
  const shown = (what = 'the room to show') => until(what, `S().scene && document.querySelectorAll('.viewport-hint .hint-body').length===0`, 30000);

  await room(1);
  await js(`document.querySelector('.stage-head').click();await new Promise(r=>setTimeout(r,100))`);
  const old = await js(`return {batches:S().scene.batches.length,monkeys:document.querySelector('.room.selected .room-monkeys').textContent}`);
  await js(`S().addItem(1,[0,-2000,0])`);
  await press('Random Levels', '.build-group');
  check('the button opens the window for this level', /This level/.test(await text('.land-modes .on')) && /Grows completely new levels/.test(await text('.dialog')));
  await until('the rooms', `!document.querySelector('.dialog .primary').disabled`);
  check('it says that one’s own changes go', /What you changed in Fossil Field goes/.test(await text('.mix-note.warn')), await text('.dialog'));
  await typeCode('2ZG0001A');
  check('a code with a typing mistake is explained', !!(await text('.dialog .error')) && (await js(`return document.querySelector('.dialog .primary').disabled`)), await text('.dialog .error'));
  await choose('Kind of level', 'valley');
  await choose('In the style of', 'jungle');
  await choose('Size', 'small');
  const first = await code();
  await press('New code');
  check('New code gives another code', first !== (await code()) && /^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(await code()), await code());
  await typeCode(first.replace('-', '').toLowerCase());
  check('a code brings its choices along', (await code()) === first && (await js(`return document.querySelector('select[aria-label="In the style of"]').value`)) === 'jungle', await code());
  await shot('land-window');
  const before = await edits(), undos = await js(`return S().undoStack.length`);
  await press('Make it!');
  await made();
  await shot('land-made');
  check('it says what was made', /1 room is new/.test(await text('.mix-done')), await text('.dialog'));
  check('there is a map and a name', (await js(`return document.querySelectorAll('.land-map').length`)) === 1 && /instead of Fossil Field/.test(await text('.land-card')), await text('.land-card'));
  check('it is one undo step', (await js(`return S().undoStack.length`)) === undos + 1);
  const land = await edits();
  check('the code is kept with it, and one’s own changes are gone', await js(`return Object.values(S().edits).length>20&&Object.values(S().edits).every(e=>e.made==='${first}')`));
  await press('Close');
  await shown();
  await sleep(1500);
  await shot('land-room');
  check('the room has other land', (await js(`return S().scene.batches.length`)) !== old.batches || (await js(`return S().scene.markers.length`)) > 0);
  check('it has as many monkeys as before', (await js(`return document.querySelector('.room.selected .room-monkeys').textContent`)) === old.monkeys, await text('.room.selected .room-monkeys'));
  check('the level list shows its new name', /was Fossil Field/.test(await text('.stage.open .stage-name')) && /New land/.test(await text('.room.selected')) && !/Edited/.test(await text('.room.selected')), await text('.stage.open'));
  check('it counts as one change', /· 1 change$/.test(await text('.project-name')), await text('.project-name'));
  check('it can be built', !(await text('.problem')) && (await js(`return S().usage?.used>0`)), await text('.problem'));
  check('things stand on it', await js(`const m=window.__markers();return m.filter(x=>x.kind==='item').length>5&&m.some(x=>x.kind==='geometry'&&x.addId)&&m.some(x=>x.kind==='monkey')`));
  const starts = await js(`return window.__markers().filter(m=>m.kind==='start'||m.kind==='exit').map(m=>[m.kind,...S().markerPos(m)])`);
  check('ways in and out are on the land', starts.length > 0 && starts.every(([, , y]) => y < 0), starts);

  console.log('Working on a random level');
  await js(`const m=window.__markers().find(m=>m.kind==='item');S().moveMarker(m,[m.pos[0]+256,m.pos[1],m.pos[2]])`);
  check('a thing that was moved is one’s own', /Edited/.test(await text('.room.selected')) && (await js(`return Object.values(S().edits).filter(e=>!e.made).length`)) === 1 && /· 2 changes$/.test(await text('.project-name')), await text('.project-name'));
  const grown = await js(`return S().edits['land:1'].name`), field = () => js(`return document.querySelector('input[aria-label="Level name"]')?.value`);
  await js(`S().select(null)`);
  check('the level carries the name of its land', (await field()) === grown, await field());
  await js(`S().setLevelName(1,'My Valley')`);
  check('and can be given another', (await field()) === 'My Valley' && /^My Valley/.test(await text('.stage.open .stage-name')), await text('.stage.open .stage-name'));
  await js(`S().setLevelName(1,'')`);
  check('an empty name brings that of the land back', (await field()) === grown && !(await js(`return S().edits['stage:1']`)), await field());
  await js(`S().undo();S().undo()`);
  await js(`S().setAssetTab('objects')`);
  await until('objects to add', `document.querySelectorAll('.asset-card.object').length>0`);
  check('the room’s own objects can be brought back', /Original room/.test(await text('.asset-grid')), await text('.asset-grid'));
  await js(`S().setAssetTab('platforms');S().setLibrary(1)`);
  await until('the original pieces', `document.querySelectorAll('.asset-card.piece img').length>0`, 30000);
  await sleep(600);
  await shot('land-original-pieces');
  const placed = await js(`const m=S().scene.markers.find(m=>m.kind==='start'),p=S().library.markers.find(m=>m.kind==='geometry'&&!m.sky&&m.solid&&S().assets[1].pieces.some(q=>q.index===m.target.index));S().addScenery(p.target.index,[m.pos[0]+300,m.pos[1],m.pos[2]],0,undefined,1);const e=Object.values(S().edits).find(e=>e.kind==='scenery'&&!e.made);await new Promise(r=>setTimeout(r,1200));return {from:e?.from,problem:document.querySelector('.problem')?.textContent??''}`);
  check('a piece of the original room can be placed on it', placed.from === 1 && !placed.problem, placed);
  await js(`S().undo()`);
  await js(`S().setAssetTab('look');S().setLibrary(0x25)`);
  await until('grounds', `document.querySelectorAll('.ground-tile').length>0`);
  check('the ground belongs to the style', await js(`return document.querySelector('.ground-tile').closest('button').disabled`) && /belongs to its style/.test(await text('.asset-grid')), await text('.asset-grid'));
  await js(`S().setAssetTab('textures')`);
  await sleep(200);
  check('it says where its textures come from', /borrows its ground, walls and trees/.test(await text('.assetbar')), await text('.assetbar'));
  await js(`S().setAssetTab('things')`);
  const spot = await js(`return S().areaId`);
  await js(`S().setPlacing(3)`);
  await click(mid.x, mid.y + 30);
  check('a click places something on the new land', (await js(`return Object.values(S().edits).filter(e=>e.kind==='item'&&!e.made).length`)) === 2 && spot === 1);
  await js(`S().undo();S().undo()`);
  check('undo leaves the level as it was made', (await edits()) === land);

  console.log('Undo, saving, the randomizer');
  await js(`S().undo()`);
  await shown('the original land');
  check('undo brings the original land and one’s own changes back', (await edits()) === before && (await js(`return S().scene.batches.length`)) === old.batches);
  await js(`S().redo()`);
  await shown('the new land again');
  check('redo brings the new land', (await edits()) === land);
  await sleep(700);
  check('it is saved', JSON.stringify(savedEdits().map((e) => e.type).sort()) === JSON.stringify(JSON.parse(land).map((e) => e.type).sort()));
  await js(`S().setMixOpen(true)`);
  await sleep(200);
  check('the randomizer leaves it alone', /Fossil Field stays as it is: it is a random level/.test(await text('.mix-note')), await text('.mix-note'));
  await js(`S().setMixOpen(false)`);

  console.log('Platforms that move');
  await room(5);
  await js(`S().setLandOpen('level')`);
  await until('the rooms', `!document.querySelector('.dialog .primary').disabled`);
  await typeCode('FF104K7D');
  await choose('What to make', 'room');
  await press('Make it!');
  await made();
  const rides = await js(`return Object.values(S().edits).filter(e=>e.area===5&&e.motion).map(e=>e.id)`);
  check('the window says how many there are', rides.length > 0 && (await text('.land-card')).includes(rides.length === 1 ? '1 moving platform' : `${rides.length} moving platforms`), { rides, card: await text('.land-card') });
  check('the map shows them', await js(`const c=document.querySelector('.land-map'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(Math.abs(d[i]-199)<12&&Math.abs(d[i+1]-139)<12&&d[i+2]>240)n++;return n>${rides.length * 3}`));
  await shot('land-platforms');
  await press('Close');
  await shown();
  await js(`S().select('scenery-new-${rides[0]}')`);
  await sleep(400);
  check('each can be changed like any other', (await js(`return document.querySelector('.movement select')?.value`)) === 'path' && !(await text('.problem')), await text('.problem'));
  await shot('land-platform-chosen');
  await js(`S().undo()`);
  await shown('the room as it was');
  check('undo takes them away with the land', await js(`return !Object.values(S().edits).some(e=>e.area===5)`));

  console.log('One room of several, and the whole game');
  await room(5);
  await js(`S().setLandOpen('level')`);
  await until('the rooms', `!document.querySelector('.dialog .primary').disabled`);
  await choose('In the style of', 'snow');
  await choose('What to make', 'room');
  await press('Make it!');
  await made();
  check('only that room is new', await js(`const l=Object.values(S().edits).filter(e=>e.type==='land').map(e=>e.area).sort();return l.join()==='1,5'`), await js(`return Object.values(S().edits).filter(e=>e.type==='land').map(e=>e.area)`));
  const plan = await js(`return S().edits['land:5'].plan+S().edits['land:5'].name`);
  await press('Another way');
  await made();
  const next = await js(`const e=S().edits['land:5'];return {same:e.plan+e.name===${JSON.stringify(plan)},name:e.name,theme:e.theme}`);
  check('another way keeps style and name', !next.same && next.theme === 'snow' && plan.endsWith(next.name), next);
  await press('The whole game');
  await until('the list', `document.querySelectorAll('.land-list input').length>10`);
  check('the list tells what is new already', /Fossil Field now /.test(await text('.land-list')), (await text('.land-list')).slice(0, 200));
  await press('None');
  check('without levels, bosses and rides can still get new colours', !(await js(`return document.querySelector('.dialog .primary').disabled`)));
  await js(`document.querySelector('.land-colours input').click();await new Promise(r=>setTimeout(r,80))`);
  check('without levels there is nothing to make', await js(`return document.querySelector('.dialog .primary').disabled`));
  await js(`document.querySelector('.land-colours input').click();await new Promise(r=>setTimeout(r,80))`);
  await press('All');
  await shot('land-game');
  const steps = await js(`return S().undoStack.length`);
  await press('Make the game!');
  await until('some progress', `/Growing/.test(document.querySelector('.progress-label')?.textContent) && parseFloat(document.querySelector('.dialog .meter-fill').style.width)>8`, 60000);
  await shot('land-growing');
  await press('Stop after this room');
  await made();
  check('it can be stopped half way', /You stopped before the rest/.test(await text('.mix-done')) && (await js(`return document.querySelectorAll('.land-card').length`)) > 3, await text('.mix-done'));
  await shot('land-game-done');
  await js(`document.querySelector('.land-card').scrollIntoView({ block: 'start' })`);
  await sleep(200);
  await shot('land-game-cards');
  check('all of it is one undo step', (await js(`return S().undoStack.length`)) === steps + 1);
  await press('Show');
  await shown();
  check('Show goes to the room', !(await js(`return document.querySelector('.dialog')`)) && (await js(`return S().scene.areaId`)) === 1);
  await js(`S().setLandOpen('game')`);
  await sleep(200);
  await press('Take them all out');
  await shown('the original land');
  check('all of it can be taken out', (await js(`return Object.keys(S().edits).length`)) === 0);
  await js(`S().undo()`);
  check('and undo brings it back', (await js(`return Object.values(S().edits).filter(e=>e.type==='land').length`)) > 3);
  await press('Close');
  await js(`S().selectArea(5)`);
  await shown();
  await js(`window.confirm=()=>true;await S().freshLevel()`);
  await until('the fresh level', `S().isFresh()&&S().scene`);
  check('a fresh level takes the place of a random one', !(await js(`return S().edits['land:5']`)) && !(await text('.problem')), await text('.problem'));
  },
  async colours() {
  const text = (sel) => js(`return document.querySelector('${sel}')?.textContent ?? ''`);
  const press = async (label, within = '.dialog') => {
    const at = await js(`const b=[...document.querySelectorAll('${within} button')].find(b=>b.textContent.includes('${label}'));if(!b)return null;b.scrollIntoView({inline:'center',block:'nearest'});await new Promise(r=>setTimeout(r,120));const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
    if (!at) return check(`a button “${label}”`, false);
    await click(at.x, at.y);
  };
  const choose = (label, value) => js(`const s=document.querySelector('select[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${value}');s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,80))`);
  /** Average colour of what the room is made of, with its pictures. */
  const colour = () => js(`let n=0,c=[0,0,0];for(const b of S().scene.batches){if(!b.texture||b.sky)continue;for(let i=0;i<b.texture.length;i+=64){if(!b.texture[i+3])continue;n++;for(let k=0;k<3;k++)c[k]+=b.texture[i+k]}}return c.map(x=>Math.round(x/Math.max(1,n)))`);
  const far = (a, b) => Math.hypot(...a.map((x, k) => x - b[k]));
  const settled = async (was) => { for (let i = 0; i < 60 && far(await colour(), was) < 1; i++) await sleep(100); await sleep(500); return colour(); };

  console.log('Colours of a room');
  await room(0x58);
  await js(`S().setAssetTab('look')`);
  await until('the styles', `document.querySelectorAll('.style-card').length===20`, 30000);
  await sleep(600);
  const old = await colour();
  await shot('colours-before');
  await press('Snow', '.asset-grid');
  const snow = await settled(old);
  await shot('colours-snow');
  check('the Time Station takes the colours of a style', far(old, snow) > 8, { old, snow });
  check('the card is marked, and it is one change', (await js(`return document.querySelectorAll('.style-card.active').length`)) === 1 && /· 1 change$/.test(await text('.project-name')), await text('.project-name'));
  check('it can be built', !(await text('.problem')), await text('.problem'));
  await js(`S().undo()`);
  check('Undo brings the old colours back', far(await settled(snow), old) < 1);
  await js(`S().redo()`);
  await settled(old);
  await press('Original colours', '.asset-grid');
  check('so does “Original colours”', far(await settled(snow), old) < 1 && !(await js(`return S().edits['look:88']`)));

  console.log('Colours along with random levels');
  await press('Random Levels', '.build-group');
  await until('the window', `document.querySelector('.dialog .mix-note')`);
  await sleep(500);
  check('it says why the land has to stay', /has to keep its land/.test(await text('.dialog')), await text('.dialog'));
  await choose('In the style of', 'volcano');
  await shot('colours-window');
  await press('Make it!');
  await until('the new colours', `document.querySelector('.mix-done')`, 30000);
  check('it says what happened', /New colours are on/.test(await text('.mix-done')), await text('.mix-done'));
  await press('Close');
  const hot = await settled(old);
  await shot('colours-volcano');
  check('the room has them', far(old, hot) > 8 && (await js(`return S().edits['look:88'].colours==='volcano'&&!!S().edits['look:88'].made`)), { old, hot });
  await press('Random Levels', '.build-group');
  await until('the window', `document.querySelector('.dialog .primary')`);
  await sleep(400);
  await press('The whole game');
  check('the whole game offers them for all such rooms', /New colours for bosses, rides and the Time Station/.test(await text('.land-colours')), await text('.dialog'));
  await js(`document.querySelector('.land-colours').scrollIntoView()`);
  await shot('colours-game');
  await press('This level');
  await press('Take it out');
  check('they can be taken out again', far(await settled(hot), old) < 1 && !(await js(`return S().edits['look:88']`)), await js(`return S().edits['look:88']??null`));
  await press('Close');

  console.log('Sky and plants for a boss');
  await room(0x44);
  const mine = (what) => js(`return Object.values(S().edits).filter(e=>e.area===68&&(${what}))`), make = async (world) => {
    await press('Random Levels', '.build-group');
    await until('the window', `document.querySelector('.dialog .primary')`);
    await sleep(400);
    await choose('In the style of', world);
    await press('Make it!');
    await until('the new look', `!document.querySelector('.dialog .progress') && document.querySelector('.mix-done')`, 30000);
    await press('Close');
    await sleep(1200);
  };
  await make('beach');
  const plants = await mine(`e.type==='add'`), first = await mine(`e.type==='look'`);
  check('it gets the sky of the style and some plants', plants.length > 3 && first.length === 1 && first[0].sky !== undefined, { plants: plants.length, first });
  check('all of it is part of the random level, and not solid', [...plants, ...first].every((e) => e.made && !e.collision));
  check('each of the six rooms of the level counts as one change', /· 6 changes$/.test(await text('.project-name')), await text('.project-name'));
  check('it can be built', !(await text('.problem')), await text('.problem'));
  await shot('colours-ship');
  await make('snow');
  const next = await mine(`e.type==='add'`);
  check('another style takes the old plants away', next.length > 3 && !next.some((e) => plants.some((q) => q.from === e.from && q.template === e.template)), { next: next.length });
  await js(`S().undo()`);
  check('Undo brings the old ones back', JSON.stringify((await mine(`e.type==='add'`)).map((e) => e.id + e.from).sort()) === JSON.stringify(plants.map((e) => e.id + e.from).sort()));
  await js(`S().addScenery(0,[0,-4096,-5000],0,false)`);
  await sleep(300);
  await make('snow');
  const own = await mine(`e.type==='add'`), look = await mine(`e.type==='look'`);
  check('what was placed by hand stays and keeps the space', own.length === 1 && !own[0].made && look[0].colours === 'snow' && look[0].sky === undefined, { own, look });
  await press('Random Levels', '.build-group');
  await until('the window', `document.querySelector('.dialog .primary')`);
  await sleep(300);
  await press('Take it out');
  await press('Close');
  check('taking it out leaves what was placed by hand', (await mine('true')).length === 1);
  await js(`S().undo();S().undo();S().undo();S().undo();S().undo()`);
  await sleep(300);

  console.log('A new race');
  await room(0x13);
  await press('Random Levels', '.build-group');
  await until('the rooms', `!document.querySelector('.dialog .primary').disabled`);
  await sleep(300);
  await choose('In the style of', 'beach');
  await press('Make it!');
  await until('the new track', `!document.querySelector('.dialog .progress') && document.querySelector('.mix-done')`, 60000);
  check('a race gets a new track', /1 room is new/.test(await text('.mix-done')) && (await js(`return !!S().edits['land:19']?.finish`)), await text('.dialog'));
  await press('Close');
  await until('the track', `S().scene && window.__land?.shown() === S().edits['land:19'].plan`, 30000);
  await sleep(1500);
  await shot('race-track');
  await js(`S().setTool('land')`);
  await sleep(200);
  const goal = await js(`const f=S().edits['land:19'].finish.pos;return window.__land.cell(f[0],f[2])`);
  check('the finish has to stay', /has to stay/.test(await js(`return window.__land.stroke({tool:'lower',size:1,path:[${JSON.stringify(goal)}]})??''`)));
  const no = await js(`const c=window.__land.cell(0,0);let last='';for(let x=3;x<30;x+=3)for(let z=3;z<30;z+=3){last=window.__land.stroke({tool:'rock',size:8,path:[[x,z]]})??'';if(/Jake/.test(last))return last}return 'never'`);
  check('nobody can wall Jake in', /Jake/.test(no), no);
  check('it can be built', !(await text('.problem')), await text('.problem'));
  },
  async drawing(mid) {
  console.log('Drawing land');
  const text = (sel) => js(`return document.querySelector('${sel}')?.textContent ?? ''`);
  const press = async (label, within = 'body') => {
    const at = await js(`const b=[...document.querySelectorAll('${within} button')].find(b=>b.textContent.includes('${label}'));if(!b)return null;const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
    if (!at) return check(`a button “${label}”`, false);
    await click(at.x, at.y);
  };
  const landEdit = () => js(`return S().edits['land:2']`), plan = async () => (await landEdit()).plan;
  /** Until the drawn land has its real look. */
  const settled = async () => { await sleep(100); await until('the land as it is now', `S().scene?.areaId===2&&window.__land?.shown()===S().edits['land:2']?.plan`, 20000); await sleep(150); };
  const kinds = async () => js(`return window.__land.kinds()`);
  await press('Land', '.toolbar');
  check('the land of the original room cannot be drawn on, and it says what can', /cannot be drawn on/.test(await text('.dialog')) && (await js(`return document.querySelector('select[aria-label="Kind of level"]').value`)) === 'plain', await text('.dialog'));
  await until('the rooms', `!document.querySelector('.dialog .primary').disabled`);
  await js(`const s=document.querySelector('select[aria-label="In the style of"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'meadow');s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await press('Make it!', '.dialog');
  await until('the empty land', `document.querySelector('.mix-done')`, 60000);
  await press('Draw on it', '.dialog');
  await settled();
  check('the pencil is ready', (await js(`return S().tool`)) === 'land' && (await js(`return document.querySelectorAll('.land-tool').length`)) === 12);
  await shot('draw-empty');
  const before = await plan(), monkeys = await js(`return window.__markers().filter(m=>m.kind==='monkey').map(m=>S().markerPos(m))`), undos = await js(`return S().undoStack.length`);
  const view = await js(`return JSON.stringify(window.__viewport.view())`);
  await drag(mid.x - 90, mid.y + 40, mid.x + 60, mid.y + 40);
  await settled();
  let k = await kinds();
  check('dragging raises land, with walls around it', (await plan()) !== before && k.block > 6, k);
  check('it is one undo step, and the camera stays', (await js(`return S().undoStack.length`)) === undos + 1 && (await js(`return JSON.stringify(window.__viewport.view())`)) === view, [await js(`return S().undoStack.length`), undos]);
  check('the drawn land is one’s own', !(await landEdit()).made && (await js(`return S().scene.markers.length>0`)));
  await shot('draw-raised');
  await press('Slope', '.land-bar');
  check('a click chooses a tool and says what it does', /foot of a wall/.test(await text('.land-how')), await text('.land-how'));
  await js(`S().setPencil({tool:'water',size:4})`);
  await drag(mid.x - 40, mid.y + 150, mid.x + 100, mid.y + 150);
  await settled();
  k = await kinds();
  check('water can be drawn', k.liquid > 5, k);
  await js(`S().setPencil({tool:'pit'})`);
  const wet = await plan();
  await drag(mid.x - 90, mid.y + 60, mid.x - 60, mid.y + 60);
  check('pits and water do not mix, and it says why', (await plan()) === wet && /water or pits/.test(await text('.toast')), await text('.toast'));
  // A thing that stands there goes up with the land.
  const spot = await js(`const m=S().scene.markers.find(m=>m.kind==='monkey'),p=S().markerPos(m);return p`);
  await js(`S().addItem(1,[${spot[0]},${spot[1]}-110,${spot[2]}])`);
  const item = await js(`const e=Object.values(S().edits).find(e=>e.kind==='item'&&!e.made);return {id:e.id,y:e.pos[1]}`);
  await js(`window.__land.stroke({tool:'raise',size:5,path:[window.__land.cell(${spot[0]},${spot[2]})]})`);
  await settled();
  const lifted = await js(`return Object.values(S().edits).find(e=>e.id==='${item.id}').pos[1]`);
  check('what stands on the land goes up with it', item.y - lifted > 150 && item.y - lifted < 330, [item.y, lifted]);
  const now = await js(`return window.__markers().filter(m=>m.kind==='monkey').map(m=>S().markerPos(m))`);
  check('monkeys stay, or move to the nearest good place', now.length === monkeys.length && now.every((p) => p[1] < 0), now);
  check('it can be built', !(await text('.problem')) && (await js(`return S().usage?.used>0`)), await text('.problem'));
  await shot('draw-more');
  // Turning the view still works.
  const seen = await js(`return JSON.stringify(window.__viewport.view())`), same = await plan();
  send({ type: 'mouseMove', x: mid.x, y: mid.y }); send({ type: 'mouseDown', x: mid.x, y: mid.y, button: 'right', clickCount: 1 });
  for (let i = 1; i <= 8; i++) { send({ type: 'mouseMove', x: mid.x + i * 10, y: mid.y, button: 'right', modifiers: ['rightButtonDown'] }); await sleep(20); }
  send({ type: 'mouseUp', x: mid.x + 80, y: mid.y, button: 'right', clickCount: 1 });
  await sleep(300);
  check('a right-drag turns the view and draws nothing', (await js(`return JSON.stringify(window.__viewport.view())`)) !== seen && (await plan()) === same);
  // A pool nobody gets out of is pointed out, until it has a low bank.
  const strokes = await js(`return S().undoStack.length`);
  check('no warning without a trap', !(await text('.land-trap')), await text('.land-trap'));
  await js(`const c=window.__land.cell(${spot[0]},${spot[2]});window.__trapAt=c;for(let k=0;k<2;k++)window.__land.stroke({tool:'raise',size:7,path:[c]});window.__land.stroke({tool:'water',size:2,path:[c]})`);
  await sleep(500);
  check('a deep pool is pointed out', /does not get out/.test(await text('.land-trap')), await text('.land-trap'));
  await shot('draw-trap');
  await js(`const c=window.__trapAt;window.__land.stroke({tool:'level',size:2,path:[[c[0]+6*(c[0]>12?-1:1),c[1]],[c[0]+(c[0]>12?-1:1),c[1]]]})`);
  await sleep(500);
  check('a low way out settles it', !(await text('.land-trap')), await text('.land-trap'));
  await js(`while(S().undoStack.length>${strokes})S().undo()`);
  await settled();
  const all = await js(`return S().undoStack.length`);
  for (let i = undos; i < all; i++) await js(`S().undo()`);
  await settled();
  check('everything can be undone', (await plan()) === before && (await landEdit()).made?.length > 0);
  for (let i = undos; i < all; i++) await js(`S().redo()`);
  await settled();
  check('and done again', (await plan()) === same);
  await sleep(700);
  check('it is saved', savedEdits().find((e) => e.type === 'land')?.plan === same);
  await key('Escape');
  check('Esc puts the pencil away', (await js(`return S().tool`)) === 'select' && !(await js(`return document.querySelector('.land-bar')`)));
  await js(`S().setMixOpen(true)`);
  await sleep(200);
  await js(`S().setMixOpen(false);S().setLandOpen('level')`);
  await sleep(300);
  check('it warns before a random level takes the place of drawn land', /What you changed in Primordial Ooze goes/.test(await text('.mix-note.warn')), await text('.dialog'));
  await js(`S().setLandOpen(null)`);
  await js(`S().selectArea(4)`);
  await until('the other room', `S().scene?.areaId===4`);
  await js(`S().setTool('land')`);
  check('in a room without new land the window opens again', await js(`return S().landOpen==='draw'&&S().tool==='select'`));
  },
  async ordering() {
  console.log('Order of the levels');
  const text = (sel) => js(`return document.querySelector('${sel}')?.textContent ?? ''`);
  const press = async (label) => { const b = await js(`const b=[...document.querySelectorAll('.dialog button')].find(b=>b.textContent.includes('${label}'));const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`); await click(b.x, b.y); };
  const at = (place) => js(`const r=document.querySelector('[data-place="${place}"]').getBoundingClientRect();return {x:Math.round(r.x+90),y:Math.round(r.y+r.height/2)}`);
  const order = () => js(`return S().edits.order?.order ?? null`);
  const shown = () => js(`return [...document.querySelectorAll('[data-place]')].map(e=>e.querySelector('.order-name').firstChild.textContent)`);
  const listed = () => js(`return [...document.querySelectorAll('.stage-name')].slice(0,21).map(e=>e.firstChild.textContent)`);
  const b = await js(`const r=document.querySelector('.panel-title .title-btn').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
  await click(b.x, b.y);
  check('the button opens the level order', /Drag the levels into the order/.test(await text('.dialog')) && (await shown()).length === 18);
  check('it fits on the screen', await js(`const d=document.querySelector('.dialog');return d.scrollHeight<=d.clientHeight+1`), await js(`const d=document.querySelector('.dialog');return [d.scrollHeight,d.clientHeight,innerHeight]`));
  await shot('order');
  let a = await at(4), z = await at(1);
  await drag(a.x, a.y, z.x, z.y);
  check('a level can be dragged to another place', JSON.stringify(await order()) === '[1,5,2,3,4,6,8,9,10,11,12,13,15,16,17,20,21,22]', await order());
  check('it says which trainings come first', /Dark Ruins.*First: Water Net, Monkey Radar/.test(await text('[data-place="1"]')) && /up to 2 trainings/.test(await text('.dialog .mix-note')), await text('[data-place="1"]'));
  check('the list of levels follows', (await listed()).slice(0, 4).join() === 'Fossil Field,Dark Ruins,Primordial Ooze,Molten Lava', await listed());
  a = await at(0); z = await at(3);
  await drag(a.x, a.y, z.x, z.y);
  check('the first level stays', (await order())[0] === 1);
  a = await at(2); z = await at(0);
  await drag(a.x, a.y, z.x, z.y);
  check('nothing gets before it', JSON.stringify((await order()).slice(0, 3)) === '[1,2,5]', await order());
  await js(`document.querySelector('[data-place="1"]').focus()`);
  await key('Down'); await key('Down');
  check('the arrow keys move a level on and on', JSON.stringify((await order()).slice(0, 5)) === '[1,5,3,2,4]' && (await js(`return document.activeElement.dataset.place`)) === '3', await order());
  await js(`S().undo();S().undo();S().undo();S().undo()`);
  check('every move is one undo step', (await order()) === null && (await shown())[1] === 'Primordial Ooze');
  await press('Shuffle');
  const shuffled = await order();
  check('Shuffle gives a new order with every level once', [...shuffled].sort((x, y) => x - y).join() === '1,2,3,4,5,6,8,9,10,11,12,13,15,16,17,20,21,22' && shuffled.join() !== '1,2,3,4,5,6,8,9,10,11,12,13,15,16,17,20,21,22', shuffled);
  await shot('order-shuffled');
  await key('Escape');
  check('Escape closes it', !(await js(`return document.querySelector('.dialog')`)));
  check('the project counts one change', /· 1 change$/.test(await text('.project-name')), await text('.project-name'));
  await sleep(700);
  check('it is saved', JSON.stringify(savedEdits()) === JSON.stringify([{ type: 'order', order: shuffled }]), savedEdits());
  const built = await js(`return window.aee.build()`);
  check('a game with it builds', built.ok, built);
  await shot('order-list');

  console.log('Order of the levels in the randomizer');
  const typeCode = async (c) => { await focusField('Mix code'); await key('Backspace'); for (const ch of c) await key(ch); };
  await js(`S().setMixOpen(true)`);
  await until('the randomizer', `document.querySelector('.dialog')`);
  const only = async (name) => js(`for(const l of document.querySelectorAll('.mix-part')){const i=l.querySelector('input');if(i.checked!==(l.querySelector('b').textContent==='${name}'))i.click()}`);
  await only('Order of the levels');
  check('an order made by hand stays', /stay in the order you gave them/.test(await text('.dialog .mix-note')) && (await js(`return document.querySelector('.dialog .primary').disabled`)), await text('.dialog .mix-note'));
  await js(`S().undo()`);
  await sleep(100);
  const code = await js(`return document.querySelector('.mix-code').value`);
  await press('Mix!');
  await until('the mix', `document.querySelector('.mix-done')`, 60000);
  const mixed = await order();
  check('the randomizer shuffles the levels alone', /levels are in a new order/.test(await text('.mix-done')) && (await js(`return Object.keys(S().edits).join()`)) === 'order' && (await js(`return S().edits.order.mix`)) === code, await text('.mix-done'));
  await shot('order-mixed');
  await js(`S().unmix()`);
  check('the mix can be taken out', (await order()) === null);
  await typeCode(code.replace('-', ''));
  await press('Mix!');
  await until('the second mix', `S().edits.order`, 60000);
  check('the same code gives the same order', JSON.stringify(await order()) === JSON.stringify(mixed));
  const scope = (v) => js(`const s=document.querySelector('select[aria-label="What to mix"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${v}');s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await scope('room');
  check('one room has no order', await js(`return document.querySelector('.dialog .primary').disabled && [...document.querySelectorAll('.mix-part')].at(-1).querySelector('input').disabled`));
  await scope('game');
  await js(`for(const i of document.querySelectorAll('.mix-part input'))if(!i.checked)i.click()`);
  await press('Mix again');
  await until('the mix of everything', `Object.keys(S().edits).length>1000`, 60000);
  await until('its report', `document.querySelector('.mix-done')`);
  check('everything can be mixed together', /rooms are mixed.*\d+ levels trade places/.test(await text('.mix-done')) && JSON.stringify(await order()) === JSON.stringify(mixed) && (await js(`return new Set(Object.values(S().edits).map(e=>e.mix)).size`)) === 1, await text('.mix-done'));
  await shot('mix-all');
  const all = await js(`return window.aee.build()`);
  check('a game with everything mixed builds', all.ok, all);
  await press('Close');
  },
  async moving() {
  const at = async (p) => { const q = await js(`return window.__viewport.project(${JSON.stringify(p)})`); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  const steps = () => js(`return S().undoStack.length`);
  const last = () => js(`return Object.values(S().edits).filter(e=>e.type==='add').at(-1)`);
  const pick = (label, v) => js(`const s=document.querySelector('.movement select[aria-label="${label}"]');if(!s)return false;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${v}');s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,120));return true`);
  const choices = (label) => js(`return [...document.querySelectorAll('.movement select[aria-label="${label}"] option')].map(o=>o.value)`);
  const press = (t) => js(`const b=[...document.querySelectorAll('.movement button')].find(b=>b.textContent.includes(${JSON.stringify(t)}));if(!b||b.disabled)return false;b.click();await new Promise(r=>setTimeout(r,120));return true`);
  const type = async (label, n) => { await focusField(label); await key('Backspace'); for (const k of String(n)) await key(k); await key('Return'); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  console.log('A platform of its own');
  await room(2);
  await js(`S().addScenery(122,[4096,-3400,-1536]);window.__viewport.look([4096,-5200,3200],[4096,-3700,-1536])`);
  await sleep(700);
  let e = await last();
  check('a new piece stands still', !e.motion && (await js(`return document.querySelector('.movement select')?.value`)) === 'still', e);
  let n = await steps();
  await pick('Movement', 'path');
  e = await last();
  check('told to go to and fro, it goes up when Spike steps on it', same(e.motion, { how: 'path', stops: [[0, -768, 0]], back: 'same', speed: 700, wait: 1, start: 'step' }), e.motion);
  check('…as one step', (await steps()) === n + 1);
  await sleep(400);
  await shot('move-path');
  const home = e.pos;
  let from = await at([home[0], home[1] - 768, home[2]]), to = await at([home[0] + 1200, home[1] - 768, home[2]]);
  n = await steps();
  await drag(from.x, from.y, to.x, to.y);
  e = await last();
  check('the ball is dragged to where it should go', Math.abs(e.motion.stops[0][0] - 1200) < 200 && e.motion.stops[0][1] === -768 && same(e.pos, home), e);
  check('…as one step, on the grid', (await steps()) === n + 1 && (home[0] + e.motion.stops[0][0]) % 64 === 0, e.motion.stops);
  const stop = e.motion.stops[0];
  // The arrow stands above the ball, at the same distance on the screen from everywhere.
  const ball = await at([home[0] + stop[0], home[1] + stop[1], home[2] + stop[2]]);
  let arrow = null;
  for (let y = ball.y - 8; y > ball.y - 60 && !arrow; y -= 4) {
    send({ type: 'mouseMove', x: ball.x, y }); await sleep(50);
    if (await js(`return window.__viewport.stopAt(${ball.x},${y})?.lift`)) arrow = { x: ball.x, y: y - 3 };
  }
  check('there is an arrow above the ball', !!arrow);
  if (arrow) {
    await drag(arrow.x, arrow.y, arrow.x, arrow.y - 50);
    e = await last();
    check('the arrow lifts the place', e.motion.stops[0][1] < stop[1] - 100 && e.motion.stops[0][0] === stop[0] && e.motion.stops[0][2] === stop[2], e.motion.stops);
    await js(`S().undo()`);
  }
  check('undo puts the place back', same((await last()).motion.stops, [stop]));

  console.log('Its details');
  await js(`S().select('scenery-new-${e.id}')`);
  await sleep(150);
  await press('Add a place');
  e = await last();
  check('a second place goes on in the same direction', same(e.motion.stops[1], stop.map((c) => c * 2)), e.motion.stops);
  await pick('Then', 'straight');
  await type('Speed', 1200);
  await type('Waits', 0.5);
  await pick('Starts', 'near');
  e = await last();
  check('speed, rest, way back and start can be chosen', same([e.motion.back, e.motion.speed, e.motion.wait, e.motion.start, e.motion.near], ['straight', 1200, 0.5, 'near', 1500]), e.motion);
  await type('Place 2: Up', 300);
  check('up is up', (await last()).motion.stops[1][1] === -300, (await last()).motion.stops);
  await js(`document.activeElement.blur()`);
  await sleep(300);
  await shot('move-places');
  await press('Remove');
  check('a place can be taken out', (await last()).motion.stops.length === 1);
  await js(`S().duplicateSelection()`);
  await sleep(150);
  check('a copy moves too', same((await last()).motion.stops, [stop.map((c) => c * 2).map((c, k) => (k === 1 ? -300 : c))]) && (await last()).id !== e.id, (await last()).motion);
  await js(`S().deleteSelection()`);
  await js(`S().select('scenery-new-${e.id}')`);
  await sleep(150);
  await pick('Movement', 'circle');
  await pick('Circle', 'x');
  await sleep(300);
  await shot('move-circle');
  e = await last();
  check('a standing circle has its middle above', same(e.motion.centre, [0, -768, 0]) && e.motion.plane === 'x', e.motion);
  from = await at([home[0], home[1] - 768, home[2]]); to = await at([home[0] + 704, home[1] - 1024, home[2]]);
  await drag(from.x, from.y, to.x, to.y);
  e = await last();
  check('its middle is dragged in the plane of the circle', Math.abs(e.motion.centre[0] - 704) < 70 && Math.abs(e.motion.centre[1] + 1024) < 70 && e.motion.centre[2] === 0, e.motion);
  n = await steps();
  await press('+3');
  const wheel = await js(`return Object.values(S().edits).filter(e=>e.motion?.how==='circle')`), hub = wheel.map((w) => w.pos.map((c, k) => c + w.motion.centre[k]));
  check('four of it share a circle', wheel.length === 4 && hub.every((h) => h.every((c, k) => Math.abs(c - hub[0][k]) <= 1)) && new Set(wheel.map((w) => w.pos.join())).size === 4 && (await steps()) === n + 1, wheel);
  await sleep(300);
  await shot('move-wheel');
  await js(`S().undo()`);
  check('this piece can fall and be pushed', same(await choices('Movement'), ['still', 'path', 'circle', 'fall', 'push']), await choices('Movement'));
  await pick('Movement', 'fall');
  await sleep(1200);
  await shot('move-fall');
  e = await last();
  check('it falls when stepped on, and comes back', same(e.motion, { how: 'fall', start: 'step', delay: 0.7, back: 4000 }), e.motion);
  await js(`S().setSolid('${e.id}',false)`);
  await sleep(150);
  e = await last();
  check('what nobody can step on falls when he comes near', e.motion.start === 'near' && !(await choices('Starts')).includes('step'), [e.motion, await choices('Starts')]);
  await js(`S().undo()`);
  await pick('Movement', 'push');
  check('it can be something to push', (await last()).motion.how === 'push');
  await pick('Movement', 'still');
  check('and stand still again', !(await last()).motion);

  console.log('Boxes and things of the game');
  await js(`S().addBox('solid',[2600,-4600,0],[256,64,256])`);
  await sleep(150);
  await pick('Movement', 'path');
  await press('Along X');
  e = await last();
  check('a box moves too', e.kind === 'volume' && same(e.motion.stops, [[768, 0, 0]]), e);
  await js(`S().undo();S().undo();S().undo()`);
  await sleep(150);
  await room(3);
  const raft = await js(`return window.__markers().find(m=>m.kind==='geometry'&&!m.addId&&m.target.index===89)`);
  check('a platform of the game shows what it does', raft.own?.way.legs.length === 8 && raft.motion?.how === 'path' && raft.motion.stops.length === 3, raft);
  await js(`S().select('${raft.id}');window.__viewport.look([${raft.pos[0]},${raft.pos[1] - 3000},${raft.pos[2] + 5000}],${JSON.stringify(raft.pos)})`);
  await sleep(500);
  await shot('move-original');
  await pick('Starts', 'step');
  e = await js(`return S().edits['motion:3:instance:89']`);
  check('it can wait for Spike and still go exactly as in the game', e?.motion.how === 'own' && e.motion.start === 'step' && same(e.motion.way, raft.own.way), e);
  await js(`S().undo()`);
  await sleep(150);
  n = await steps();
  await type('Speed', 500);
  e = await js(`return S().edits['motion:3:instance:89']`);
  check('its movement can be changed', e?.motion.speed === 500 && same(e.motion.stops, raft.motion.stops) && (await steps()) === n + 1, e);
  await press('Original movement');
  check('and given back', !(await js(`return S().edits['motion:3:instance:89']`)));
  await js(`S().duplicateSelection()`);
  await sleep(150);
  e = await last();
  check('a copy of it moves exactly as it does', e.template === 89 && same(e.motion, raft.own), e);
  await js(`S().undo()`);
  await room(2);
  await js(`S().setLibrary(3);S().setAssetTab('platforms')`);
  await until('pieces of the other room', `document.querySelectorAll('.asset-grid .asset-card').length>5`);
  await sleep(300);
  check('the library lists what moves first', /^Moving/.test(await js(`return document.querySelector('.asset-grid')?.textContent.trim() ?? ''`)), await js(`return document.querySelector('.asset-grid')?.textContent.trim().slice(0,80)`));
  await shot('move-library');
  await js(`S().addScenery(89,[5600,-3400,-1536],undefined,undefined,3)`);
  e = await last();
  check('one from another room keeps moving', e.from === 3 && same(e.motion, raft.own), e);
  await until('saved', `true`);
  await sleep(1200);
  check('movements are saved', savedEdits().some((x) => x.from === 3 && same(x.motion, raft.own)), savedEdits());
  const r = await js(`return window.aee.build()`);
  check('the game builds', r.ok, r);
  },
  async bars() {
  const at = async (p) => { const q = await js(`return window.__viewport.project(${JSON.stringify(p)})`); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  const steps = () => js(`return S().undoStack.length`);
  const last = () => js(`return Object.values(S().edits).filter(e=>e.type==='add'&&e.kind==='bar').at(-1)`);
  const text = (sel) => js(`return document.querySelector('${sel}')?.textContent ?? ''`);
  const pick = (label, v) => js(`const s=document.querySelector('select[aria-label="${label}"]');if(!s)return false;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${v}');s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,120));return true`);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  await room(1);
  await js(`await S().freshLevel();S().select(null);window.__viewport.look([0,-5200,-5200],[0,-1536,0])`);
  await js(`S().setAssetTab('boxes')`);
  await sleep(700);

  console.log('A bar from the library');
  const cards = await js(`return [...document.querySelectorAll('.asset-card')].map(b=>b.textContent.trim())`);
  check('four kinds of boxes and five of bars', cards.length === 9, cards);
  const c = await js(`const b=[...document.querySelectorAll('.asset-card')].find(b=>b.textContent.includes('Steel'));b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`);
  let to = await at([0, -1536, 0]), n = await steps();
  await shot('bars-library');
  await drag(c.x, c.y, to.x, to.y);
  let e = await last();
  check('it hangs above where it is dropped, in reach of a jump', e?.look === 'steel' && e.length === 1024 && e.turn === 0 && e.pos[1] === -1536 - 448 && Math.abs(e.pos[0]) < 200 && Math.abs(e.pos[2]) < 200, e);
  check('…as one step', (await steps()) === n + 1);
  await sleep(300);
  check('it says that one jump is enough', /448 above the ground: one jump is enough/.test(await text('.panel.right')), await text('.panel.right'));
  await shot('bar-selected');

  console.log('Its size and place');
  const right = (b) => [b.pos[0] + b.length / 2, b.pos[1], b.pos[2]], left = (b) => [b.pos[0] - b.length / 2, b.pos[1], b.pos[2]];
  let from = await at(right(e));
  to = await at([right(e)[0] + 900, e.pos[1], e.pos[2]]);
  n = await steps();
  await drag(from.x, from.y, to.x, to.y);
  const long = await last();
  check('the handle at its end makes it longer', long.length > e.length + 500 && Math.abs(left(long)[0] - left(e)[0]) <= 1 && long.pos[1] === e.pos[1] && long.pos[2] === e.pos[2], { e, long });
  check('…in one step', (await steps()) === n + 1);
  from = await at([long.pos[0] + 100, long.pos[1], long.pos[2]]); to = await at([long.pos[0] + 100, long.pos[1], long.pos[2] + 1000]);
  await drag(from.x, from.y, to.x, to.y);
  const moved = await last();
  check('the bar itself is dragged, at its height', Math.abs(moved.pos[2] - long.pos[2] - 1000) < 250 && moved.pos[1] === long.pos[1] && moved.length === long.length, { long, moved });
  await js(`S().turnSelection()`);
  await sleep(300);
  check('R turns it by half a quarter', (await last()).turn === 1);
  await shot('bar-diagonal');
  await js(`S().setBar('${e.id}',{length:99999})`);
  check('it is never longer than the game can do', (await last()).length === 8192, await last());
  await js(`for(let i=0;i<4;i++)S().undo()`);
  check('undo goes back to the first bar', same(await last(), e), await last());

  console.log('Its look and its way');
  await js(`S().select('bar-new-${e.id}')`);
  await sleep(150);
  check('the look can be chosen', (await pick('Look', 'stripes')) && (await last()).look === 'stripes', await last());
  check('the direction too', (await pick('Direction', '2')) && (await last()).turn === 2, await last());
  await pick('Movement', 'path');
  e = await last();
  check('it can move, and then always does', e.motion?.how === 'path' && (e.motion.start ?? 'always') === 'always', e.motion);
  check('what the game cannot do with bars is not offered', !(await js(`return !!document.querySelector('.movement select[aria-label="Starts"]')`)) && same(await js(`return [...document.querySelectorAll('.movement select[aria-label="Movement"] option')].map(o=>o.value)`), ['still', 'path', 'circle']), await js(`return [...document.querySelectorAll('.movement select')].map(s=>s.getAttribute('aria-label')+':'+[...s.options].map(o=>o.value))`));
  await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Dismiss')?.click();const v=window.__viewport.view();window.__back=v;window.__viewport.look([1500,-3000,-1700],[0,-2050,150])`);
  await sleep(700);
  await shot('bar-moving');
  await js(`window.__viewport.look(window.__back.from,window.__back.at)`);
  await sleep(200);
  await js(`S().duplicateSelection()`);
  const twin = await last();
  check('a copy has the same look and way', twin.id !== e.id && twin.look === 'stripes' && twin.turn === 2 && same(twin.motion, e.motion) && !same(twin.pos, e.pos), twin);
  await js(`S().deleteSelection()`);
  check('it can be deleted', (await last()).id === e.id);
  await js(`S().select('bar-new-${e.id}')`);
  await js(`S().setBar('${e.id}',{});const p=S().edits['add:1:bar:${e.id}'].pos;S().moveMarker(window.__markers().find(m=>m.addId==='${e.id}'),[p[0],p[1]+300,p[2]])`);
  await sleep(200);
  check('it warns when it hangs too low', /Too low/.test(await text('.panel.right')), await text('.panel.right'));
  await js(`S().undo()`);
  await js(`S().addBar([1500,-1984,1500],{length:2000,turn:3,look:'hidden'})`);
  await sleep(1200);
  await shot('bar-hidden');
  check('bars are saved', savedEdits().filter((x) => x.kind === 'bar').length === 2, savedEdits().filter((x) => x.kind === 'bar'));
  let r = await js(`return window.aee.build()`);
  check('the game builds', r.ok, r);

  console.log('The bars of the game');
  await room(0x5a);
  check('they are known as bars', (await js(`return window.__markers().filter(m=>m.kind==='bar').length`)) === 2);
  await js(`const m=window.__markers().find(m=>m.kind==='bar');S().select(m.id)`);
  await sleep(300);
  check('and explained', /One of the game’s own/.test(await text('.panel.right')), await text('.panel.right'));
  await shot('bar-original');
  n = await js(`return Object.keys(S().edits).length`);
  await js(`S().duplicateSelection()`);
  e = await last();
  check('a copy of one can be seen', e.area === 0x5a && e.look === 'steel' && e.length === 1920, e);
  await js(`S().undo();const m=window.__markers().find(m=>m.kind==='bar');S().select(m.id);S().deleteSelection()`);
  check('one can be taken away', (await js(`return window.__markers().filter(m=>m.kind==='bar').length`)) === 1 && (await js(`return Object.keys(S().edits).length`)) === n + 1);
  r = await js(`return window.aee.build()`);
  check('this builds too', r.ok, r);
  },
  async projects() {
  console.log('Textures');
  await room(3);
  await js(`S().setAssetTab('textures')`);
  await until('textures', `S().textures?.length`);
  const wrong = path.join(tmp, 'wrong.png');
  fs.writeFileSync(wrong, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [wrong] });
  await js(`await S().textureAction('replace',0)`);
  check('a wrong-sized image is explained', /1×1; this texture needs/.test(await js(`return S().toast?.message ?? ''`)), await js(`return S().toast?.message`));
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  await js(`S().setToast(null);await S().textureAction('replace',0)`);
  check('cancelling says nothing', (await js(`return S().toast`)) === null);
  for (const t of ['objects', 'platforms', 'boxes', 'things']) { await js(`S().setAssetTab('${t}')`); await shot(`library-${t}`); }

  console.log('Projects');
  for (let i = 0; i < 12; i++) await js(`S().addItem(1,[${i},0,0])`);
  const other = path.join(tmp, 'Second');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: other });
  await js(`await S().changeProject('new')`);
  check('a new project starts empty', await js(`return S().project.name==='Second' && Object.keys(S().edits).length===0 && S().undoStack.length===0`));
  await js(`await S().changeProject('new')`);
  check('an existing project is never replaced', /already something called/.test(await js(`return S().toast?.message ?? ''`)));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [projectDir] });
  await js(`await S().changeProject('open')`);
  check('opening the first project brings its edits back', await js(`return S().project.name==='UI Test' && Object.keys(S().edits).length>10`));

  console.log('Building');
  await js(`S().setAssetTab('things');await S().buildGame(false)`);
  const t = await js(`return S().toast`);
  check('the project builds', t.ok, t);
  check('the result can be shown in Finder', await js(`return document.querySelector('.toast')?.textContent.includes('Show in Finder')`));
  await shot('built');

  console.log('Closing');
  await js(`S().addItem(1,[1,2,3])`);
  win.close(); // well inside the autosave delay
  await sleep(500);
  check('the last edit is saved when the window closes at once', savedEdits().some((e) => e.type === 'add' && e.kind === 'item' && e.pos.join() === '1,2,3'));
  app.emit('activate');
  await sleep(300);
  win = BrowserWindow.getAllWindows()[0];
  await until('the game to open again in a new window', `S().game && S().project`, 60000);
  await room(1);
  check('the editor works again after reopening its window', await js(`return S().scene.batches.length>0`));
  },
};

app.on('browser-window-created', (_e, w) => { win ??= w; });
app.whenReady().then(async () => {
  await sleep(1500);
  const errors = [];
  // Fields react to losing the focus, which a window in the background would never report.
  win.webContents.debugger.attach();
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  try {
    await PARTS[part](await open());
  } catch (e) {
    check('no exception', false, String(e?.stack ?? e));
  }
  check('no errors in the window', errors.length === 0, errors.slice(0, 5));
  console.log(`\n${passed} passed, ${failed} failed`);
  app.on('will-quit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* still in use */ } });
  app.exit(failed ? 1 : 0);
});
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } });

require('../out/main/index.js');
