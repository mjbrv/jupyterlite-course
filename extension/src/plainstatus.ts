/**
 * The words in the plain status bar: "Saved 10 s ago · Lesson 1 of 8 ·
 * 3 of 8 cells run". Pure logic; the widget is in notebookchrome.ts.
 */

/**
 * How long ago the open file was saved. `savedAt` is a time in ms (null when
 * unknown); `dirty` means there are changes not saved yet. Seconds go in
 * steps of ten so the text does not tick every second.
 */
export function savedText(savedAt: number | null, dirty: boolean, now: number): string {
  if (dirty) {
    return 'Unsaved changes';
  }
  if (savedAt === null || !Number.isFinite(savedAt)) {
    return '';
  }
  const s = Math.max(0, Math.floor((now - savedAt) / 1000));
  if (s < 10) {
    return 'Saved just now';
  }
  if (s < 60) {
    return `Saved ${Math.floor(s / 10) * 10} s ago`;
  }
  const min = Math.floor(s / 60);
  if (min < 60) {
    return `Saved ${min} min ago`;
  }
  const h = Math.floor(min / 60);
  if (h < 24) {
    return `Saved ${h} h ago`;
  }
  const days = Math.floor(h / 24);
  return days === 1 ? 'Saved yesterday' : `Saved ${days} days ago`;
}

/** "3 of 8 cells run": code cells run since the kernel started. */
export function cellsText(run: number, total: number): string {
  if (total <= 0) {
    return '';
  }
  const done = Math.min(Math.max(0, run), total);
  return `${done} of ${total} ${total === 1 ? 'cell' : 'cells'} run`;
}

/** The parts that have something to say, joined with " · ". */
export function statusLine(parts: ReadonlyArray<string | undefined>): string {
  return parts.filter((p): p is string => !!p).join(' · ');
}
