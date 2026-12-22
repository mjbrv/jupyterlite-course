/**
 * Exercise cells: a code cell set up as a "Try it" task, with hints, a check
 * written in Python, and a solution that shows after two tries. This file
 * reads and writes the setup, words the feedback and keeps the record of
 * solved exercises; index.ts draws the cell and runs the check.
 *
 * The setup is kept in the cell's metadata, beside narration:
 *
 *   "course": {
 *     "exercise": {
 *       "task": "Make `total` hold the sum of the prices.",
 *       "hints": ["Python has a built-in that adds up a list.", "Try `sum(prices)`."],
 *       "check": "assert total == 15, f'total is {total}, it should be 15'",
 *       "solution": "prices = [4, 5, 3, 3]\ntotal = sum(prices)\nprint(total)",
 *       "starter": "prices = [4, 5, 3, 3]\ntotal = ...\nprint(total)"
 *     }
 *   }
 *
 * The check runs in the kernel after the learner's code, so it sees the names
 * that code made. It passes when it raises nothing; an AssertionError's
 * message is shown to the learner as the reason. Checks are Python, so they
 * need a Python kernel.
 *
 * Use `...` as the blank in starting code, not `___`: in IPython `___` is a
 * name that exists (the third-last result), so it would not fail.
 *
 * Without "starter" there is no starting code to go back to, and Reset is
 * not offered.
 */

export interface IExercise {
  /** What to do, in a sentence or two. `code` shows as code. */
  task: string;
  /** Shown one at a time. */
  hints: string[];
  /** Python run after the learner's code; empty means "runs without errors". */
  check: string;
  /** Shown after two tries that did not pass. May be empty. */
  solution: string;
  /** The code Reset puts back; null when none was stored. */
  starter: string | null;
}

/** Tries before the solution is offered. */
export const TRIES_BEFORE_SOLUTION = 2;

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The exercise set up on a cell, or null when it has none or it is malformed. */
export function readExercise(courseMeta: unknown): IExercise | null {
  if (typeof courseMeta !== 'object' || courseMeta === null) {
    return null;
  }
  const raw = (courseMeta as { exercise?: unknown }).exercise;
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const hints = Array.isArray(r.hints)
    ? r.hints.filter((h): h is string => typeof h === 'string' && !!h.trim()).map(h => h.trim())
    : [];
  return {
    task: text(r.task).trim(),
    hints,
    check: text(r.check),
    solution: text(r.solution),
    starter: typeof r.starter === 'string' ? r.starter : null
  };
}

/** The metadata to store for an exercise: empty parts are left out. */
export function writeExercise(ex: IExercise): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (ex.task.trim()) {
    out.task = ex.task.trim();
  }
  const hints = ex.hints.map(h => h.trim()).filter(Boolean);
  if (hints.length) {
    out.hints = hints;
  }
  if (ex.check.trim()) {
    out.check = ex.check.replace(/\s+$/, '');
  }
  if (ex.solution.trim()) {
    out.solution = ex.solution.replace(/\s+$/, '');
  }
  if (ex.starter !== null) {
    out.starter = ex.starter;
  }
  return out;
}

/**
 * Hints as the author types them in one box: separated by a blank line, so a
 * hint can run over several lines.
 */
export function splitHints(value: string): string[] {
  return value
    .split(/\n\s*\n/)
    .map(h => h.trim())
    .filter(Boolean);
}

export function joinHints(hints: readonly string[]): string {
  return hints.join('\n\n');
}

/**
 * The check as code the kernel runs. It runs inside a function, so names the
 * check makes do not end up among the learner's, and the function is removed
 * afterwards. Reading the learner's names still works: they are globals.
 */
export function wrapCheck(check: string): string {
  const body = check
    .replace(/\r\n?/g, '\n')
    .replace(/\s+$/, '')
    .split('\n')
    .map(line => (line.trim() ? '    ' + line : ''))
    .join('\n');
  return (
    'def __koolgee_check():\n' +
    (body.trim() ? body : '    pass') +
    '\ntry:\n    __koolgee_check()\nfinally:\n    del __koolgee_check\n'
  );
}

/** How one press of Check answer ended. */
export type CheckOutcome =
  /** The learner's code raised an error; the error box under it explains. */
  | { kind: 'code-error' }
  /** No kernel to run in. */
  | { kind: 'no-kernel' }
  /** The kernel is not Python, so the check cannot run in it. */
  | { kind: 'not-python'; language: string }
  /** The cell was already running when Check answer was pressed. */
  | { kind: 'busy' }
  /** The check ran and raised nothing. */
  | { kind: 'pass' }
  /** The check raised this error. */
  | { kind: 'fail'; ename: string; evalue: string };

