import {
  Button,
  Menu,
  MenuItem,
  MenuItemDivider,
  MenuItemRadioGroup,
  MenuItemSelectable,
} from '@carbon/react';
import { Fragment, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

import { shortcutLabel } from '../lib/shortcuts';
import { MENUS, useCommands, type Command, type MenuName } from '../state/commands';

/** Commands in their order, those of one choice together. */
function grouped(items: Command[]): Command[][] {
  const groups: Command[][] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last[0]?.choice === item.choice) last.push(item);
    else groups.push([item]);
  }
  return groups;
}

function Items({ items }: { items: Command[] }) {
  return grouped(items).map((group, i) => {
    const { id, choice } = group[0] as Command;
    return (
      <Fragment key={id}>
        {i > 0 && <MenuItemDivider />}
        {choice !== undefined ? (
          <MenuItemRadioGroup
            label={choice}
            items={group}
            itemToString={(item) => (item as Command).title}
            selectedItem={group.find((item) => item.checked)}
            onChange={(item) => (item as Command).run()}
          />
        ) : (
          group.map(({ id, title, shortcut, enabled, checked, run }) =>
            checked === undefined ? (
              <MenuItem
                key={id}
                label={title}
                shortcut={shortcut && shortcutLabel(shortcut)}
                disabled={!enabled}
                onClick={run}
              />
            ) : (
              <MenuItemSelectable key={id} label={title} selected={checked} onChange={run} />
            ),
          )
        )}
      </Fragment>
    );
  });
}

interface Shown {
  menu: MenuName;
  x: number;
  y: number;
  target: Element;
}

/** The menus, made from the list of commands. */
export function MenuBar() {
  const commands = useCommands();
  const [shown, setShown] = useState<Shown | null>(null);
  const open = shown?.menu ?? null;
  /** The one that Tab goes to; the arrow keys go to the others. */
  const [current, setCurrent] = useState<MenuName>('File');
  const buttons = useRef(new Map<MenuName, HTMLButtonElement>());

  const go = (menu: MenuName, show: boolean) => {
    // Closed first: a menu that loses the focus takes it back to its button.
    flushSync(() => setShown(null));
    setCurrent(menu);
    const button = buttons.current.get(menu);
    if (button === undefined) return;
    button.focus();
    const { left, bottom } = button.getBoundingClientRect();
    // Within the theme and a landmark, unlike the page's body.
    const target = button.closest('header') ?? document.body;
    if (show) setShown({ menu, x: left, y: bottom, target });
  };

  // Before the menu itself, which keeps its keys from the rest of the page.
  const onKeyDown = (event: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move !== undefined) {
      const i = MENUS.indexOf(open ?? current) + move;
      go(MENUS[(i + MENUS.length) % MENUS.length] as MenuName, open !== null);
    } else if (event.key === 'ArrowDown' && open === null) {
      go(current, true);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="menu-bar" role="menubar" aria-label="Menus" onKeyDownCapture={onKeyDown}>
      {MENUS.map((menu) => (
        <Fragment key={menu}>
          <Button
            ref={(button: HTMLButtonElement | null) => {
              if (button) buttons.current.set(menu, button);
            }}
            size="sm"
            kind="ghost"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === menu}
            tabIndex={menu === current ? 0 : -1}
            // Else the open menu closes on the press, and opens again on the click.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => go(menu, open !== menu)}
          >
            {menu}
          </Button>
          <Menu
            open={open === menu}
            label={menu}
            x={shown?.x}
            y={shown?.y}
            target={shown?.target}
            onClose={() => setShown(null)}
          >
            <Items items={commands.filter((command) => command.menu === menu)} />
          </Menu>
        </Fragment>
      ))}
    </div>
  );
}
