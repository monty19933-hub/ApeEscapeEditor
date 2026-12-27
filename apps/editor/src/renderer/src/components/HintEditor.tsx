import { useEffect, useMemo, useRef, useState } from 'react';
import { HINT_PICTURES, HINT_ROWS, HINT_ROW_HEIGHT, hintGlyphCell, hintProblem, hintRows, splitHintPage } from '@aee/core/src/formats/hintText';
import type { HintPage, HintRobotKind, HintSpeaker, SceneMarker } from '@shared/api';
import { useEditor } from '../state/store';
import { NumberField } from './Fields';

/** The box as the game draws it, in its own pixels (which are taller than wide). */
const BOX = { w: 197, h: 162, textX: 16, textY: 16, firstLine: 32, pixelAspect: 1.23 };
const SCALE = 2;

const fonts = new Map<string, Promise<HTMLImageElement>>();
const loadFont = (url: string) => {
  let f = fonts.get(url);
  if (!f) {
    fonts.set(url, (f = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    })));
  }
  return f;
};

function draw(c: CanvasRenderingContext2D, font: HTMLImageElement, page: HintPage) {
  c.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, BOX.w, BOX.h);
  c.fillStyle = '#1d4f5e';
  c.fillRect(0, 0, BOX.w, BOX.h);
  c.fillStyle = '#7fb4bd66';
  for (let i = 0; i < HINT_ROWS - 1; i++) c.fillRect(8, BOX.firstLine + i * HINT_ROW_HEIGHT, BOX.w - 16, 1);
  for (const y of [0, BOX.h - 5]) {
    for (let x = -10; x < BOX.w; x += 10) {
      c.fillStyle = (x / 10) & 1 ? '#2430d8' : '#d8203a';
      c.beginPath();
      c.moveTo(x, y + 5); c.lineTo(x + 5, y); c.lineTo(x + 15, y); c.lineTo(x + 10, y + 5);
      c.fill();
    }
  }
  hintRows(page).slice(0, HINT_ROWS).forEach((row, r) => {
    let x = BOX.textX;
    const y = BOX.textY + r * HINT_ROW_HEIGHT;
    for (const g of row) {
      const s = hintGlyphCell(g);
      const picture = s.h !== 16;
      if (g.key !== ' ') c.drawImage(font, s.x, s.y, s.w, s.h, picture ? x - (g.key.length > 9 || g.key === '{natalie}' ? 4 : 0) : x, picture ? y - 1 : y, s.w, s.h);
      x += g.width;
    }
  });
}

/** A page as it will look in the game, in the game's own letters. */
function HintPreview({ page }: { page: HintPage }) {
  const url = useEditor((s) => s.game?.hintFont);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    loadFont(url).then((font) => {
      const c = ref.current?.getContext('2d');
      if (live && c) draw(c, font, page);
    }, () => {});
    return () => { live = false; };
  }, [url, page]);
  return <canvas ref={ref} className="hint-preview" width={BOX.w * SCALE} height={BOX.h * SCALE} style={{ aspectRatio: `${BOX.w} / ${BOX.h * BOX.pixelAspect}` }} aria-label="How the page looks in the game" />;
}

const KINDS: { value: HintRobotKind; label: string }[] = [
  { value: 'hint', label: 'Talks when near' },
  { value: 'tip', label: 'Talks when touched' },
  { value: 'gift', label: 'Gives cookies' },
];
const SPEAKERS: { value: HintSpeaker; label: string }[] = [
  { value: 'professor', label: 'The Professor' },
  { value: 'natalie', label: 'Natalie' },
  { value: 'none', label: 'Nobody' },
];
const PICTURE_LABEL: Record<string, string> = {
  circle: '○ button', triangle: '△ button', square: '□ button', cross: '✕ button', start: 'START button', select: 'SELECT button', stick: 'Analog stick', professor: 'The Professor', natalie: 'Natalie',
};

