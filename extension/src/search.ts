/**
 * The Ctrl K search: lessons, files and commands in one list. Only the
 * matching and ranking live here; commandbar.ts draws the box and index.ts
 * collects what there is to find.
 */

export type SearchKind = 'lesson' | 'file' | 'command';

export interface ISearchItem {
  kind: SearchKind;
  /** Lesson or file path, or command id. */
  id: string;
  label: string;
  /** A second, quieter line: the folder, a lesson number, a menu. */
  detail?: string;
  /** Also searched, but not shown: a lesson's file name, say. */
  alt?: string;
  /** For a command: the arguments it runs with. */
  args?: Readonly<Record<string, unknown>>;
}

/** Where the query matched the label, as [start, end) character ranges. */
export type MatchRanges = Array<[number, number]>;

export interface ISearchHit extends ISearchItem {
  score: number;
  ranges: MatchRanges;
}

/** The order the groups are shown in, and how many of each at most. */
export const GROUPS: ReadonlyArray<{ kind: SearchKind; title: string; limit: number }> = [
  { kind: 'lesson', title: 'Lessons', limit: 8 },
  { kind: 'file', title: 'Files', limit: 6 },
  { kind: 'command', title: 'Commands', limit: 8 }
];

const isWordChar = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}]/u.test(c);

/** Score one query word against the label; null when it does not match. */
function matchWord(word: string, label: string): { score: number; ranges: MatchRanges } | null {
  const text = label.toLowerCase();
  // A whole-word piece of the label beats a piece in the middle of a word.
  let at = text.indexOf(word);
  let best = -1;
  while (at >= 0) {
    if (!isWordChar(text[at - 1])) {
      best = at;
      break;
    }
    if (best < 0) {
      best = at;
    }
    at = text.indexOf(word, at + 1);
  }
  if (best >= 0) {
    const score = best === 0 ? 300 : !isWordChar(text[best - 1]) ? 200 : 100;
    return { score, ranges: [[best, best + word.length]] };
  }
  // Letters in order with gaps, close together: "nbk" finds "notebook", but
  // "run" does not find "for the current". Within one word. Needs 2+ letters.
  if (word.length < 2) {
    return null;
  }
  // Try each place the first letter appears and keep the tightest match:
  // "nbk" in "Open notebook" must not stop at the "n" of "Open".
  let tightest: { gaps: number; ranges: MatchRanges } | null = null;
  for (let start = text.indexOf(word[0]); start >= 0; start = text.indexOf(word[0], start + 1)) {
    const m = lettersFrom(word, text, start);
    if (m && (!tightest || m.gaps < tightest.gaps)) {
      tightest = m;
    }
  }
  return tightest ? { score: Math.max(1, 50 - tightest.gaps), ranges: tightest.ranges } : null;
}

/**
 * The letters of `word` in order in `text`, the first at `start`, each as
 * early as it can be; null when they spread too far or cross a space.
 */
function lettersFrom(
  word: string,
  text: string,
  start: number
): { gaps: number; ranges: MatchRanges } | null {
  const ranges: MatchRanges = [[start, start + 1]];
  let from = start + 1;
  let gaps = 0;
  for (const ch of word.slice(1)) {
    const i = text.indexOf(ch, from);
    if (i < 0) {
      return null;
    }
    if (ranges[ranges.length - 1][1] === i) {
      ranges[ranges.length - 1][1] = i + 1;
    } else {
      gaps += i - from;
      ranges.push([i, i + 1]);
    }
    from = i + 1;
  }
  const last = ranges[ranges.length - 1][1];
  if (last - start > word.length * 3 || /\s/.test(text.slice(start, last))) {
    return null;
  }
  return { gaps, ranges };
}

/** Put overlapping or touching ranges together, in order. */
export function mergeRanges(ranges: MatchRanges): MatchRanges {
  const sorted = ranges.map(r => [r[0], r[1]] as [number, number]).sort((a, b) => a[0] - b[0]);
  const out: MatchRanges = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) {
      last[1] = Math.max(last[1], r[1]);
    } else {
      out.push(r);
    }
  }
  return out;
}

/**
 * How well `query` matches `label`: every word of the query must be found.
 * Null when it does not match; an empty query matches everything with 0.
 */
export function matchScore(
  query: string,
  label: string
): { score: number; ranges: MatchRanges } | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let score = 0;
  const ranges: MatchRanges = [];
  for (const word of words) {
    const m = matchWord(word, label);
    if (!m) {
      return null;
    }
    score += m.score;
    ranges.push(...m.ranges);
  }
  // Among equal matches, the shorter label is the closer one.
  if (words.length) {
    score -= label.length / 100;
  }
  return { score, ranges: mergeRanges(ranges) };
}

/**
 * The hits for a query, grouped as in GROUPS and best first within a group.
 * With no query, only lessons are listed, in course order.
 */
export function search(query: string, items: ReadonlyArray<ISearchItem>): ISearchHit[] {
  const q = query.trim();
  const out: ISearchHit[] = [];
  for (const group of GROUPS) {
    if (!q && group.kind !== 'lesson') {
      continue;
    }
    const hits: ISearchHit[] = [];
    items.forEach(item => {
      if (item.kind !== group.kind) {
        return;
      }
      const m = matchScore(q, item.label);
      if (m) {
        hits.push({ ...item, ...m });
        return;
      }
      // A match on the hidden text ranks below any match on the label.
      const alt = item.alt ? matchScore(q, item.alt) : null;
      if (alt) {
        hits.push({ ...item, score: alt.score / 10, ranges: [] });
      }
    });
    if (q) {
      // Stable: equal scores keep the order they were given in.
      hits.sort((a, b) => b.score - a.score);
    }
    out.push(...hits.slice(0, group.limit));
  }
  return out;
}

/** "folder/sub/name.ipynb" -> { name: "name.ipynb", folder: "folder/sub" }. */
export function splitPath(path: string): { name: string; folder: string } {
  const i = path.lastIndexOf('/');
  return i < 0 ? { name: path, folder: '' } : { name: path.slice(i + 1), folder: path.slice(0, i) };
}
