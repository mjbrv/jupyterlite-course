/**
 * The course as a whole: which notebooks are its lessons, in what order, and
 * how far the learner has got through each. Nothing here touches the page or
 * JupyterLab, so it can be tested on its own; coursenav.ts draws it and
 * index.ts wires it up.
 *
 * Lessons are found in one of two ways:
 * - a `course.json` at the top of the served folder:
 *     { "title": "AI Engineering", "lessons": ["intro.ipynb", { "path": "rag/1.ipynb", "title": "RAG" }] }
 * - otherwise every notebook (up to two folders deep) whose metadata marks it as a lesson:
 *     "metadata": { "course": { "lesson": true, "title": "...", "minutes": 20 } }
 *   in file-name order, so lesson-01, lesson-02, ... line up by themselves.
 */
import { isLesson, lessonSections } from './lesson';
import { toSpeakableText } from './narration';

/** One lesson of the course. */
export interface ILessonInfo {
  /** Path from the top of the served folder, as the contents API gives it. */
  path: string;
  title: string;
  /** How long the lesson takes, when the lesson says so. */
  minutes?: number;
}

/** What the learner has done in one lesson. */
export interface ILessonProgress {
  /** The furthest they have scrolled, from 0 to 1. */
  fraction: number;
  /** The cell at the top of the view when they were last there. */
  cell: number;
  /** When they were last there, in ms since 1970. */
  seen: number;
  done: boolean;
}

/** Progress by lesson path. */
export type ProgressStore = Record<string, ILessonProgress>;

export type LessonStatus = 'done' | 'started' | 'new';


/** Folders never searched for lessons. */
const SKIP_DIRS = /^(\.|_|node_modules$|__pycache__$|site-packages$)/;

/** Whether a folder found while looking for lessons should be searched too. */
export function searchFolder(name: string): boolean {
  return !SKIP_DIRS.test(name);
}

/** "lesson-01_html-and-css.ipynb" -> "Lesson 01 html and css". */
export function titleFromPath(path: string): string {
  const base = path.split('/').pop() ?? path;
  const stem = base.replace(/\.ipynb$/i, '').replace(/[-_]+/g, ' ').trim();
  return stem ? stem[0].toUpperCase() + stem.slice(1) : 'Lesson';
}

/** Compare file paths the way people count: "lesson-2" before "lesson-10". */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

interface INotebookJSON {
  metadata?: Record<string, unknown>;
  cells?: ReadonlyArray<{ cell_type?: string; source?: string | string[] }>;
}

const joined = (source: string | string[] | undefined): string =>
  Array.isArray(source) ? source.join('') : (source ?? '');

/** "≈ 20 min", "20 minutes", "20-min": the number of minutes, if any. */
export function minutesIn(text: string): number | undefined {
  const m = /(\d{1,3})\s*[- ]?\s*min(ute)?s?\b/i.exec(toSpeakableText(text));
  const n = m ? Number(m[1]) : NaN;
  return n > 0 ? n : undefined;
}

/**
 * What a notebook says about itself as a lesson, or null if it is not one.
 * `force` reads it as a lesson even without the marker (course.json listed it).
 * The title is the notebook's "course.title", else its first # or ## heading,
 * else its file name; the minutes are "course.minutes", else a "20 min" in its
 * first Markdown cell, as the course's title cards show.
 */
export function lessonFromNotebook(
  path: string,
  notebook: unknown,
  force = false
): ILessonInfo | null {
  const nb = (notebook ?? {}) as INotebookJSON;
  const meta = nb.metadata?.course as
    | { title?: unknown; minutes?: unknown }
    | undefined;
  if (!force && !isLesson(meta)) {
    return null;
  }
  const cells = (nb.cells ?? []).map(c => ({
    type: c.cell_type ?? '',
    source: joined(c.source)
  }));
  const title =
    (typeof meta?.title === 'string' && meta.title.trim()) ||
    lessonSections(cells)[0]?.title ||
    titleFromPath(path);
  let minutes =
    typeof meta?.minutes === 'number' && meta.minutes > 0
      ? meta.minutes
      : undefined;
  if (minutes === undefined) {
    const first = cells.find(c => c.type === 'markdown');
    minutes = first ? minutesIn(first.source) : undefined;
  }
  return minutes === undefined ? { path, title } : { path, title, minutes };
}

