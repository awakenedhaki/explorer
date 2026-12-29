import { Modal } from '@carbon/react';

import { shortcutLabel } from '../lib/shortcuts';
import { useCommands, useWindow } from '../state/commands';

const OTHERS = [
  ['Tissue: show or hide a channel, or choose a stain', '1 to 8'],
  ['Tissue: the image before', 'I'],
  ['Lasso or box: add to the selection', 'Shift'],
  ['Lasso or box: take away from it', 'Alt'],
  ['Lasso or box: keep what is in both', 'Shift+Alt'],
  ['Edge of a panel: resize it', 'Arrow keys, Home, End'],
] as const;

/** Every shortcut: those of the commands, and the keys of the views. */
export function ShortcutsDialog() {
  const open = useWindow((s) => s.shortcuts);
  const commands = useCommands().flatMap(({ title, shortcut }) =>
    shortcut === undefined ? [] : [[title.replace('…', ''), shortcutLabel(shortcut)] as const],
  );
  return (
    <Modal
      open={open}
      size="xs"
      passiveModal
      modalHeading="Keyboard shortcuts"
      onRequestClose={() => useWindow.setState({ shortcuts: false })}
    >
      <dl className="shortcuts">
        {[...commands, ...OTHERS].map(([what, keys]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{keys}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
