import { useCallback, useEffect } from 'react';
import { errorText, useEditor } from './state/store';
import { isTyping } from './keys';
import type { SurfaceName } from '@shared/api';
import { AssetBar, Inspector, LevelBrowser, Toolbar } from './components/Panels';
import { Viewport } from './viewport/Viewport';
import { RandomLevels } from './components/RandomLevels';
import { LevelOrder } from './components/LevelOrder';
import { Randomizer } from './components/Randomizer';
import { Toast } from './components/Toast';

function Welcome({ onOpen }: { onOpen(): void }) {
  const loading = useEditor((s) => s.loading);
  const error = useEditor((s) => s.error);
  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="welcome-logo">🐒</div>
        <h1>Ape Escape Editor</h1>
        <p>Open your own copy of <b>Ape Escape</b> (PlayStation, USA) to start building levels.
          Your original disc image is never changed. Every edit is built into a separate, playable copy.</p>
        {loading ? (
          <div className="progress">
            <div className="progress-label">{loading.label}</div>
            <div className="meter big"><div className="meter-fill" style={{ width: `${loading.fraction * 100}%` }} /></div>
          </div>
        ) : (
          <button className="primary" onClick={onOpen}>Open Game Image (.cue)…</button>
        )}
        {error && <div className="error">{error}</div>}
      </div>
    </div>
  );
}

/** Delete or duplicate the selection, saying why when it cannot be done. */
function editSelection(what: 'deleteSelection' | 'duplicateSelection') {
  const st = useEditor.getState();
  if (!st.selection) return;
  const msg = st[what]();
  if (msg) st.notify(msg, false);
}

/** Start placing something chosen in the Add menu ("monkey", "item:3", "bar", "box:solid"). */
function startPlacing(what: string) {
  const st = useEditor.getState();
  if (!st.scene) return st.notify('Pick a room first.', false);
  const [kind, arg] = what.split(':');
  st.setPlacing(kind === 'monkey' ? 'monkey' : kind === 'hint' ? { hint: 'hint' } : kind === 'bar' ? { bar: 'steel' } : kind === 'item' ? Number(arg) : { box: arg as SurfaceName });
}

export function App() {
  const game = useEditor((s) => s.game);

  const load = useCallback(async (cue: string) => {
    const st = useEditor.getState();
    st.setError(null);
    st.setLoading({ label: 'Opening…', fraction: 0 });
    try {
      const g = await window.aee.loadGame(cue);
      const p = await window.aee.project();
      st.setGame(g);
      st.setProject(p);
    } catch (e) {
      // With a game already open, the welcome screen (which shows errors) is not visible.
      if (useEditor.getState().game) st.notify(errorText(e), false);
      else st.setError(errorText(e));
    } finally {
      st.setLoading(null);
    }
  }, []);

  const openDialog = useCallback(async () => {
    const cue = await window.aee.openGameDialog();
    if (cue) load(cue);
  }, [load]);

  useEffect(() => {
    window.aee.lastGame().then((g) => { if (g) load(g); });
    const offP = window.aee.onProgress((label, fraction) => useEditor.getState().setLoading({ label, fraction }));
    const offM = window.aee.onMenu((cmd) => {
      const st = useEditor.getState();
      if (cmd.startsWith('add:')) return startPlacing(cmd.slice(4));
      switch (cmd) {
        case 'open-game': return void openDialog();
        case 'new-project': return void st.changeProject('new');
        case 'open-project': return void st.changeProject('open');
        // While typing, undo and redo belong to the text field.
        case 'undo': return void (isTyping(document.activeElement) ? document.execCommand('undo') : st.undo());
        case 'redo': return void (isTyping(document.activeElement) ? document.execCommand('redo') : st.redo());
        case 'advanced-on': return st.setAdvanced(true);
        case 'advanced-off': return st.setAdvanced(false);
        case 'focus': return st.focus();
        case 'delete': return editSelection('deleteSelection');
        case 'duplicate': return editSelection('duplicateSelection');
        case 'fresh-level': return void st.freshLevel();
        // One window at a time.
        case 'level-order': return st.game && !st.landOpen && !st.mixOpen ? st.setOrderOpen(true) : undefined;
        case 'randomizer': return st.game && !st.landOpen && !st.orderOpen ? st.setMixOpen(true) : undefined;
        case 'random-level': return st.game && !st.mixOpen && !st.orderOpen ? st.setLandOpen(st.areaId === null ? 'game' : 'level') : undefined;
        case 'random-game': return st.game && !st.mixOpen && !st.orderOpen ? st.setLandOpen('game') : undefined;
        case 'build': return void st.buildGame(false);
        case 'build-and-play': return void st.buildGame(true);
      }
    });
    const keys = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const st = useEditor.getState();
      switch (e.code) {
        case 'Escape': if (st.placing !== null) st.setPlacing(null); else if (st.tool === 'land') st.setTool('select'); else st.select(null); break;
        case 'Backspace': case 'Delete': editSelection('deleteSelection'); break;
        case 'KeyF': st.focus(); break;
        case 'KeyR': st.turnSelection(); break;
        case 'Digit1': st.setTool('select'); break;
        case 'Digit2': st.setTool('move'); break;
        case 'Digit3': st.setTool('land'); break;
        case 'BracketLeft': case 'BracketRight': if (st.tool === 'land') st.setPencil({ size: st.landSize + (e.code === 'BracketLeft' ? -1 : 1) }); break;
      }
    };
    window.addEventListener('keydown', keys);
    return () => {
      offP();
      offM();
      window.removeEventListener('keydown', keys);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`app ${game ? 'has-game' : ''}`}>
      <Toolbar />
      {game ? (
        <main className="workspace">
          <LevelBrowser />
          <Viewport />
          <Inspector />
          <AssetBar />
        </main>
      ) : (
        <Welcome onOpen={openDialog} />
      )}
      <Randomizer />
      <LevelOrder />
      <RandomLevels />
      <Toast />
    </div>
  );
}
