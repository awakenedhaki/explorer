import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

const FILES = 5;
const FILE_BYTES = 5_000_000;
const RECENT_LINES = 50;

/** The backend's output, in files that are replaced before they grow large. */
export interface Log {
  folder: string;
  write: (line: string) => void;
  /** The last lines, for a message about what went wrong. */
  recent: () => string;
}

/** Open the log in a folder: `backend.log`, then `backend.1.log` and older. */
export function openLog(folder: string, fileBytes = FILE_BYTES): Log {
  const file = (age: number) => path.join(folder, age ? `backend.${age}.log` : 'backend.log');
  const lines: string[] = [];
  mkdirSync(folder, { recursive: true });
  let size = statSync(file(0), { throwIfNoEntry: false })?.size ?? 0;

  const rotate = () => {
    rmSync(file(FILES - 1), { force: true });
    for (let age = FILES - 2; age >= 0; age--) {
      if (statSync(file(age), { throwIfNoEntry: false })) renameSync(file(age), file(age + 1));
    }
    size = 0;
  };
  return {
    folder,
    recent: () => lines.join('\n'),
    write: (line) => {
      lines.push(line);
      if (lines.length > RECENT_LINES) lines.shift();
      const text = `${new Date().toISOString()} ${line}\n`;
      try {
        if (size > 0 && size + Buffer.byteLength(text) > fileBytes) rotate();
        appendFileSync(file(0), text);
        size += Buffer.byteLength(text);
      } catch (error) {
        console.error(error); // a full disk must not stop the app
      }
    },
  };
}
