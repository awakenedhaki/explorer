/** The reading notes of `docs/diagnostics`, which use only headings, lists and paragraphs. */
const FILES = import.meta.glob<string>('../../../docs/diagnostics/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export type NoteBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] };

/** Split a note into its blocks, without its title. */
export function parseNote(markdown: string): NoteBlock[] {
  return markdown
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== '' && !block.startsWith('# '))
    .map((block): NoteBlock => {
      if (block.startsWith('## ')) return { kind: 'heading', text: block.slice(3) };
      if (block.startsWith('- '))
        return { kind: 'list', items: block.slice(2).split(/\n- /).map(oneLine) };
      return { kind: 'paragraph', text: oneLine(block) };
    });
}

const oneLine = (text: string) => text.replace(/\s*\n\s*/g, ' ');

/** How to read a step's diagnostic; empty for a step without a note. */
export function noteFor(step: string): NoteBlock[] {
  const name = step.startsWith('umap_') ? 'umap' : step;
  return parseNote(FILES[`../../../docs/diagnostics/${name}.md`] ?? '');
}
