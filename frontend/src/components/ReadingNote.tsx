import { noteFor } from '../lib/notes';

/** How to read a step's diagnostic, closed until it is asked for. */
export function ReadingNote({ step }: { step: string }) {
  const blocks = noteFor(step);
  if (blocks.length === 0) return null;
  return (
    <details className="reading-note" data-testid="reading-note">
      <summary>How to read this</summary>
      {blocks.map((block, i) => {
        if (block.kind === 'heading') return <h4 key={i}>{block.text}</h4>;
        if (block.kind === 'paragraph') return <p key={i}>{block.text}</p>;
        return (
          <ul key={i}>
            {block.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        );
      })}
    </details>
  );
}
