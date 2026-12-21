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

/**
 * The text of a cell's first level-1 or level-2 heading: Markdown (# / ## or an
 * underlined "Title / =====") or HTML (<h1> / <h2>). Lines inside ``` or ~~~
 * code blocks are not headings, even when they start with #.
 */
function topHeading(source: string): string | null {
  const lines = source.split(/\r?\n/);
  let fence: string | null = null;
  const prose = lines.map(line => {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) {
        fence = null;
      }
      return '';
    }
    if (mark) {
      fence = mark;
      return '';
    }
    return line;
  });

  // The first Markdown heading, with its offset in the cell.
  let md: { at: number; text: string } | null = null;
  let at = 0;
  for (let i = 0; i < prose.length && !md; i++) {
    const line = prose[i];
    const atx = /^\s{0,3}#{1,2}[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (atx) {
      md = { at, text: atx[1] };
    } else if (
      i + 1 < prose.length &&
      line.trim() &&
      !/^\s{0,3}([-*+>#]|\d+[.)])/.test(line) &&
      /^\s{0,3}(=+|-+)[ \t]*$/.test(prose[i + 1])
    ) {
      md = { at, text: line.trim() };
    }
    at += line.length + 1;
  }

  const html = /<h([12])\b[^>]*>([\s\S]*?)<\/h\1>/i.exec(prose.join('\n'));
  const pick = html && (!md || html.index < md.at) ? html[2] : md?.text;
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
 * -1 for cells above the first heading, or when there are no sections.
 */
export function sectionAt(sections: ReadonlyArray<ISection>, cellIndex: number): number {
  let found = -1;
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