/** One lesson as course.json lists it. */
export interface IManifestLesson {
  path: string;
  title?: string;
  minutes?: number;
}

export interface IManifest {
  title?: string;
  lessons: IManifestLesson[];
}

/** A course.json path as the contents API names it: no leading "./" or "/". */
function cleanPath(p: string): string {
  return p.trim().replace(/^(\.\/|\/)+/, '');
}

/**
 * Read a course.json. Paths are taken from the top of the served folder, with
 * any leading "./" or "/" dropped, and a notebook listed twice is kept once.
 * Returns null when the file says nothing usable.
 */
export function parseManifest(json: unknown): IManifest | null {
  if (typeof json !== 'object' || json === null) {
    return null;
  }
  const raw = json as { title?: unknown; lessons?: unknown };
  if (!Array.isArray(raw.lessons)) {
    return null;
  }
  const clean = cleanPath;
  const lessons: IManifestLesson[] = [];
  for (const item of raw.lessons) {
    if (typeof item === 'string' && clean(item)) {
      lessons.push({ path: clean(item) });
    } else if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { path?: unknown }).path === 'string' &&
      clean((item as { path: string }).path)
    ) {
      const entry = item as { path: string; title?: unknown; minutes?: unknown };
      const lesson: IManifestLesson = { path: clean(entry.path) };
      if (typeof entry.title === 'string' && entry.title.trim()) {
        lesson.title = entry.title.trim();
      }
      if (typeof entry.minutes === 'number' && entry.minutes > 0) {
        lesson.minutes = entry.minutes;
      }
      lessons.push(lesson);
    }
  }
  // A notebook listed twice is one lesson, where it first appears.
  const unique = lessons.filter((l, i) => lessons.findIndex(o => o.path === l.path) === i);
  const title =
    typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined;
  return title ? { title, lessons: unique } : { lessons: unique };
}

/**
 * Where the lesson at `path` first appears in a course.json's "lessons", from
 * 1, for messages to its author; 0 when it is not there.
 */
export function manifestEntryNumber(json: unknown, path: string): number {
  const list = (json as { lessons?: unknown } | null)?.lessons;
  if (!Array.isArray(list)) {
    return 0;
  }
  const pathOf = (item: unknown) =>
    typeof item === 'string'
      ? item
      : typeof (item as { path?: unknown } | null)?.path === 'string'
        ? (item as { path: string }).path
        : '';
  return list.findIndex(item => cleanPath(pathOf(item)) === path) + 1;
}

const COURSE_KEYS = ['$schema', 'title', 'lessons'];
const LESSON_KEYS = ['path', 'title', 'minutes'];

/**
 * What is wrong with a course.json, in words a course author can act on;
 * empty when nothing is. parseManifest still reads what it can, so this is
 * for telling the author, not for refusing the file. The same rules are in
 * docs/course.schema.json, for editors.
 */