/** What the selected hint robot does and says. */
export function HintFields({ marker }: { marker: SceneMarker }) {
  const setHint = useEditor((s) => s.setHint);
  const info = marker.hint!;
  return (
    <>
      <div className="prop">
        <span className="prop-label">Does</span>
        <select className="chip" aria-label="What the robot does" value={info.robot} onChange={(e) => setHint(marker, { robot: e.target.value as HintRobotKind })}>
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
      </div>
      <div className="prop">
        <span className="prop-label">Direction</span>
        <span className="prop-value nowrap">
          <NumberField label="Direction in degrees" min={-360} max={360} step={45} value={Math.round(info.angle * 360 / 4096)} onCommit={(n) => setHint(marker, { angle: Math.round(n * 4096 / 360) & 4095 }, 'Turn hint robot')} />°
        </span>
      </div>
      {info.robot === 'gift' && <div className="note">Throws out three cookies each time Spike hits it.</div>}
      {info.robot !== 'gift' && <HintPages key={marker.id} marker={marker} pages={info.pages} />}
    </>
  );
}

function HintPages({ marker, pages }: { marker: SceneMarker; pages: HintPage[] }) {
  const setHint = useEditor((s) => s.setHint);
  const [at, setAt] = useState(0);
  // Typing changes the preview at once and the project when you leave the field: one undo step.
  const [draft, setDraft] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const index = Math.min(at, pages.length - 1);
  const saved = pages[index];
  const page = useMemo(() => (draft === null ? saved : { ...saved, text: draft }), [draft, saved]);
  if (!page) return null;
  const write = (next: HintPage[], label?: string) => { setDraft(null); setHint(marker, { pages: next }, label ?? 'Change hint text'); };
  const withPage = (p: HintPage) => pages.map((q, i) => (i === index ? p : q));
  const commit = () => {
    if (draft !== null && draft !== saved.text) write(withPage(page));
    else setDraft(null);
  };
  const insert = (name: string) => {
    const el = area.current;
    const [from, to] = el ? [el.selectionStart, el.selectionEnd] : [page.text.length, page.text.length];
    write(withPage({ ...page, text: `${page.text.slice(0, from)}{${name}}${page.text.slice(to)}` }));
  };
  const rows = hintRows(page).length;
  const problem = rows > HINT_ROWS ? undefined : hintProblem(pages.map((p, i) => (i === index ? page : p)));
  return (
    <div className="hint-pages">
      <div className="hint-tabs">
        {pages.map((_, i) => <button key={i} className={`hint-tab ${i === index ? 'active' : ''}`} onClick={() => setAt(i)}>{pages.length > 1 ? i + 1 : 'Text'}</button>)}
        <button className="hint-tab" title="Add a page after this one" onClick={() => { write([...pages.slice(0, index + 1), { speaker: saved.speaker, text: '' }, ...pages.slice(index + 1)], 'Add hint page'); setAt(index + 1); }}>+ Page</button>
        {pages.length > 1 && <button className="hint-tab right" title="Delete this page" onClick={() => { write(pages.filter((_, i) => i !== index), 'Delete hint page'); setAt(Math.max(0, index - 1)); }}>Delete page</button>}
      </div>
      <HintPreview page={page} />
      <textarea
        ref={area} className="hint-text" aria-label="What the robot says" rows={5} spellCheck value={page.text}
        placeholder="What should it say?"
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); } }}
      />
      {rows > HINT_ROWS && (
        <div className="note warn">
          {rows} lines, but the box shows {HINT_ROWS}. <button className="link" onMouseDown={(e) => e.preventDefault()} onClick={() => write([...pages.slice(0, index), ...splitHintPage(page), ...pages.slice(index + 1)], 'Split hint page')}>Move the rest to a new page</button>
        </div>
      )}
      {problem && <div className="note warn">{problem}</div>}
      <div className="row-buttons">
        <select className="chip" aria-label="Who is talking" value={page.speaker} onChange={(e) => write(withPage({ ...page, speaker: e.target.value as HintSpeaker }), 'Change speaker')}>
          {SPEAKERS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <select className="chip" aria-label="Insert a picture" value="" onChange={(e) => insert(e.target.value)}>
          <option value="" disabled>Picture…</option>
          {HINT_PICTURES.map((k) => <option key={k} value={k}>{PICTURE_LABEL[k] ?? `${k} button`}</option>)}
        </select>
      </div>
    </div>
  );
}
