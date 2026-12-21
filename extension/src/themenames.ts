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

/** The light-family Course Kit themes, in menu order, with their variant key. */
export const LIGHT_VARIANTS: ReadonlyArray<{
  name: string;
  label: string;
  variant: string | null;
}> = [
  { name: LIGHT_THEME, label: 'Light', variant: null },
  { name: SEPIA_THEME, label: 'Sepia', variant: 'sepia' },
  { name: SAGE_THEME, label: 'Sage', variant: 'sage' }
];

const STOCK_LIGHT_THEME = 'JupyterLab Light';
const STOCK_DARK_THEME = 'JupyterLab Dark';

/** True for a Course Kit theme that is light, Sepia and Sage included. */
export function isCourseKitLight(name: string | null): boolean {
  return LIGHT_VARIANTS.some(v => v.name === name);
}

/**
 * The theme the sun / moon button switches to. Someone who picked a stock
 * JupyterLab theme stays with the stock look; everyone else gets the Course Kit.
 * Going back from dark returns to `lastLight`, the light-family Course Kit theme
 * used last (Light, Sepia or Sage).
 */
export function oppositeTheme(
  current: string | null,
  isDark: boolean,
  lastLight: string = LIGHT_THEME
): string {
  if (current === STOCK_LIGHT_THEME) {
    return STOCK_DARK_THEME;
  }
  if (current === STOCK_DARK_THEME) {
    return STOCK_LIGHT_THEME;
  }
  if (!isDark) {
    return DARK_THEME;
  }
  return isCourseKitLight(lastLight) ? lastLight : LIGHT_THEME;
}