export function manifestProblems(json: unknown): string[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return ['It should be an object: { "lessons": [ ... ] }.'];
  }
  const problems: string[] = [];
  const raw = json as Record<string, unknown>;
  const unknown = (keys: string[], allowed: string[]) =>
    keys.filter(k => !allowed.includes(k)).map(k => `"${k}"`);
  const extra = unknown(Object.keys(raw), COURSE_KEYS);
  if (extra.length) {
    problems.push(`Unknown field ${extra.join(', ')}: use "title" and "lessons".`);
  }
  if (raw.title !== undefined && (typeof raw.title !== 'string' || !raw.title.trim())) {
    problems.push('"title" should be some text.');
  }
  if (!Array.isArray(raw.lessons)) {
    problems.push('"lessons" is missing: list the lesson notebooks, in order.');
    return problems;
  }
  const seen = new Map<string, number>();
  raw.lessons.forEach((item, i) => {
    // Numbered by place in the file: the panel numbers only lessons that open.
    const at = `Entry ${i + 1} in "lessons"`;
    const checkPath = (p: unknown) => {
      if (typeof p !== 'string' || !cleanPath(p)) {
        problems.push(`${at} has no notebook path.`);
      } else if (!cleanPath(p).endsWith('.ipynb')) {
        problems.push(`${at} ("${p.trim()}") is not a notebook: its path should end in .ipynb.`);
      } else if (seen.has(cleanPath(p))) {
        problems.push(
          `${at} ("${p.trim()}") repeats entry ${seen.get(cleanPath(p))}: list each notebook once.`
        );
      } else {
        seen.set(cleanPath(p), i + 1);
      }
    };
    if (typeof item === 'string') {
      checkPath(item);
      return;
    }
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      problems.push(`${at} should be a notebook path or { "path": ... }.`);
      return;
    }
    const entry = item as Record<string, unknown>;
    checkPath(entry.path);
    const bad = unknown(Object.keys(entry), LESSON_KEYS);
    if (bad.length) {
      problems.push(`${at} has unknown field ${bad.join(', ')}: use "path", "title" and "minutes".`);
    }
    if (entry.title !== undefined && (typeof entry.title !== 'string' || !entry.title.trim())) {
      problems.push(`${at}: "title" should be some text.`);
    }
    if (entry.minutes !== undefined && !(typeof entry.minutes === 'number' && entry.minutes > 0)) {
      problems.push(`${at}: "minutes" should be a number above 0.`);
    }
  });
  if (!raw.lessons.length) {
    problems.push('"lessons" is empty: list the lesson notebooks, in order.');
  }
  return problems;
}

/** The learner's state in one lesson. */
export function lessonStatus(progress: ILessonProgress | undefined): LessonStatus {
  if (!progress) {
    return 'new';
  }
  return progress.done ? 'done' : 'started';
}

/**
 * Note a visit to a lesson: how far down it the learner is now and which cell
 * is at the top. The furthest point is kept, so scrolling back up does not
 * undo progress. Reaching the end does not mark the lesson done: the learner
 * does that with the button at the end of the lesson (see lessonend.ts).
 */
export function recordVisit(
  store: ProgressStore,
  path: string,
  fraction: number,
  cell: number,
  now: number
): ProgressStore {
  const before = store[path];
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const furthest = Math.max(before?.fraction ?? 0, f);
  return {
    ...store,
    [path]: {
      fraction: furthest,
      cell: Math.max(0, Math.floor(cell) || 0),
      seen: now,
      done: before?.done ?? false
    }
  };
}

/**
 * Mark a lesson done or not done by hand. Not done keeps how far the learner
 * read and where they were, so an undo never loses their place.
 */
export function setDone(
  store: ProgressStore,
  path: string,
  done: boolean,
  now: number
): ProgressStore {
  const before = store[path];
  if (!done) {
    return before ? { ...store, [path]: { ...before, seen: now, done: false } } : store;
  }
  return {
    ...store,
    [path]: { fraction: 1, cell: before?.cell ?? 0, seen: now, done: true }
  };
}

/** Keep stored progress that looks right; drop anything malformed. */
export function readStore(json: unknown): ProgressStore {
  const store: ProgressStore = {};
  if (typeof json !== 'object' || json === null) {
    return store;
  }
  for (const [path, value] of Object.entries(json as Record<string, unknown>)) {
    const v = value as Partial<ILessonProgress> | null;
    if (
      v &&
      typeof v.fraction === 'number' &&
      typeof v.cell === 'number' &&
      typeof v.seen === 'number' &&
      typeof v.done === 'boolean'
    ) {
      store[path] = {
        fraction: v.fraction,
        cell: v.cell,
        seen: v.seen,
        done: v.done
      };
    }
  }
  return store;
}

