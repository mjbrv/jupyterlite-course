/**
 * The slides of a notebook: which file they are in, which keys move
 * through them, and the page koolGee makes of that file. See slidemode.ts for
 * the switch and the stage.
 *
 * A deck is an ordinary web page with one `class="slide"` element per slide.
 * It runs in a sandboxed frame that cannot reach koolGee, so a small script
 * added to the page shows one slide at a time and passes key presses and
 * pointer movement out as messages.
 */

const NOTEBOOK = /\.ipynb$/i;

/** `m1/lab.ipynb` -> `m1/lab.slides.html`; undefined when it is not a notebook. */
export function slidesPath(notebookPath: string): string | undefined {
  return NOTEBOOK.test(notebookPath) ? notebookPath.replace(NOTEBOOK, '.slides.html') : undefined;
}

/** The folder at the top of a course that holds its slides, in the course's own folders. */
const SLIDES_FOLDER = 'slides';

/** What `findSlides` needs to know of an entry in a folder. */
export interface IEntry {
  name: string;
  type: string;
}

/**
 * The slides of a notebook, if there are any: beside it, or in a `slides`
 * folder at any level above that repeats the folders down to the notebook
 * (`slides/m1/lab.slides.html` for `m1/lab.ipynb`). The nearest wins.
 *
 * It lists folders instead of asking for the file, so a notebook without
 * slides leaves no "404 Not Found" behind.
 */
export async function findSlides(
  notebookPath: string,
  list: (folder: string) => Promise<ReadonlyArray<IEntry>>
): Promise<string | undefined> {
  const parts = slidesPath(notebookPath)?.split('/');
  const file = parts?.pop();
  if (!parts || !file) {
    return undefined;
  }
  const has = (entries: ReadonlyArray<IEntry>, name: string, folder: boolean) =>
    entries.some(e => e.name === name && (e.type === 'directory') === folder);

  for (let level = parts.length; level >= 0; level--) {
    let at = parts.slice(0, level);
    let entries = await list(at.join('/'));
    if (level === parts.length && has(entries, file, false)) {
      return [...at, file].join('/');
    }
    let there = true;
    for (const folder of [SLIDES_FOLDER, ...parts.slice(level)]) {
      there = has(entries, folder, true);
      if (!there) {
        break;
      }
      at = [...at, folder];
      entries = await list(at.join('/'));
    }
    if (there && has(entries, file, false)) {
      return [...at, file].join('/');
    }
  }
  return undefined;
}

export type SlideAction = 'next' | 'previous' | 'first' | 'last' | 'leave';

/** Keys while slides are open. The shortcut that opened them leaves too; see `slideAction`. */
export const SLIDE_KEYS: Readonly<Record<string, SlideAction>> = {
  ArrowRight: 'next',
  PageDown: 'next',
  ' ': 'next',
  ArrowLeft: 'previous',
  PageUp: 'previous',
  Home: 'first',
  End: 'last',
  Escape: 'leave'
};

