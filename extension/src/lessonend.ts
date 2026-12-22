/**
 * The card at the end of every lesson: "Mark lesson complete" until the
 * learner presses it, then "Lesson complete" with the way on (the next lesson
 * not done yet, or back to the course home). Pure logic plus a small DOM
 * builder; the course-nav plugin in index.ts places it and keeps it current.
 */
import { ILessonInfo, ProgressStore } from './course';

export interface ILessonEnd {
  done: boolean;
  /** The lesson to go on to: the next one in order that is not done yet. */
  next: ILessonInfo | null;
  /** The next lesson's place in the course, from 1, when there is one. */
  nextNumber: number;
  /** True once every lesson in the course is done. */
  courseDone: boolean;
}

/** What the card at the end of the lesson at `path` shows. */
export function lessonEnd(
  lessons: ReadonlyArray<ILessonInfo>,
  progress: ProgressStore,
  path: string
): ILessonEnd {
  const done = !!progress[path]?.done;
  const at = lessons.findIndex(l => l.path === path);
  // After this lesson first, then from the top for any left behind.
  const order = at < 0 ? [...lessons] : [...lessons.slice(at + 1), ...lessons.slice(0, at)];
  const next = order.find(l => !progress[l.path]?.done) ?? null;
  return {
    done,
    next,
    nextNumber: next ? lessons.indexOf(next) + 1 : 0,
    courseDone: done && !next
  };
}

export interface ILessonEndActions {
  setDone(done: boolean): void;
  open(path: string): void;
  home(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

let guarded = false;

/**
 * JupyterLab reads shortcuts on the way down to the focused element, so the
 * notebook's command-mode Enter (edit the cell) would win over a focused card
 * button. Stop Enter and Space for those buttons before that, once per page;
 * the button still gets its click.
 */
function guardButtonKeys(): void {
  if (guarded) {
    return;
  }
  guarded = true;
  window.addEventListener(
    'keydown',
    event => {
      const target = event.target as Element | null;
      if (
        (event.key === 'Enter' || event.key === ' ') &&
        !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) &&
        target instanceof HTMLButtonElement &&
        target.closest('.kg-lesson-end')
      ) {
        event.stopPropagation();
      }
    },
    true
  );
}

/**
 * Draw the card into `host`, replacing what was there. The card is drawn
 * again only when what it shows changes, so a redraw from scrolling never
 * swaps the button out from under a click.
 */
export function renderLessonEnd(
  host: HTMLElement,
  end: ILessonEnd,
  actions: ILessonEndActions
): void {
  const key = JSON.stringify([
    end.done,
    end.next?.path,
    end.next?.title,
    end.nextNumber,
    end.courseDone
  ]);
  if (host.dataset.key === key) {
    return;
  }
  host.dataset.key = key;
  if (!host.dataset.keys) {
    // The card sits inside the notebook, which pulls focus back to its active
    // cell and moves it again on every key: keep both to the card.
    host.dataset.keys = 'own';
    host.addEventListener('focusin', event => event.stopPropagation());
    host.addEventListener('keydown', event => event.stopPropagation());
    guardButtonKeys();
  }
  host.replaceChildren();
  host.dataset.done = String(end.done);
  if (!end.done) {
    host.append(
      el('p', 'kg-end-text', 'You reached the end of this lesson.'),
      el('button', 'kg-end-primary', '✓ Mark lesson complete')
    );
    (host.lastElementChild as HTMLButtonElement).type = 'button';
    host.lastElementChild!.addEventListener('click', () => actions.setDone(true));
    return;
  }
  host.append(el('p', 'kg-end-title', end.courseDone ? '🎉 Course complete' : '✓ Lesson complete'));
  const row = el('div', 'kg-end-row');
  const go = el(
    'button',
    'kg-end-primary',
    end.next ? `Next: Lesson ${end.nextNumber} · ${end.next.title} →` : 'Back to the course home'
  );
  go.type = 'button';
  go.addEventListener('click', () => (end.next ? actions.open(end.next.path) : actions.home()));
  const undo = el('button', 'kg-end-undo', 'Mark as not done');
  undo.type = 'button';
  undo.title = 'This lesson no longer counts as done; your place in it is kept';
  undo.addEventListener('click', () => actions.setDone(false));
  row.append(go, undo);
  host.append(row);
}
