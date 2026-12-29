// @vitest-environment jsdom
import { expect, test } from 'vitest';

import { isShortcut, shortcutLabel } from './shortcuts';

const press = (key: string, init: KeyboardEventInit = {}, on: Element = document.body) => {
  if (on !== document.body) document.body.append(on);
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  on.dispatchEvent(event);
  return event;
};
const make = (html: string) => {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  return holder.firstElementChild as Element;
};

test('labels follow the platform', () => {
  expect([shortcutLabel('mod+e', true), shortcutLabel('mod+e', false)]).toEqual(['⌘E', 'Ctrl+E']);
  expect(shortcutLabel('escape', false)).toBe('Esc');
});

test('the modifier is Cmd on a Mac and Ctrl elsewhere, and nothing more', () => {
  expect(isShortcut(press('e', { metaKey: true }), 'mod+e', true)).toBe(true);
  expect(isShortcut(press('e', { metaKey: true }), 'mod+e', false)).toBe(false);
  expect(isShortcut(press('E', { ctrlKey: true }), 'mod+e', false)).toBe(true);
  expect(isShortcut(press('e', { ctrlKey: true }), 'mod+e', true)).toBe(false);
  expect(isShortcut(press('e', { ctrlKey: true, shiftKey: true }), 'mod+e', false)).toBe(false);
  expect(isShortcut(press('e'), 'mod+e', true)).toBe(false);
});

test('a field keeps Escape, but not a shortcut with a modifier', () => {
  const field = make('<input type="text">');
  expect(isShortcut(press('Escape'), 'escape', true)).toBe(true);
  expect(isShortcut(press('Escape', {}, field), 'escape', true)).toBe(false);
  expect(isShortcut(press('e', { metaKey: true }, field), 'mod+e', true)).toBe(true);
  expect(isShortcut(press('Escape', {}, make('<input type="checkbox">')), 'escape', true)).toBe(
    true,
  );
  expect(isShortcut(press('Escape', {}, make('<div role="dialog"></div>')), 'escape', true)).toBe(
    false,
  );
});
