/**
 * The Course Kit themes. These names are what JupyterLab stores in its settings
 * (see overrides.json and distribution/config/settings/overrides.json); the menu
 * shows the brand name.
 */
export const LIGHT_THEME = 'Course Kit Light';
export const DARK_THEME = 'Course Kit Dark';
/** Reading variants of the light theme: warm paper and soft green. */
export const SEPIA_THEME = 'Course Kit Sepia';
export const SAGE_THEME = 'Course Kit Sage';

/** Which picture the theme button shows. */
export type ThemeIcon = 'sun' | 'moon' | 'book' | 'leaf';

export interface ICourseTheme {
  /** The name JupyterLab stores. */
  name: string;
  /** Shown after the brand name, and alone in the top-bar dropdown. */
  label: string;
  /** Which stock JupyterLab theme it builds on. */
  mode: 'light' | 'dark';
  /** data-ck-variant on <html>; null for plain Light and Dark. */
  variant: string | null;
  icon: ThemeIcon;
}

/**
 * Every Course Kit theme, in the order the top-bar dropdown lists them. Only
 * these appear there; the stock JupyterLab themes stay in Settings → Theme.
 */
export const COURSE_THEMES: ReadonlyArray<ICourseTheme> = [
  {
    name: LIGHT_THEME,
    label: 'Light',
    mode: 'light',
    variant: null,
    icon: 'sun'
  },
  {
    name: SEPIA_THEME,
    label: 'Sepia',
    mode: 'light',
    variant: 'sepia',
    icon: 'book'
  },
  {
    name: SAGE_THEME,
    label: 'Sage',
    mode: 'light',
    variant: 'sage',
    icon: 'leaf'
  },
  {
    name: DARK_THEME,
    label: 'Dark',
    mode: 'dark',
    variant: null,
    icon: 'moon'
  }
];

/** The Course Kit theme with this name, if it is one. */
export function findCourseTheme(
  name: string | null | undefined
): ICourseTheme | undefined {
  return COURSE_THEMES.find(t => t.name === name);
}

/**
 * The picture for the theme button: the current Course Kit theme's own icon, or
 * a sun or moon when a stock JupyterLab theme (or none yet) is active.
 */
export function themeButtonIcon(
  current: string | null | undefined,
  isLight: boolean
): ThemeIcon {
  return findCourseTheme(current)?.icon ?? (isLight ? 'sun' : 'moon');
}
