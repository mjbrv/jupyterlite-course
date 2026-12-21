/**
 * The column of buttons beside each cell, in the space left of the editor:
 * the Run (or Render) button with its status, then the narration button.
 * This file only decides what the column holds and how tall it is; index.ts
 * draws it.
 */

/** Which button heads the column: Run for code, Render for markdown being edited. */
export type SideAction = 'run' | 'render' | null;

export function sideAction(
  cellType: string,
  rendered: boolean,
  showRunButton: boolean
): SideAction {
  if (!showRunButton) {
    return null;
  }
  if (cellType === 'code') {
    return 'run';
  }
  // A rendered markdown cell has nothing to render; the button would only clutter it.
  if (cellType === 'markdown' && !rendered) {
    return 'render';
  }
  return null;
}

/** Sizes in pixels; they must match the column's styles in index.css. */
export const SIDE_SIZES = {
  action: 24,
  status: 16,
  play: 26,
  gap: 4
} as const;

/** What the column shows at one moment. */
export interface ISideContent {
  action: boolean;
  status: boolean;
  play: boolean;
}

/**
 * The column's height, so the cell can keep its prompt ("[1]:") clear of it.
 * Zero when the column is empty. The status line only shows under an action.
 */
export function sideHeight(content: ISideContent): number {
  const rows: number[] = [];
  if (content.action) {
    rows.push(SIDE_SIZES.action);
    if (content.status) {
      rows.push(SIDE_SIZES.status);
    }
  }
  if (content.play) {
    rows.push(SIDE_SIZES.play);
  }
  if (rows.length === 0) {
    return 0;
  }
  return rows.reduce((a, b) => a + b, 0) + SIDE_SIZES.gap * rows.length;
}
