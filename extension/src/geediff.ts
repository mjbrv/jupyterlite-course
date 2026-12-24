/**
 * Line-by-line differences between a cell's source and the source Gee
 * proposes: which lines stay, which go (red) and which are new (green).
 * Pure logic; geepanel.ts draws it.
 */

export type DiffKind = 'same' | 'add' | 'del';

export interface IDiffLine {
  kind: DiffKind;
  text: string;
  /** Line number in the old source (not on added lines). */
  oldNo?: number;
  /** Line number in the new source (not on removed lines). */
  newNo?: number;
}

/** A run of unchanged lines folded away in the middle of a long diff. */
export interface IDiffGap {
  kind: 'gap';
  count: number;
}

/** Beyond this many line pairs the exact comparison is skipped. */
const MAX_TABLE = 4_000_000;

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/**
 * The lines of `oldText` and `newText` as one list in reading order: removed
 * lines come before the lines that replace them.
 */
export function diffLines(oldText: string, newText: string): IDiffLine[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);

  // Lines the two share at the start and the end need no comparing.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    head++;
  }
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);

  const out: IDiffLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  const same = (text: string) => out.push({ kind: 'same', text, oldNo: oldNo++, newNo: newNo++ });
  const del = (text: string) => out.push({ kind: 'del', text, oldNo: oldNo++ });
  const add = (text: string) => out.push({ kind: 'add', text, newNo: newNo++ });

  a.slice(0, head).forEach(same);

  const n = midA.length;
  const m = midB.length;
  if (n * m > MAX_TABLE) {
    // Too big to compare line by line: show the middle as replaced whole.
    midA.forEach(del);
    midB.forEach(add);
  } else {
    // lcs[i][j]: the longest run of lines midA[i..] and midB[j..] share, in order.
    const width = m + 1;
    const lcs = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * width + j] =
          midA[i] === midB[j]
            ? lcs[(i + 1) * width + j + 1] + 1
            : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        same(midA[i]);
        i++;
        j++;
      } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
        del(midA[i++]);
      } else {
        add(midB[j++]);
      }
    }
    while (i < n) {
      del(midA[i++]);
    }
    while (j < m) {
      add(midB[j++]);
    }
  }

  a.slice(a.length - tail).forEach(same);
  return out;
}

export function diffStats(lines: ReadonlyArray<IDiffLine>): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') {
      added++;
    } else if (line.kind === 'del') {
      removed++;
    }
  }
  return { added, removed };
}

/** "+3 −1", "+3", "−1" or "no changes". */
export function statsLabel(stats: { added: number; removed: number }): string {
  const parts: string[] = [];
  if (stats.added) {
    parts.push(`+${stats.added}`);
  }
  if (stats.removed) {
    parts.push(`\u2212${stats.removed}`);
  }
  return parts.join(' ') || 'no changes';
}

/**
 * The diff with long unchanged stretches folded: `context` lines stay around
 * every change and the rest becomes one gap. A diff with no changes at all is
 * returned whole.
 */
export function foldDiff(
  lines: ReadonlyArray<IDiffLine>,
  context = 3
): Array<IDiffLine | IDiffGap> {
  if (!lines.some(l => l.kind !== 'same')) {
    return [...lines];
  }
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, at) => {
    if (line.kind !== 'same') {
      for (let k = Math.max(0, at - context); k <= Math.min(lines.length - 1, at + context); k++) {
        keep[k] = true;
      }
    }
  });
  const out: Array<IDiffLine | IDiffGap> = [];
  let hidden = 0;
  let lastHidden = 0;
  const flush = () => {
    if (hidden === 1) {
      // Folding one line saves nothing.
      out.push(lines[lastHidden]);
    } else if (hidden > 1) {
      out.push({ kind: 'gap', count: hidden });
    }
    hidden = 0;
  };
  lines.forEach((line, at) => {
    if (keep[at]) {
      flush();
      out.push(line);
    } else {
      hidden++;
      lastHidden = at;
    }
  });
  flush();
  return out;
}