/** The numbers the course home and the Lessons panel show at the top. */
export interface ICourseSummary {
  total: number;
  done: number;
  /** Minutes left in lessons not done yet, when every one of them says. */
  minutesLeft?: number;
  /** The lesson to carry on with, or null once every lesson is done. */
  next: ILessonInfo | null;
  /** Whether `next` has been started (Resume) or not (Start). */
  resume: boolean;
}

/**
 * Where the learner should go next: the unfinished lesson they were in most
 * recently, else the first one they have not started.
 */
export function summarize(
  lessons: ReadonlyArray<ILessonInfo>,
  store: ProgressStore
): ICourseSummary {
  const open = lessons.filter(l => !store[l.path]?.done);
  let started: ILessonInfo | null = null;
  for (const lesson of open) {
    const p = store[lesson.path];
    if (p && (!started || p.seen > store[started.path].seen)) {
      started = lesson;
    }
  }
  const next = started ?? open[0] ?? null;
  const known = open.every(l => l.minutes !== undefined);
  const summary: ICourseSummary = {
    total: lessons.length,
    done: lessons.length - open.length,
    next,
    resume: !!started
  };
  if (known && open.length) {
    summary.minutesLeft = open.reduce((sum, l) => sum + (l.minutes ?? 0), 0);
  }
  return summary;
}

/** "about 45 min", "about 1 h 20 min", "about 2 h". */
export function durationLabel(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m < 60) {
    return `about ${m} min`;
  }
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `about ${h} h ${rest} min` : `about ${h} h`;
}

/** "Good morning" before noon, "Good afternoon" until six, then "Good evening". */
export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) {
    return 'Good morning';
  }
  if (hour >= 12 && hour < 18) {
    return 'Good afternoon';
  }
  return 'Good evening';
}

/** "Lesson 3 of 8". `index` counts from zero. */
export function lessonNumber(index: number, total: number): string {
  return `Lesson ${index + 1} of ${total}`;
}

/** The course's name: course.json's title, else the served folder's name. */
export function courseTitle(manifestTitle: string | undefined, serverRoot: string): string {
  if (manifestTitle) {
    return manifestTitle;
  }
  const folder = serverRoot
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop();
  return folder && !/^[A-Za-z]:$/.test(folder) && folder !== '~'
    ? titleFromPath(folder)
    : 'Your course';
}

/**
 * Put one lesson's progress (or its removal, for `undefined`) onto the latest
 * stored copy. Each browser tab writes only what it changed, so two tabs on
 * the same course do not undo each other's progress.
 */
export function applyChange(
  stored: ProgressStore,
  path: string,
  entry: ILessonProgress | undefined
): ProgressStore {
  const next = { ...stored };
  if (entry) {
    next[path] = entry;
  } else {
    delete next[path];
  }
  return next;
}

/**
 * Carry progress over a rename or move: the entry for `from` (a notebook) or
 * for every path under it (a folder) moves to the same place under `to`.
 * Returns the store unchanged when nothing was under `from`.
 */
export function movePaths(store: ProgressStore, from: string, to: string): ProgressStore {
  if (!from || !to || from === to) {
    return store;
  }
  let moved = false;
  const next: ProgressStore = {};
  for (const [path, value] of Object.entries(store)) {
    if (path === from) {
      next[to] = value;
      moved = true;
    } else if (path.startsWith(`${from}/`)) {
      next[to + path.slice(from.length)] = value;
      moved = true;
    } else if (!(path in next)) {
      next[path] = value;
    }
  }
  return moved ? next : store;
}

/** A lesson with course.json's own title and minutes laid over what the notebook says. */
export function withManifest(info: ILessonInfo, entry: IManifestLesson | undefined): ILessonInfo {
  if (!entry) {
    return info;
  }
  return {
    ...info,
    ...(entry.title ? { title: entry.title } : {}),
    ...(entry.minutes ? { minutes: entry.minutes } : {})
  };
}
