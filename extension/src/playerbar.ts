/**
 * The narration player bar: the strip docked under a lesson with previous /
 * play-pause / next, the current step, progress and speed. This file only
 * draws it and reports presses; what a press does is decided in index.ts.
 */

/** Everything the bar shows at one moment. */
export interface IPlayerBarView {
  playing: boolean;
  /** What pressing the round button will do, e.g. "Pause" or "Play the next part". */
  playLabel: string;
  /** "3 of 14". */
  step: string;
  /** A short name for the current step. */
  title: string;
  /** How far through the whole lesson, from 0 to 1. */
  fraction: number;
  /** "0:12 / 1:05" for an audio file; empty for read-aloud text. */
  time: string;
  /** "1.25×". */
  speed: string;
  hasPrevious: boolean;
  hasNext: boolean;
}

export interface IPlayerBarActions {
  toggle(): void;
  previous(): void;
  next(): void;
  /** Scroll to the current step. */
  reveal(): void;
  /** Move to the next speed. */
  speed(): void;
  close(): void;
}

const svg = (body: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;

const ICON_PLAY = svg(
  '<path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/>',
  18
);
const ICON_PAUSE = svg(
  '<rect fill="currentColor" x="6.5" y="5" width="4" height="14" rx="1.2"/><rect fill="currentColor" x="13.5" y="5" width="4" height="14" rx="1.2"/>',
  18
);
const ICON_PREVIOUS = svg(
  '<rect fill="currentColor" x="5" y="5.5" width="2.4" height="13" rx="1"/><path fill="currentColor" d="M19 6.4v11.2a.9.9 0 0 1-1.4.75l-8.2-5.6a.9.9 0 0 1 0-1.5l8.2-5.6A.9.9 0 0 1 19 6.4z"/>'
);
const ICON_NEXT = svg(
  '<rect fill="currentColor" x="16.6" y="5.5" width="2.4" height="13" rx="1"/><path fill="currentColor" d="M5 6.4v11.2a.9.9 0 0 0 1.4.75l8.2-5.6a.9.9 0 0 0 0-1.5L6.4 5.65A.9.9 0 0 0 5 6.4z"/>'
);
const ICON_CLOSE = svg(
  '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M7 7l10 10M17 7L7 17"/>'
);

function button(className: string, label: string, html: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.innerHTML = html;
  node.title = label;
  node.setAttribute('aria-label', label);
  // A double-click on a notebook would otherwise start editing a cell.
  node.addEventListener('dblclick', ev => ev.stopPropagation());
  return node;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}

export class PlayerBar {
  readonly node: HTMLElement;

  private _toggle: HTMLButtonElement;
  private _previous: HTMLButtonElement;
  private _next: HTMLButtonElement;
  private _where: HTMLButtonElement;
  private _step: HTMLElement;
  private _title: HTMLElement;
  private _track: HTMLElement;
  private _fill: HTMLElement;
  private _time: HTMLElement;
  private _speed: HTMLButtonElement;
  private _playing: boolean | null = null;

  constructor(actions: IPlayerBarActions) {
    const node = (this.node = document.createElement('div'));
    node.className = 'jp-course-player';
    node.setAttribute('role', 'region');
    node.setAttribute('aria-label', 'Narration player');

    this._previous = button('jp-course-player-btn jp-course-player-prev', 'Previous part', ICON_PREVIOUS);
    this._toggle = button('jp-course-player-toggle', 'Play', ICON_PLAY);
    this._next = button('jp-course-player-btn jp-course-player-next', 'Next part', ICON_NEXT);
    const controls = document.createElement('div');
    controls.className = 'jp-course-player-controls';
    controls.append(this._previous, this._toggle, this._next);

    this._where = button('jp-course-player-where', 'Go to this part of the lesson', '');
    this._step = document.createElement('span');
    this._step.className = 'jp-course-player-step';
    this._title = document.createElement('span');
    this._title.className = 'jp-course-player-title';
    this._where.append(this._step, this._title);

    this._track = document.createElement('div');
    this._track.className = 'jp-course-player-track';
    this._track.setAttribute('role', 'progressbar');
    this._track.setAttribute('aria-label', 'Lesson progress');
    this._track.setAttribute('aria-valuemin', '0');
    this._track.setAttribute('aria-valuemax', '100');
    this._fill = document.createElement('div');
    this._fill.className = 'jp-course-player-fill';
    this._track.append(this._fill);

    const middle = document.createElement('div');
    middle.className = 'jp-course-player-middle';
    middle.append(this._where, this._track);

    this._time = document.createElement('span');
    this._time.className = 'jp-course-player-time';
    this._speed = button('jp-course-player-speed', 'Narration speed', '');
    const close = button('jp-course-player-btn jp-course-player-close', 'Close the player', ICON_CLOSE);

    node.append(controls, middle, this._time, this._speed, close);

    this._previous.addEventListener('click', () => actions.previous());
    this._toggle.addEventListener('click', () => actions.toggle());
    this._next.addEventListener('click', () => actions.next());
    this._where.addEventListener('click', () => actions.reveal());
    this._speed.addEventListener('click', () => actions.speed());
    close.addEventListener('click', () => actions.close());
  }

  update(view: IPlayerBarView): void {
    if (view.playing !== this._playing) {
      this._playing = view.playing;
      this._toggle.innerHTML = view.playing ? ICON_PAUSE : ICON_PLAY;
      this.node.dataset.state = view.playing ? 'playing' : 'paused';
    }
    if (this._toggle.title !== view.playLabel) {
      this._toggle.title = view.playLabel;
      this._toggle.setAttribute('aria-label', view.playLabel);
    }
    this._previous.disabled = !view.hasPrevious;
    this._next.disabled = !view.hasNext;
    setText(this._step, view.step);
    setText(this._title, view.title);
    const percent = Math.round(view.fraction * 1000) / 10;
    this._fill.style.width = `${percent}%`;
    this._track.setAttribute('aria-valuenow', String(Math.round(percent)));
    this._track.setAttribute('aria-valuetext', `Part ${view.step}`);
    setText(this._time, view.time);
    this._time.hidden = !view.time;
    setText(this._speed, view.speed);
    const speedLabel = `Narration speed: ${view.speed}. Press to change.`;
    if (this._speed.title !== speedLabel) {
      this._speed.title = speedLabel;
      this._speed.setAttribute('aria-label', speedLabel);
    }
  }
}
