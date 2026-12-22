/**
 * Simple and Full mode. Simple trims JupyterLab to what a learner needs: the
 * menu bar becomes one ☰ menu without Kernel and Tabs, and the cell-type
 * dropdown, the debugger and the property inspector are hidden (by CSS keyed
 * to `data-kg-mode` on the body; see style/commandbar.css). Full is stock
 * JupyterLab with the course pieces on top.
 */

export type UiMode = 'simple' | 'full';

/** Where the choice is kept; the same for every course in this browser. */
export const MODE_KEY = 'koolgee:mode';

/** The mode stored in `raw`, or `fallback` when nothing valid is stored. */
export function readMode(raw: string | null | undefined, fallback: UiMode = 'simple'): UiMode {
  return raw === 'simple' || raw === 'full' ? raw : fallback;
}

/** Side panels hidden in Simple mode, by widget id. */
export const SIMPLE_HIDDEN_PANELS: ReadonlyArray<string> = [
  'jp-property-inspector',
  'jp-debugger-sidebar'
];

/** Main menus left out of the ☰ menu in Simple mode, by menu id. */
const SIMPLE_HIDDEN_MENUS = new Set(['jp-mainmenu-kernel', 'jp-mainmenu-tabs']);

/** Whether a main menu belongs in the ☰ menu in this mode. */
export function showMenu(menuId: string, mode: UiMode): boolean {
  return mode === 'full' || !SIMPLE_HIDDEN_MENUS.has(menuId);
}

/** The words around a breadcrumb: course › lesson, and where it sits. */
export interface ICrumbs {
  course: string;
  /** The lesson or file open in front, if any. */
  page?: string;
  /** "Lesson 2 of 8" when the page is a lesson. */
  position?: string;
}

/**
 * The breadcrumb for what is in front. `lessonIndex` is the open lesson's
 * place in the course (-1 when it is not a lesson); `tabLabel` is the front
 * tab's label. The course home shows the course alone.
 */
export function crumbs(
  course: string,
  lessonTitle: string | undefined,
  lessonIndex: number,
  lessonCount: number,
  tabLabel: string | undefined,
  isHome: boolean
): ICrumbs {
  if (isHome) {
    return { course };
  }
  if (lessonTitle !== undefined && lessonIndex >= 0) {
    return { course, page: lessonTitle, position: `Lesson ${lessonIndex + 1} of ${lessonCount}` };
  }
  return tabLabel ? { course, page: tabLabel } : { course };
}
