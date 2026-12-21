/**
 * The lesson progress strip: a slim line along the top of a lesson that shows
 * which part the reader is in and how far down the lesson they are. It is there
 * whether or not narration is used. This file only draws it; index.ts decides
 * when it shows and what it says.
 */

/** Everything the strip shows at one moment. */
export interface ILessonProgressView {
  /** "3 of 8", or empty when the lesson has no headings. */
  step: string;
  /** The current part's heading. */
  title: string;
  /** How far down the lesson, from 0 to 1. */
  fraction: number;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}

export class LessonProgress {
  readonly node: HTMLElement;

  private _label: HTMLElement;
  private _step: HTMLElement;
  private _title: HTMLElement;
  private _track: HTMLElement;
  private _fill: HTMLElement;
  private _percent: HTMLElement;
  private _drawn = false;

  constructor() {
    const node = (this.node = document.createElement('div'));
    node.className = 'jp-course-progress';

    this._label = document.createElement('div');
    this._label.className = 'jp-course-progress-label';
    const badge = document.createElement('span');
    badge.className = 'jp-course-progress-badge';
    badge.textContent = 'Lesson';
    this._step = document.createElement('span');
    this._step.className = 'jp-course-progress-step';
    this._title = document.createElement('span');
    this._title.className = 'jp-course-progress-title';
    this._label.append(badge, this._step, this._title);

    this._track = document.createElement('div');
    this._track.className = 'jp-course-progress-track';
    this._track.setAttribute('role', 'progressbar');
    this._track.setAttribute('aria-label', 'How far through the lesson');
    this._track.setAttribute('aria-valuemin', '0');
    this._track.setAttribute('aria-valuemax', '100');
    this._fill = document.createElement('div');
    this._fill.className = 'jp-course-progress-fill';
    this._track.append(this._fill);

    this._percent = document.createElement('span');
    this._percent.className = 'jp-course-progress-percent';

    node.append(this._label, this._track, this._percent);
  }

  /** Whether update() has drawn anything yet. */
  get drawn(): boolean {
    return this._drawn;
  }

  update(view: ILessonProgressView): void {
    this._drawn = true;
    setText(this._step, view.step);
    this._step.hidden = !view.step;
    setText(this._title, view.title);
    this._title.title = view.title;
    const percent = Math.round(view.fraction * 100);
    this._fill.style.width = `${Math.round(view.fraction * 1000) / 10}%`;
    this._track.setAttribute('aria-valuenow', String(percent));
    this._track.setAttribute(
      'aria-valuetext',
      view.step ? `${percent}%, part ${view.step}: ${view.title}` : `${percent}%`
    );
    setText(this._percent, `${percent}%`);
  }
}
