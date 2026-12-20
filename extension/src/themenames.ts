/**
 * The Course Kit themes. These names are what JupyterLab stores in its settings
 * (see overrides.json and distribution/config/settings/overrides.json); the menu
 * shows the brand name.
 */
export const LIGHT_THEME = 'Course Kit Light';
export const DARK_THEME = 'Course Kit Dark';

const STOCK_LIGHT_THEME = 'JupyterLab Light';
const STOCK_DARK_THEME = 'JupyterLab Dark';

/**
 * The theme the sun / moon button switches to. Someone who picked a stock
 * JupyterLab theme stays with the stock look; everyone else gets the Course Kit.
 */
export function oppositeTheme(current: string | null, isDark: boolean): string {
  if (current === STOCK_LIGHT_THEME) {
    return STOCK_DARK_THEME;
  }
  if (current === STOCK_DARK_THEME) {
    return STOCK_LIGHT_THEME;
  }
  return isDark ? LIGHT_THEME : DARK_THEME;
}
