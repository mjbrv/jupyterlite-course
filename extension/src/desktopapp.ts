/**
 * The koolGee desktop window (distribution/koolgee/desktop.py) has no menu bar
 * of its own: what it can do is offered from the page's menus instead. The
 * window adds its functions to the page as `window.pywebview.api` a moment
 * after the page loads, so look for them on each use. In a web browser there
 * are none, and the commands stay hidden.
 */
export type DesktopAction = 'choose_folder' | 'open_in_browser' | 'about' | 'close_window';

type DesktopApi = Partial<Record<DesktopAction, () => Promise<unknown>>>;

/** The desktop window's function of this name, if the page is in that window. */
export function desktopAction(
  name: DesktopAction,
  host: unknown = window
): (() => Promise<unknown>) | undefined {
  const api = (host as { pywebview?: { api?: DesktopApi } }).pywebview?.api;
  const action = api?.[name];
  return typeof action === 'function' ? () => action() : undefined;
}

/** What the About pop-up says, from the desktop window's `about` answer. */
export function aboutText(answer: unknown): string {
  const { version, folder } = (answer ?? {}) as { version?: string; folder?: string };
  return `Version ${version ?? 'unknown'}\nFolder: ${folder ?? 'unknown'}`;
}

/** The commands, in menu order. */
export const DESKTOP_COMMANDS: ReadonlyArray<{
  id: string;
  action: DesktopAction;
  label: string;
  caption: string;
}> = [
  {
    id: 'course-kit:desktop-open-folder',
    action: 'choose_folder',
    label: 'Open Folder…',
    caption: 'Open another folder in this window'
  },
  {
    id: 'course-kit:desktop-open-in-browser',
    action: 'open_in_browser',
    label: 'Open in Web Browser',
    caption: 'Open this folder in your web browser'
  },
  {
    id: 'course-kit:desktop-about',
    action: 'about',
    label: 'About koolGee',
    caption: 'The koolGee version and the open folder'
  }
];

export const CMD_OPEN_FOLDER = DESKTOP_COMMANDS[0].id;
