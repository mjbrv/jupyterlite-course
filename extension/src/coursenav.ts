/**
 * Draws the course: the Lessons panel in the left sidebar and the course home
 * at the top of the launcher. Both are plain DOM built from what course.ts
 * works out; index.ts finds the lessons, keeps the progress and decides when to
 * redraw. Each draw replaces the whole content, which is small.
 */
import {
  ICourseSummary,
  ILessonInfo,
  LessonStatus,
  ProgressStore,
  durationLabel,
  greeting,
  lessonNumber,
  lessonStatus
} from './course';

/** Everything either view shows at one moment. */
export interface ICourseView {
  title: string;
  lessons: ReadonlyArray<ILessonInfo>;
  progress: ProgressStore;
  summary: ICourseSummary;
  /** The lesson open in the main area, if any. */
  current?: string;
  /** True while lessons are still being looked for the first time. */
  loading: boolean;
  /** What is wrong with course.json, for the course's author. */
  problems?: ReadonlyArray<string>;
}

export interface ICourseActions {
  /** Open a lesson; `resume` scrolls to where the learner left off. */
  open(path: string, resume: boolean): void;
  /** Mark a lesson done or not done. */
  setDone(path: string, done: boolean): void;
  /** Look for lessons again. */
  refresh(): void;
  /** Open the course home. */
  home(): void;
}

