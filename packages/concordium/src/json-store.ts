import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Store<T> { read(): T; write(value: T): void }

/** Small durable JSON state: written to a temporary file, synced, then renamed. */
export function jsonStore<T>(path: string, empty: () => T): Store<T> {
  return {
    read: () => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as T : empty()),
    write: (value) => {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const temporary = `${path}.tmp`;
      const fd = openSync(temporary, 'w', 0o600);
      try { writeSync(fd, JSON.stringify(value, null, 2)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temporary, path);
    },
  };
}

export function memoryStore<T>(initial: T): Store<T> {
  let text = JSON.stringify(initial);
  return { read: () => JSON.parse(text) as T, write: (value) => { text = JSON.stringify(value); } };
}
