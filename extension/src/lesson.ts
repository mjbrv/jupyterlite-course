/**
 * Wording and arithmetic for the narration player bar. Nothing here touches the
 * page, so it can be tested on its own.
 */
import { toSpeakableText } from './narration';

/** Speeds the bar's speed button steps through, slowest first. */
export const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

/** The speed after `rate` in SPEEDS; after the fastest comes the slowest. */
export function nextSpeed(rate: number): number {
  const faster = SPEEDS.find(speed => speed > rate + 0.001);
  return faster ?? SPEEDS[0];
}

/** "1×", "1.25×". */
export function speedLabel(rate: number): string {
  return `${Number(rate.toFixed(2))}×`;
}

/** Seconds as a clock: 65 -> "1:05". Anything unusable reads "0:00". */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const whole = Math.floor(seconds);
  const s = String(whole % 60).padStart(2, '0');
  return `${Math.floor(whole / 60)}:${s}`;
}

/**
 * "3 of 14". `index` counts from zero. Lessons often number their own headings
 * ("Step 2 · Add style"), so the bar counts without a word that could clash.
 */
export function stepLabel(index: number, total: number): string {
  return `${index + 1} of ${total}`;
}

/**
 * How far through the lesson the listener is, from 0 to 1: the finished steps
 * plus the heard part of the current one.
 */
export function lessonFraction(
  index: number,
  total: number,
  stepFraction: number
): number {
  if (total <= 0 || index < 0) {
    return 0;
  }
  const part = Math.min(1, Math.max(0, stepFraction || 0));
  return Math.min(1, (index + part) / total);
}

/**
 * Where "Previous" goes: back to the start of this step once some of it has
 * been heard, otherwise to the step before.
 */
export function previousStep(index: number, heardSome: boolean): number {
  return heardSome ? index : Math.max(0, index - 1);
}

function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) {
    return clean;
  }
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max / 2 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

/**
 * A short name for a lesson step, taken from the cell itself: its heading if it
 * has one, then a bold lead-in, otherwise its first words (or first line of code).
 */
export function stepTitle(type: string, source: string, max = 60): string {
  if (type === 'code') {
    const line = source
      .split('\n')
      .map(l => l.trim())
      .find(l => l && !/^%%?\w/.test(l));
    return line ? shorten(line.replace(/^#+\s*/, ''), max) : 'Code';
  }
  const html = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(source);
  if (html && toSpeakableText(html[1])) {
    return shorten(toSpeakableText(html[1]), max);
  }
  const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(source);
  if (heading && toSpeakableText(heading[1])) {
    return shorten(toSpeakableText(heading[1]), max);
  }
  // A callout that opens with a bold lead, as the course's tip boxes do.
  const lead =
    /^\s*(?:<(?!strong\b|b\b)[^>]+>\s*)*<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(
      source
    )?.[2] ?? /^\s*(?:>\s*)?\*\*(.+?)\*\*/.exec(source)?.[1];
  if (lead && toSpeakableText(lead)) {
    return shorten(toSpeakableText(lead), max);
  }
  const text = toSpeakableText(source);
  return text ? shorten(text, max) : 'Step';
}

// ----- The lesson progress strip -----
// Shown only on notebooks that say they are lessons, in their own metadata:
//   "metadata": { "course": { "lesson": true } }
// so a student's own notebook, or one that merely has narration, never gets it.

/** True when a notebook's "course" metadata marks it as a lesson. */
export function isLesson(meta: unknown): boolean {
  return (
    typeof meta === 'object' &&
    meta !== null &&
    (meta as { lesson?: unknown }).lesson === true
  );
}

/** One part of a lesson: a Markdown cell that opens with a top-level heading. */
export interface ISection {
  /** The cell's position in the notebook. */
  index: number;
  title: string;
}

/** The text of a cell's first level-1 or level-2 heading, Markdown or HTML. */
function topHeading(source: string): string | null {
  const html = /<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/i.exec(source);
  const md = /^\s{0,3}#{1,2}\s+(.+?)\s*#*\s*$/m.exec(source);
  // Whichever comes first in the cell.
  const pick =
    html && (!md || html.index < md.index) ? html[2] : md ? md[1] : null;
  const text = pick ? toSpeakableText(pick) : '';
  return text || null;
}

/** The lesson's parts, in order: its Markdown cells with a # or ## heading. */
export function lessonSections(
  cells: ReadonlyArray<{ type: string; source: string }>
): ISection[] {
  const sections: ISection[] = [];
  cells.forEach((cell, index) => {
    if (cell.type !== 'markdown') {
      return;
    }
    const title = topHeading(cell.source);
    if (title) {
      sections.push({ index, title: shorten(title, 60) });
    }
  });
  return sections;
}

/**
 * Which section a cell belongs to: the last one starting at or before it.
 * Cells above the first heading belong to the first section; -1 if there are none.
 */
export function sectionAt(sections: ReadonlyArray<ISection>, cellIndex: number): number {
  if (sections.length === 0) {
    return -1;
  }
  let found = 0;
  sections.forEach((section, i) => {
    if (section.index <= cellIndex) {
      found = i;
    }
  });
  return found;
}

/**
 * How far down the lesson the reader has scrolled, from 0 to 1. A lesson that
 * fits on the screen counts as read to the end.
 */
export function scrollFraction(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number
): number {
  const room = scrollHeight - clientHeight;
  if (!Number.isFinite(room) || room <= 1) {
    return 1;
  }
  return Math.min(1, Math.max(0, scrollTop / room));
}
