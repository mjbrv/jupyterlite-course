/**
 * Helpers for "Show Markdown Preview", which the course kit offers on markdown
 * files in the file browser, on their tabs and in the editor, and opens as a
 * tab of its own instead of a split.
 */

/** File extensions JupyterLab treats as markdown. */
const MARKDOWN_EXTENSIONS = ['.md', '.markdown'];

/** Whether a file path names a markdown file. */
export function isMarkdownPath(path: string | null | undefined): boolean {
  if (!path) {
    return false;
  }
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) {
    return false;
  }
  return MARKDOWN_EXTENSIONS.includes(name.slice(dot).toLowerCase());
}
