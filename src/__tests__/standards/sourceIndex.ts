/**
 * sourceIndex.ts: one memoized view of the files the standards scans read.
 *
 * The standards project runs with isolate:false (see vitest.config.ts), so this module and its caches are shared by
 * every standards file in a worker: each directory is listed once, each file read once and parsed once, instead of
 * once per test file. Entries are keyed by mtime and size, so a file edited between runs (watch mode) is re-read.
 * Callers keep their own walk filters; this only replaces the fs/ts calls underneath them.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

interface Entry<T> {
  stamp: string;
  value: T;
}

const dirs = new Map<string, Entry<fs.Dirent[]>>();
const texts = new Map<string, Entry<string>>();
const parsed = new Map<string, Entry<ts.SourceFile>>();

function stampOf(p: string): string {
  const st = fs.statSync(p);
  return `${st.mtimeMs}:${st.size}`;
}

function memo<T>(cache: Map<string, Entry<T>>, key: string, file: string, load: () => T): T {
  const stamp = stampOf(file);
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp) return hit.value;
  const value = load();
  cache.set(key, { stamp, value });
  return value;
}

/** fs.readdirSync(dir, { withFileTypes: true }), memoized. Treat the result as read-only. */
export function readDir(dir: string): fs.Dirent[] {
  return memo(dirs, dir, dir, () => fs.readdirSync(dir, { withFileTypes: true }));
}

/** fs.readFileSync(file, 'utf-8'), memoized. */
export function readText(file: string): string {
  return memo(texts, file, file, () => fs.readFileSync(file, 'utf-8'));
}

/** ts.createSourceFile(fileName, readText(file), Latest, setParentNodes), memoized per file and fileName. */
export function parseFile(file: string, fileName: string): ts.SourceFile {
  return memo(parsed, `${file}\0${fileName}`, file, () =>
    ts.createSourceFile(fileName, readText(file), ts.ScriptTarget.Latest, /* setParentNodes */ true),
  );
}

/** Walk upward from startDir to locate the repository root (directory containing kit.json or .git). */
export function findRepoRoot(startDir: string): string {
  for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'kit.json')) || fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) {
      throw new Error(`Could not locate repo root (kit.json or .git) above ${startDir}`);
    }
  }
}
