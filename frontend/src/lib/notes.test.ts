import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { CHARTS } from '../diagnostics/registry';
import { noteFor, parseNote } from './notes';

const FOLDER = '../docs/diagnostics';

describe('reading notes', () => {
  it('splits headings, paragraphs and lists, without the title', () => {
    const text = '# Title\n\n## Head\n\nOne\ntwo.\n\n- a\n- b\n  c\n';
    expect(parseNote(text)).toEqual([
      { kind: 'heading', text: 'Head' },
      { kind: 'paragraph', text: 'One two.' },
      { kind: 'list', items: ['a', 'b c'] },
    ]);
  });

  it.each(Object.keys(CHARTS))('has a note for %s, with every part', (step) => {
    const headings = noteFor(step).flatMap((b) => (b.kind === 'heading' ? [b.text] : []));
    expect(headings).toEqual(['What it shows', 'How to read it', 'What it cannot tell']);
  });

  it.each(readdirSync(FOLDER))('%s uses nothing that would be shown as marks', (file) => {
    const body = readFileSync(`${FOLDER}/${file}`, 'utf-8');
    expect(body).not.toMatch(/[*`_<>[\]]|^###|^\d+\./m);
  });
});
