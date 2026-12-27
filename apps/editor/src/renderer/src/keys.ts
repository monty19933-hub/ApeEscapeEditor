const mac = navigator.platform.startsWith('Mac');
/** A shortcut as people know it on their computer: ⌘B, or Ctrl+B. */
export const shortcut = (key: string, shift = false) => (mac ? `${shift ? '⇧' : ''}⌘${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`);
export const DELETE_KEY = mac ? '⌫' : 'Del';
/** What the system calls its file window. */
export const FILE_WINDOW = mac ? 'Finder' : navigator.platform.startsWith('Win') ? 'Explorer' : 'File Manager';

/** True when key presses belong to the thing being typed in, not to the editor. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.tagName === 'INPUT') return !['checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type);
  return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}
