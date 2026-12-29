/** Keyboard shortcuts, written as `mod+e` (Cmd on a Mac, else Ctrl) or `escape`. */

export const isMac = () => /mac/i.test(navigator.platform);

/** A shortcut as the menus show it. */
export function shortcutLabel(shortcut: string, mac = isMac()): string {
  if (shortcut === 'escape') return 'Esc';
  const key = shortcut.replace('mod+', '').toUpperCase();
  return mac ? `⌘${key}` : `Ctrl+${key}`;
}

/** Fields and dialogs have their own use for Escape. */
const KEEPS_KEYS =
  'input:not([type=checkbox]), textarea, select, [role=combobox], [role=listbox], [role=dialog]';

/** Whether a key press is this shortcut, and not meant for what has the focus. */
export function isShortcut(event: KeyboardEvent, shortcut: string, mac = isMac()): boolean {
  const { key, metaKey, ctrlKey, shiftKey, altKey, repeat, target } = event;
  if (event.defaultPrevented || shiftKey || altKey || repeat) return false;
  const withMod = shortcut.startsWith('mod+');
  if (metaKey !== (withMod && mac) || ctrlKey !== (withMod && !mac)) return false;
  if (key.toLowerCase() !== shortcut.replace('mod+', '')) return false;
  return withMod || !(target instanceof Element && target.closest(KEEPS_KEYS));
}
