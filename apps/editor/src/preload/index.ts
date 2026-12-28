import { contextBridge, ipcRenderer } from 'electron';
import type { EditorApi, MenuCommand } from '../shared/api';

const api: EditorApi = {
  openGameDialog: () => ipcRenderer.invoke('open-game-dialog'),
  loadGame: (cuePath) => ipcRenderer.invoke('load-game', cuePath),
  lastGame: () => ipcRenderer.invoke('last-game'),
  loadArea: (areaId, land, colours) => ipcRenderer.invoke('load-area', areaId, land, colours),
  project: () => ipcRenderer.invoke('project'),
  newProject: () => ipcRenderer.invoke('new-project'),
  openProject: () => ipcRenderer.invoke('open-project'),
  saveEdits: (dir, edits) => ipcRenderer.invoke('save-edits', dir, edits),
  saveEditsNow: (dir, edits) => { ipcRenderer.sendSync('save-edits-now', dir, edits); },
  freshLevel: (areaId, id) => ipcRenderer.invoke('fresh-level', areaId, id),
  roomAssets: (from) => ipcRenderer.invoke('room-assets', from),
  visitors: (areaId, land) => ipcRenderer.invoke('visitors', areaId, land),
  groundPreview: (areaId, flatten, ground) => ipcRenderer.invoke('ground-preview', areaId, flatten, ground),
  randomize: (code, areas, order) => ipcRenderer.invoke('randomize', code, areas, order),
  landRooms: () => ipcRenderer.invoke('land-rooms'),
  colourRooms: () => ipcRenderer.invoke('colour-rooms'),
  styleColours: () => ipcRenderer.invoke('style-colours'),
  randomLand: (code, areas) => ipcRenderer.invoke('random-land', code, areas),
  stopLand: () => ipcRenderer.send('stop-land'),
  skyPreview: (areaId) => ipcRenderer.invoke('sky-preview', areaId),
  roomUsage: (areaId, edits) => ipcRenderer.invoke('room-usage', areaId, edits),
  listTextures: (areaId) => ipcRenderer.invoke('list-textures', areaId),
  scenePiece: (areaId, instance) => ipcRenderer.invoke('scene-piece', areaId, instance),
  objectModel: (areaId, model) => ipcRenderer.invoke('object-model', areaId, model),
  previewCollision: (areaId, edits) => ipcRenderer.invoke('preview-collision', areaId, edits),
  exportTexture: (areaId, index) => ipcRenderer.invoke('export-texture', areaId, index),
  replaceTexture: (areaId, index) => ipcRenderer.invoke('replace-texture', areaId, index),
  revertTexture: (areaId, index) => ipcRenderer.invoke('revert-texture', areaId, index),
  build: () => ipcRenderer.invoke('build'),
  play: (cue) => ipcRenderer.invoke('play', cue),
  reveal: (file) => ipcRenderer.invoke('reveal', file),
  onMenu: (handler) => {
    const l = (_: unknown, cmd: MenuCommand) => handler(cmd);
    ipcRenderer.on('menu', l);
    return () => ipcRenderer.removeListener('menu', l);
  },
  onProgress: (handler) => {
    const l = (_: unknown, label: string, f: number) => handler(label, f);
    ipcRenderer.on('progress', l);
    return () => ipcRenderer.removeListener('progress', l);
  },
};

contextBridge.exposeInMainWorld('aee', api);
