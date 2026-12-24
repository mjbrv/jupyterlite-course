/**
 * The command bar along the top: a ☰ menu, the course › lesson breadcrumb, a
 * search box (Ctrl K) and a spot for the learner's account. Plain DOM; index.ts
 * decides what goes in the menu, what the search finds and what each pick does.
 */
import { ICrumbs } from './mode';
import { ICON_GEE } from './geepanel';
import { GROUPS, ISearchHit, ISearchItem, MatchRanges, search } from './search';

const svg = (body: string, size = 16): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" ` +
  `stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON_MENU = svg('<path d="M4 6.5h16M4 12h16M4 17.5h16"/>');
export const ICON_SEARCH = svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>');
export const ICON_PERSON = svg('<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>');
const ICON_KIND: Record<ISearchItem['kind'], string> = {
  lesson: svg(
    '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>'
  ),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  command: svg('<path d="m6 9 4 3-4 3M12 16h6"/>')
};

/** "Ctrl K", or "⌘ K" on a Mac. */
export const SEARCH_KEYS = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';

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

export interface ICommandBarActions {
  /** Open the ☰ menu under `anchor`. */
  openMenu(anchor: HTMLElement): void;
  /** Open the course home. */
  home(): void;
  /** Open the search box. */
  search(): void;
  /** Open Ask Gee, the AI helper. */
  askGee(): void;
}

/** Fills `host` with the bar; returns a function that redraws the breadcrumb. */
export function buildCommandBar(
  host: HTMLElement,
  actions: ICommandBarActions
): (c: ICrumbs) => void {
  host.replaceChildren();

  const menu = el('button', 'kg-cb-menu');
  menu.type = 'button';
  menu.innerHTML = ICON_MENU;
  menu.title = 'Menu';
  menu.setAttribute('aria-label', 'Menu');
  menu.setAttribute('aria-haspopup', 'menu');
  menu.addEventListener('click', () => actions.openMenu(menu));

  const nav = el('nav', 'kg-cb-crumbs');
  nav.setAttribute('aria-label', 'You are here');

  const find = el('button', 'kg-cb-search');
  find.type = 'button';
  find.innerHTML = ICON_SEARCH;
  find.append(el('span', 'kg-cb-search-text', 'Search lessons, files, commands'));
  find.append(el('kbd', 'kg-cb-keys', SEARCH_KEYS));
  find.title = `Search (${SEARCH_KEYS})`;
  find.setAttribute('aria-label', 'Search lessons, files and commands');
  find.addEventListener('click', () => actions.search());

  // Shows only where Ask Gee is set up (style/gee.css, keyed to data-kg-gee on the body).
  const gee = el('button', 'kg-cb-gee');
  gee.type = 'button';
  gee.innerHTML = ICON_GEE;
  gee.append(el('span', 'kg-cb-gee-text', 'Ask Gee'));
  gee.title = 'Ask Gee, the AI helper';
  gee.addEventListener('click', () => actions.askGee());

  // The learner's account is their Ask Gee account.
  const account = el('button', 'kg-cb-account');
  account.type = 'button';
  account.innerHTML = ICON_PERSON;
  account.title = 'Your Ask Gee account';
  account.setAttribute('aria-label', 'Your Ask Gee account');
  account.addEventListener('click', () => actions.askGee());

  host.append(menu, nav, find, gee, account);

  return (c: ICrumbs) => {
    nav.replaceChildren();
    const course = el('button', 'kg-cb-course', c.course);
    course.type = 'button';
    course.title = 'Open the course home';
    course.addEventListener('click', () => actions.home());
    nav.append(course);
    if (c.page) {
      nav.append(el('span', 'kg-cb-sep', '›'));
      const page = el('span', 'kg-cb-page', c.page);
      page.setAttribute('aria-current', 'page');
      nav.append(page);
    }
    if (c.position) {
      nav.append(el('span', 'kg-cb-position', c.position));
    }
  };
}

const sameArgs = (a: ISearchItem['args'], b: ISearchItem['args']): boolean =>
  JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/** The label with the matched letters in <mark>. */
function highlighted(label: string, ranges: MatchRanges): HTMLElement {
  const span = el('span', 'kg-sr-label');
  let at = 0;
  for (const [from, to] of ranges) {
    if (from > at) {
      span.append(label.slice(at, from));
    }
    span.append(el('mark', '', label.slice(from, to)));
    at = to;
  }
  span.append(label.slice(at));
  return span;
}

/**
 * The search box: one field over a list of lessons, files and commands.
 * Arrows move, Enter opens, Escape or a click outside closes.
 */
export class SearchBox {
  constructor(
    private readonly items: () => ISearchItem[],
    private readonly pick: (hit: ISearchItem) => void
  ) {
    this.backdrop = el('div', 'kg-search-backdrop');
    this.box = el('div', 'kg-search');
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-label', 'Search');
    const field = el('div', 'kg-search-field');
    field.innerHTML = ICON_SEARCH;
    this.input = el('input', 'kg-search-input');
    this.input.type = 'search';
    this.input.placeholder = 'Search lessons, files and commands';
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-expanded', 'true');
    this.input.setAttribute('aria-controls', 'kg-search-results');
    this.input.setAttribute('aria-autocomplete', 'list');
    field.append(this.input, el('kbd', 'kg-cb-keys', 'Esc'));
    this.list = el('div', 'kg-search-results');
    this.list.id = 'kg-search-results';
    this.list.setAttribute('role', 'listbox');
    this.box.append(field, this.list);
    this.backdrop.append(this.box);

    this.input.addEventListener('input', () => {
      this.active = 0;
      this.render();
    });
    this.input.addEventListener('keydown', ev => this.onKey(ev));
    this.backdrop.addEventListener('mousedown', ev => {
      if (ev.target === this.backdrop) {
        this.close();
      }
    });
  }

  get isOpen(): boolean {
    return this.backdrop.isConnected;
  }

  open(): void {
    if (this.isOpen) {
      this.input.select();
      return;
    }
    this.restoreFocus = document.activeElement as HTMLElement | null;
    this.input.value = '';
    this.active = 0;
    document.body.append(this.backdrop);
    this.render();
    this.input.focus();
  }

  close(): void {
    if (!this.isOpen) {
      return;
    }
    this.backdrop.remove();
    this.restoreFocus?.focus?.();
    this.restoreFocus = null;
  }

  /**
   * Draw again, for when more items (the file list) have arrived. The
   * highlight stays on the same item, though new rows may come above it.
   */
  refresh(): void {
    if (this.isOpen) {
      this.render(this.hits[this.active]);
    }
  }

  private onKey(ev: KeyboardEvent): void {
    const n = this.hits.length;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (n) {
        this.active = (this.active + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n;
        this.markActive();
      }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      const hit = this.hits[this.active];
      if (hit) {
        this.choose(hit);
      }
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      this.close();
    }
  }

  private choose(hit: ISearchItem): void {
    this.restoreFocus = null;
    this.close();
    this.pick(hit);
  }

  private render(keep?: ISearchHit): void {
    const query = this.input.value;
    this.hits = search(query, this.items());
    if (keep) {
      const at = this.hits.findIndex(
        h => h.kind === keep.kind && h.id === keep.id && sameArgs(h.args, keep.args)
      );
      this.active = Math.max(0, at);
    }
    this.list.replaceChildren();
    if (!this.hits.length) {
      this.list.append(
        el('div', 'kg-search-empty', query.trim() ? `Nothing matches "${query.trim()}"` : 'Type to search')
      );
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    let index = 0;
    for (const group of GROUPS) {
      const hits = this.hits.filter(h => h.kind === group.kind);
      if (!hits.length) {
        continue;
      }
      this.list.append(el('div', 'kg-search-group', group.title));
      for (const hit of hits) {
        const i = index++;
        const row = el('div', 'kg-search-row');
        row.id = `kg-sr-${i}`;
        row.setAttribute('role', 'option');
        const icon = el('span', 'kg-sr-icon');
        icon.innerHTML = ICON_KIND[hit.kind];
        const text = el('span', 'kg-sr-text');
        text.append(highlighted(hit.label, hit.ranges));
        if (hit.detail) {
          text.append(el('span', 'kg-sr-detail', hit.detail));
        }
        row.append(icon, text);
        row.addEventListener('mousemove', () => {
          if (this.active !== i) {
            this.active = i;
            this.markActive();
          }
        });
        row.addEventListener('mousedown', ev => ev.preventDefault());
        row.addEventListener('click', () => this.choose(hit));
        this.list.append(row);
      }
    }
    this.active = Math.min(this.active, this.hits.length - 1);
    this.markActive();
  }

  private markActive(): void {
    this.list.querySelectorAll('.kg-search-row').forEach((row, i) => {
      const on = i === this.active;
      row.classList.toggle('kg-active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) {
        this.input.setAttribute('aria-activedescendant', row.id);
        (row as HTMLElement).scrollIntoView({ block: 'nearest' });
      }
    });
  }

  private readonly backdrop: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLDivElement;
  private hits: ISearchHit[] = [];
  private active = 0;
  private restoreFocus: HTMLElement | null = null;
}