const svg = (body: string, size = 16): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" ` +
  `stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON_DONE = svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>');
export const ICON_NEW = svg('<circle cx="12" cy="12" r="9"/>');
export const ICON_PLAY = svg('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>');
export const ICON_REFRESH = svg('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>');
export const ICON_HOME = svg('<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5"/>');
export const ICON_BOOK = svg(
  '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>'
);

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

/** A ring that fills as the lesson is read: empty, partly drawn, or a check. */
function statusIcon(status: LessonStatus, fraction: number): HTMLElement {
  const icon = el('span', `kg-status kg-status-${status}`);
  if (status === 'done') {
    icon.innerHTML = ICON_DONE;
  } else if (status === 'new') {
    icon.innerHTML = ICON_NEW;
  } else {
    // r = 9 -> circumference 56.5
    const drawn = Math.max(0.08, Math.min(1, fraction)) * 56.5;
    icon.innerHTML = svg(
      '<circle cx="12" cy="12" r="9" opacity="0.3"/>' +
        `<circle cx="12" cy="12" r="9" stroke-dasharray="${drawn.toFixed(1)} 60" ` +
        'transform="rotate(-90 12 12)"/>'
    );
  }
  return icon;
}

function statusText(status: LessonStatus, fraction: number): string {
  if (status === 'done') {
    return 'Done';
  }
  if (status === 'started') {
    return `${Math.round(fraction * 100)}% read`;
  }
  return 'Not started';
}

function progressBar(fraction: number, label: string): HTMLElement {
  const track = el('div', 'kg-bar');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-label', label);
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  track.setAttribute('aria-valuenow', String(percent));
  const fill = el('div', 'kg-bar-fill');
  fill.style.width = `${percent}%`;
  track.append(fill);
  return track;
}

function summaryLine(view: ICourseView): string {
  const { total, done, minutesLeft } = view.summary;
  const parts = [`${total} ${total === 1 ? 'lesson' : 'lessons'}`, `${done} done`];
  if (minutesLeft !== undefined && done < total) {
    parts.push(`${durationLabel(minutesLeft)} left`);
  }
  return parts.join(' · ');
}

/** Tag a lesson row or card so the right-click menu knows which lesson it is. */
function tagLesson(node: HTMLElement, path: string, done: boolean): void {
  node.dataset.kgLesson = path;
  node.dataset.kgDone = done ? 'true' : 'false';
}

/** The Lessons panel in the left sidebar. */
export function renderPanel(
  host: HTMLElement,
  view: ICourseView,
  actions: ICourseActions
): void {
  host.replaceChildren();

  const head = el('div', 'kg-panel-head');
  const titles = el('div', 'kg-panel-titles');
  titles.append(el('div', 'kg-panel-title', view.title));
  if (view.lessons.length) {
    titles.append(el('div', 'kg-panel-sub', summaryLine(view)));
  }
  const tools = el('div', 'kg-panel-tools');
  const homeBtn = el('button', 'kg-icon-button');
  homeBtn.type = 'button';
  homeBtn.innerHTML = ICON_HOME;
  homeBtn.title = 'Open the course home';
  homeBtn.setAttribute('aria-label', 'Open the course home');
  homeBtn.addEventListener('click', () => actions.home());
  const refresh = el('button', 'kg-icon-button');
  refresh.type = 'button';
  refresh.innerHTML = ICON_REFRESH;
  refresh.title = 'Look for lessons again';
  refresh.setAttribute('aria-label', 'Look for lessons again');
  refresh.addEventListener('click', () => actions.refresh());
  tools.append(homeBtn, refresh);
  head.append(titles, tools);
  host.append(head);

  if (view.problems?.length) {
    const box = el('div', 'kg-course-problems');
    // Not a live region: the panel is redrawn as the learner scrolls.
    box.setAttribute('role', 'note');
    box.append(el('p', 'kg-course-problems-title', 'course.json needs a fix'));
    const list = el('ul', 'kg-course-problems-list');
    for (const problem of view.problems.slice(0, 5)) {
      list.append(el('li', '', problem));
    }
    if (view.problems.length > 5) {
      list.append(el('li', '', `…and ${view.problems.length - 5} more.`));
    }
    box.append(list);
    host.append(box);
  }

  if (view.lessons.length) {
    host.append(
      progressBar(
        view.summary.total ? view.summary.done / view.summary.total : 0,
        'Lessons done'
      )
    );
  }

  if (!view.lessons.length) {
    const empty = el('div', 'kg-empty');
    if (view.loading) {
      empty.append(el('p', 'kg-empty-text', 'Looking for lessons…'));
    } else {
      empty.innerHTML = ICON_BOOK.replace('width="16" height="16"', 'width="28" height="28"');
      empty.append(
        el('p', 'kg-empty-title', 'No lessons in this folder yet'),
        el(
          'p',
          'kg-empty-text',
          'Right-click a notebook and choose "Lesson: Mark This Notebook as a Lesson", ' +
            'or list your lessons in a course.json file at the top of the folder.'
        )
      );
    }
    host.append(empty);
    return;
  }

  const list = el('ol', 'kg-lessons');
  list.setAttribute('aria-label', 'Lessons');
  view.lessons.forEach((lesson, i) => {
    const p = view.progress[lesson.path];
    const status = lessonStatus(p);
    const item = el('li', 'kg-lesson');
    const button = el('button', 'kg-lesson-button');
    button.type = 'button';
    if (lesson.path === view.current) {
      button.classList.add('kg-current');
      button.setAttribute('aria-current', 'page');
    }
    if (view.summary.next?.path === lesson.path) {
      button.classList.add('kg-next');
    }
    const text = el('span', 'kg-lesson-text');
    text.append(el('span', 'kg-lesson-title', lesson.title));
    const meta = [lessonNumber(i, view.lessons.length).replace(/ of \d+$/, '')];
    meta.push(statusText(status, p?.fraction ?? 0));
    if (lesson.minutes && status !== 'done') {
      meta.push(`${lesson.minutes} min`);
    }
    text.append(el('span', 'kg-lesson-meta', meta.join(' · ')));
    button.append(statusIcon(status, p?.fraction ?? 0), text);
    button.title = `${lesson.title} (${lesson.path})`;
    button.addEventListener('click', () => actions.open(lesson.path, status === 'started'));
    tagLesson(button, lesson.path, status === 'done');
    item.append(button);
    list.append(item);
  });
  host.append(list);
}

/** The course home, drawn at the top of the launcher. */
export function renderHome(
  host: HTMLElement,
  view: ICourseView,
  actions: ICourseActions,
  now: Date
): void {
  host.replaceChildren();
  if (!view.lessons.length) {
    host.hidden = true;
    return;
  }
  host.hidden = false;

  const head = el('div', 'kg-home-head');
  const titles = el('div', 'kg-home-titles');
  titles.append(
    el('div', 'kg-home-greeting', greeting(now.getHours())),
    el('h1', 'kg-home-title', view.title),
    el('div', 'kg-home-sub', summaryLine(view))
  );
  head.append(titles);
  host.append(head);

  const { next, resume } = view.summary;
  const hero = el('div', 'kg-hero');
  if (next) {
    const index = view.lessons.findIndex(l => l.path === next.path);
    const p = view.progress[next.path];
    const icon = el('span', 'kg-hero-icon');
    icon.innerHTML = ICON_PLAY.replace('width="16" height="16"', 'width="22" height="22"');
    const text = el('div', 'kg-hero-text');
    text.append(
      el('div', 'kg-hero-kicker', resume ? 'Continue where you left off' : 'Up next'),
      el('div', 'kg-hero-title', next.title)
    );
    const detail = [lessonNumber(index, view.lessons.length)];
    if (resume && p) {
      detail.push(`${Math.round(p.fraction * 100)}% read`);
    }
    if (next.minutes) {
      detail.push(`${next.minutes} min`);
    }
    text.append(el('div', 'kg-hero-detail', detail.join(' · ')));
    const go = el('button', 'kg-hero-button', resume ? 'Resume' : 'Start');
    go.type = 'button';
    go.addEventListener('click', () => actions.open(next.path, resume));
    hero.append(icon, text, go);
    hero.addEventListener('click', ev => {
      if (ev.target !== go) {
        actions.open(next.path, resume);
      }
    });
  } else {
    hero.classList.add('kg-hero-done');
    const icon = el('span', 'kg-hero-icon');
    icon.innerHTML = ICON_DONE.replace('width="16" height="16"', 'width="22" height="22"');
    const text = el('div', 'kg-hero-text');
    text.append(
      el('div', 'kg-hero-kicker', 'Course complete'),
      el('div', 'kg-hero-title', 'You have finished every lesson'),
      el('div', 'kg-hero-detail', 'Open any lesson below to go over it again.')
    );
    hero.append(icon, text);
  }
  host.append(hero);

  host.append(el('h2', 'kg-home-section', 'Lessons'));
  const grid = el('div', 'kg-cards');
  view.lessons.forEach((lesson, i) => {
    const p = view.progress[lesson.path];
    const status = lessonStatus(p);
    const card = el('button', `kg-card kg-card-${status}`);
    card.type = 'button';
    if (next?.path === lesson.path) {
      card.classList.add('kg-next');
    }
    const top = el('div', 'kg-card-top');
    const meta = [`Lesson ${i + 1}`];
    if (lesson.minutes && status !== 'done') {
      meta.push(`${lesson.minutes} min`);
    }
    top.append(el('span', 'kg-card-meta', meta.join(' · ')), statusIcon(status, p?.fraction ?? 0));
    card.append(
      top,
      el('div', 'kg-card-title', lesson.title),
      progressBar(status === 'done' ? 1 : (p?.fraction ?? 0), `${lesson.title} progress`)
    );
    card.title = `${lesson.title}: ${statusText(status, p?.fraction ?? 0)}`;
    card.addEventListener('click', () => actions.open(lesson.path, status === 'started'));
    tagLesson(card, lesson.path, status === 'done');
    grid.append(card);
  });
  host.append(grid);

  host.append(el('h2', 'kg-home-section', 'Start something new'));
}
