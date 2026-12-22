/**
 * Text labels beside the left sidebar's icons in Simple mode ("Lessons",
 * "Files", …), with a button that folds the bar back to icons only. Pure
 * logic; the plugin is in sidebar.ts.
 */

/** Where the folded / unfolded choice is kept; the same for every course. */
export const LABELS_KEY = 'koolgee:sidebar-labels';

/** Short names for the panels a learner sees, by widget id. */
const LABELS: { [id: string]: string } = {
  'kg-lessons': 'Lessons',
  filebrowser: 'Files',
  'jp-running-sessions': 'Running',
  'table-of-contents': 'Contents',
  'extensionmanager.main-view': 'Extensions',
  'jp-property-inspector': 'Properties',
  'jp-debugger-sidebar': 'Debugger'
};

/** Labels longer than this are cut, so the bar keeps its width. */
const MAX_LENGTH = 12;

/**
 * The label for a sidebar tab: a short name for a known panel, else the
 * panel's own title or tooltip without its shortcut ("Git (Ctrl+G)" → "Git").
 */
export function sidebarLabel(
  id: string,
  label: string,
  caption: string,
  max: number = MAX_LENGTH
): string {
  const known = LABELS[id];
  if (known) {
    return known;
  }
  const text = (label.trim() || caption.replace(/\s*\(.*\)\s*$/, '').trim()).replace(/\s+/g, ' ');
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
}

/** Whether labels show: on unless the learner folded them. */
export function readLabels(raw: string | null | undefined): boolean {
  return raw !== 'off';
}
