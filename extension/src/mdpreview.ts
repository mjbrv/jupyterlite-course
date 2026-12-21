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

/**
 * Point an already registered command at a new `execute`, keeping its label,
 * icon and everything else. Lumino's CommandRegistry has no public way to do
 * this, so it reaches into the registry's private command table; if that table
 * is not there (a future Lumino), nothing changes and it returns false.
 */
export function redirectCommand(
  registry: unknown,
  id: string,
  execute: (args: Record<string, unknown>) => unknown
): boolean {
  const table = (registry as { _commands?: unknown } | null)?._commands;
  if (!(table instanceof Map)) {
    return false;
  }
  const command = table.get(id) as { execute?: unknown } | undefined;
  if (!command || typeof command.execute !== 'function') {
    return false;
  }
  command.execute = execute;
  return true;
}