export interface IFeedback {
  solved: boolean;
  /** Counts as a try towards the solution. */
  counts: boolean;
  /** One or two sentences; `code` shows as code. */
  message: string;
}

/** What the learner is told after Check answer. */
export function feedback(outcome: CheckOutcome): IFeedback {
  switch (outcome.kind) {
    case 'pass':
      return { solved: true, counts: false, message: 'Your code does what the task asks.' };
    case 'no-kernel':
      return {
        solved: false,
        counts: false,
        message: 'There is no kernel to run your code in. Start one from the top right, then check again.'
      };
    case 'not-python':
      return {
        solved: false,
        counts: false,
        message: `Checks are written in Python, but this notebook runs ${
          outcome.language || 'another language'
        }. Switch the kernel to Python to check your answer.`
      };
    case 'busy':
      return {
        solved: false,
        counts: false,
        message: 'This cell is still running. Wait for it to finish, then check again.'
      };
    case 'code-error':
      return {
        solved: false,
        counts: true,
        message: 'Your code stopped with an error. The box under the cell explains it; fix that first.'
      };
    case 'fail': {
      const { ename, evalue } = outcome;
      if (ename === 'AssertionError') {
        return {
          solved: false,
          counts: true,
          message: evalue.trim()
            ? evalue.trim()
            : 'It runs, but the result is not right yet. Read the task again, or open a hint.'
        };
      }
      const missing = /name '([^']+)' is not defined/.exec(evalue);
      if (ename === 'NameError' && missing) {
        return {
          solved: false,
          counts: true,
          message: `\`${missing[1]}\` doesn't exist yet: your code needs to create it.`
        };
      }
      if (ename === 'KeyboardInterrupt') {
        return { solved: false, counts: false, message: 'The check was stopped.' };
      }
      return {
        solved: false,
        counts: true,
        message: `The check found a problem: \`${ename}: ${evalue}\``
      };
    }
  }
}

/** Whether to offer the solution now. */
export function solutionReady(ex: IExercise, tries: number, solved: boolean): boolean {
  return !!ex.solution.trim() && !solved && tries >= TRIES_BEFORE_SOLUTION;
}

/** The hint button's words, or null once every hint is out. */
export function hintButtonLabel(shown: number, total: number): string | null {
  if (total === 0 || shown >= total) {
    return null;
  }
  return total === 1 ? 'Show hint' : `Show hint ${shown + 1} of ${total}`;
}

// ----- Solved exercises, kept in the browser -----

/** Solved exercise cells (by cell id) for each notebook path. */
export type SolvedStore = { [path: string]: string[] };

/** Keep what looks right of a stored record; drop anything malformed. */
export function readSolved(json: unknown): SolvedStore {
  const store: SolvedStore = {};
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return store;
  }
  for (const [path, ids] of Object.entries(json as Record<string, unknown>)) {
    if (Array.isArray(ids)) {
      const clean = ids.filter((id): id is string => typeof id === 'string' && !!id);
      if (clean.length) {
        store[path] = [...new Set(clean)];
      }
    }
  }
  return store;
}

export function isSolved(store: SolvedStore, path: string, id: string): boolean {
  return !!store[path]?.includes(id);
}

/** Record an exercise as solved, or forget it (Reset). Returns a new store. */
export function setSolved(
  store: SolvedStore,
  path: string,
  id: string,
  solved: boolean
): SolvedStore {
  const ids = (store[path] ?? []).filter(x => x !== id);
  if (solved) {
    ids.push(id);
  }
  const next = { ...store };
  if (ids.length) {
    next[path] = ids;
  } else {
    delete next[path];
  }
  return next;
}

/** A notebook was renamed or moved: its record goes with it. */
export function moveSolved(store: SolvedStore, from: string, to: string): SolvedStore {
  if (!store[from] || from === to) {
    return store;
  }
  const next = { ...store, [to]: [...new Set([...(store[to] ?? []), ...store[from]])] };
  delete next[from];
  return next;
}

/** A short, stable hash of some text (djb2), for keys. */
function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/**
 * Keys for the solved record, one per exercise of a notebook, in order. They
 * come from what each exercise asks, not from cell ids: notebooks saved in
 * the older format (4.4) keep no ids, so theirs change on every load.
 * Exercises that are exactly alike are told apart by their order.
 */
export function exerciseKeys(exercises: readonly IExercise[]): string[] {
  const seen = new Map<string, number>();
  return exercises.map(ex => {
    const base = 'x' + hash([ex.task, ex.starter ?? '', ex.check].join('\u0000'));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  });
}

/** "2 of 4 done", for the header of each exercise. */
export function doneLabel(solved: number, total: number): string {
  return `${solved} of ${total} done`;
}