export interface IKey {
  key: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/** What a key press does while slides are open, if anything. */
export function slideAction(e: IKey): SlideAction | undefined {
  if (e.metaKey || e.shiftKey) {
    return undefined;
  }
  if (e.altKey) {
    // Alt+S, or Ctrl+Option+S on a Mac. By place too: Option+S types "ß" there.
    return e.key.toLowerCase() === 's' || e.code === 'KeyS' ? 'leave' : undefined;
  }
  if (e.ctrlKey) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(SLIDE_KEYS, e.key) ? SLIDE_KEYS[e.key] : undefined;
}

/**
 * The slide (from 0) to show after `action`, or 'leave' for the notebook.
 * Going on from the last slide leaves, so one key carries a recording from
 * the slides into the notebook.
 */
export function moveTo(action: SlideAction, index: number, count: number): number | 'leave' {
  if (action === 'leave') {
    return 'leave';
  }
  if (count === 0) {
    return index; // a page without slides has nothing to go on from
  }
  switch (action) {
    case 'first':
      return 0;
    case 'last':
      return count - 1;
    case 'previous':
      return Math.max(0, index - 1);
    case 'next':
      return index + 1 < count ? index + 1 : 'leave';
  }
}

/** Messages between the deck's page and koolGee carry this. */
export const CHANNEL = 'koolgee-slides';

/** What a deck's page may say. Anything else it sends is ignored. */
export type DeckMessage =
  | { type: 'ready'; count: number }
  | { type: 'pong'; count: number }
  | { type: 'action'; action: SlideAction }
  | { type: 'pointer' };

const ACTIONS: ReadonlyArray<unknown> = ['next', 'previous', 'first', 'last', 'leave'];

/** Read a message from the deck's page, which is not trusted. */
export function readMessage(data: unknown): DeckMessage | undefined {
  const m = data as { channel?: unknown; type?: unknown; count?: unknown; action?: unknown } | null;
  if (!m || typeof m !== 'object' || m.channel !== CHANNEL) {
    return undefined;
  }
  if (m.type === 'ready' || m.type === 'pong') {
    const count = Number(m.count);
    return Number.isInteger(count) && count >= 0 ? { type: m.type, count } : undefined;
  }
  if (m.type === 'action') {
    return ACTIONS.includes(m.action)
      ? { type: 'action', action: m.action as SlideAction }
      : undefined;
  }
  return m.type === 'pointer' ? { type: 'pointer' } : undefined;
}

const DECK_STYLE = `
html.kg-deck, html.kg-deck body { margin: 0 !important; padding: 0 !important; height: 100% !important; overflow: hidden !important; }
html.kg-deck .notes { display: none !important; }
html.kg-deck .kg-slide {
  position: fixed !important; left: 50% !important; top: 50% !important; right: auto !important; bottom: auto !important;
  translate: -50% -50%; margin: 0 !important; box-sizing: border-box;
  width: min(100vw, 177.778vh) !important; max-width: none !important; height: auto !important; aspect-ratio: 16 / 9 !important;
  border-radius: 0 !important; box-shadow: none !important;
  opacity: 0; visibility: hidden; transition: opacity 0.2s, visibility 0.2s;
}
html.kg-deck .kg-slide.kg-on { opacity: 1; visibility: visible; }
html.kg-idle, html.kg-idle * { cursor: none !important; }
@media (prefers-reduced-motion: reduce) { html.kg-deck .kg-slide { transition: none; } }
`;

/** Runs inside the deck's page. `slideAction` is repeated here in short form: keep the two alike. */
const DECK_SCRIPT = `(() => {
  const KEYS = ${JSON.stringify(SLIDE_KEYS)};
  const root = document.documentElement;
  const post = m => parent.postMessage(Object.assign({ channel: '${CHANNEL}' }, m), '*');
  const slides = [...document.querySelectorAll('.slide')].filter(s => !s.parentElement.closest('.slide'));
  if (slides.length) root.classList.add('kg-deck');
  slides.forEach(s => s.classList.add('kg-slide'));
  const show = n => {
    slides.forEach((s, i) => s.classList.toggle('kg-on', i === n));
    if (!slides[n]) return;
    // The bars around a slide take its color, so none show in a recording.
    const color = getComputedStyle(slides[n]).backgroundColor;
    for (const el of [root, document.body]) el.style.setProperty('background', color, 'important');
  };
  addEventListener('message', e => {
    if (e.source !== parent || !e.data || e.data.channel !== '${CHANNEL}') return;
    if (e.data.ping) post({ type: 'pong', count: slides.length });
    if (typeof e.data.show === 'number') show(e.data.show);
    if (typeof e.data.idle === 'boolean') root.classList.toggle('kg-idle', e.data.idle);
  });
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.shiftKey || (e.ctrlKey && !e.altKey)) return;
    const at = e.target instanceof Element ? e.target : root;
    const action = e.altKey
      ? (e.key.toLowerCase() === 's' || e.code === 'KeyS' ? 'leave' : undefined)
      : KEYS[e.key];
    if (!action) return;
    if (e.key !== 'Escape') {
      if (at.closest('input, textarea, select, audio, video, [contenteditable]')) return;
    }
    if (action !== 'leave') {
      if (!slides.length) return; // a plain page: the keys scroll it
      if (e.key === ' ' && at.closest('button, a, summary')) return;
    }
    e.preventDefault();
    post({ type: 'action', action });
  });
  let x, y;
  addEventListener('mousemove', e => {
    // The first one only says where the pointer already was.
    if (x !== undefined && (x !== e.screenX || y !== e.screenY)) post({ type: 'pointer' });
    x = e.screenX; y = e.screenY;
  });
  // A finger does not move first: a tap asks for the control bar.
  addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') post({ type: 'pointer' });
  });
  show(0);
  post({ type: 'ready', count: slides.length });
})();`;

/** The deck's page with koolGee's part added at the end. */
export function deckPage(html: string): string {
  return `${html}\n<style>${DECK_STYLE}</style>\n<script>${DECK_SCRIPT}</script>\n`;
}
