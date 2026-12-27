import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(<App />);

// Debug/automation hook (used by AEE_SNAPSHOT_JS UI checks).
import { effectiveMarkers, useEditor } from './state/store';
Object.assign(window, { __editor: useEditor, __markers: () => effectiveMarkers(useEditor.getState()) });
