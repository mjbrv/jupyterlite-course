/**
 * What Gee can do in the app: look at the open notebook, files and variables,
 * and (once the learner agrees) change cells, run one or make a notebook.
 * gee.ts decides when; this file does the work against JupyterLab.
 *
 * The tool names and inputs match `service/koolgee_service/prompt.py`.
 */
import { JupyterFrontEnd } from '@jupyterlab/application';
import { Cell, ICodeCellModel } from '@jupyterlab/cells';
import { NotebookActions, NotebookPanel } from '@jupyterlab/notebook';

import { IOutputLike, outputsText } from './errorhelp';
import { readExercise } from './exercise';
import {
  cellInFull,
  clip,
  ICellSnap,
  INotebookSnap,
  notebookOverview,
  OUTPUT_CHARS,
  clipEnd,
  safePath
} from './geechat';

export interface IToolAnswer {
  content: string;
  isError?: boolean;
}

const fail = (content: string): IToolAnswer => ({ content, isError: true });

const NO_NOTEBOOK = 'No notebook is open. Ask the learner to open one, or use create_notebook.';

/** The cell's output as text, errors included. */
export function outputOf(cell: Cell): string {
  if (cell.model.type !== 'code') {
    return '';
  }
  const outputs = (cell.model as ICodeCellModel).outputs.toJSON() as unknown as IOutputLike[];
  return outputsText(outputs);
}

function snapCell(cell: Cell): ICellSnap {
  const exercise = readExercise(cell.model.getMetadata('course'));
  return {
    id: cell.model.id,
    type: cell.model.type,
    source: cell.model.sharedModel.getSource(),
    output: outputOf(cell),
    exercise: exercise?.task || undefined
  };
}

/** The notebook as plain data, for the context and the read tools. */
export function snapshot(panel: NotebookPanel): INotebookSnap {
  return { path: panel.context.path, cells: panel.content.widgets.map(snapCell) };
}

/** The cell's index in the notebook, or -1. */
export function cellIndex(panel: NotebookPanel, id: string): number {
  return panel.content.widgets.findIndex(c => c.model.id === id);
}

const noCell = (id: string): IToolAnswer =>
  fail(`There is no cell with the id "${id}". Call get_notebook to see the current cells.`);

// ---------------------------------------------------------------------------
// Looking

const TEXT_FILE = /\.(py|md|txt|csv|tsv|json|toml|ya?ml|html?|css|js|ts|ini|cfg|sql|r|sh|env)$/i;
const SKIP_FOLDER = /^(\.|node_modules$|__pycache__$)/;
const MAX_FILE_CHARS = 30_000;
const MAX_SEARCH_FILES = 150;
const MAX_SEARCH_DEPTH = 3;
const MAX_SEARCH_BYTES = 400_000;
const MAX_HITS = 40;
/** How long list_variables waits for the kernel before saying it is busy. */
const VARIABLES_WAIT_MS = 8000;

interface INotebookFile {
  cells?: Array<{ cell_type?: string; source?: string | string[]; id?: string }>;
}

const joined = (source: string | string[] | undefined): string =>
  Array.isArray(source) ? source.join('') : source ?? '';

function notebookFileText(content: INotebookFile): string {
  const cells = content.cells ?? [];
  return cells
    .map(
      (cell, at) =>
        `<cell number="${at + 1}" type="${cell.cell_type ?? 'code'}">\n${joined(cell.source)}\n</cell>`
    )
    .join('\n');
}

async function listFiles(app: JupyterFrontEnd, path: string): Promise<IToolAnswer> {
  const model = await app.serviceManager.contents.get(path, { content: true });
  if (model.type !== 'directory') {
    return fail(`"${path}" is a file, not a folder. Use read_file.`);
  }
  const items = (model.content as Array<{ name: string; type: string; size?: number }>)
    .slice()
    .sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.name.localeCompare(b.name))
    .map(item =>
      item.type === 'directory' ? `${item.name}/` : `${item.name}${item.size ? `  (${item.size} bytes)` : ''}`
    );
  return { content: items.length ? items.join('\n') : '(empty folder)' };
}

async function readFile(app: JupyterFrontEnd, path: string): Promise<IToolAnswer> {
  const model = await app.serviceManager.contents.get(path, { content: true });
  if (model.type === 'directory') {
    return fail(`"${path}" is a folder. Use list_files.`);
  }
  if (model.type === 'notebook') {
    return { content: clip(notebookFileText(model.content as INotebookFile), MAX_FILE_CHARS) };
  }
  if (model.format !== 'text' || typeof model.content !== 'string') {
    return fail(`"${path}" is not a text file.`);
  }
  return { content: clip(model.content, MAX_FILE_CHARS) };
}

async function searchFiles(app: JupyterFrontEnd, query: string): Promise<IToolAnswer> {
  const contents = app.serviceManager.contents;
  const needle = query.toLowerCase();
  const hits: string[] = [];
  let seen = 0;

  const scan = (where: string, text: string) => {
    text.split('\n').forEach((line, at) => {
      if (hits.length < MAX_HITS && line.toLowerCase().includes(needle)) {
        hits.push(`${where}:${at + 1}: ${line.trim().slice(0, 200)}`);
      }
    });
  };

  const walk = async (folder: string, depth: number): Promise<void> => {
    const model = await contents.get(folder, { content: true });
    const items = model.content as Array<{ name: string; path: string; type: string; size?: number }>;
    for (const item of items) {
      if (hits.length >= MAX_HITS || seen >= MAX_SEARCH_FILES) {
        return;
      }
      if (item.type === 'directory') {
        if (depth < MAX_SEARCH_DEPTH && !SKIP_FOLDER.test(item.name)) {
          await walk(item.path, depth + 1);
        }
        continue;
      }
      const isNotebook = item.type === 'notebook';
      if ((!isNotebook && !TEXT_FILE.test(item.name)) || (item.size ?? 0) > MAX_SEARCH_BYTES) {
        continue;
      }
      seen++;
      try {
        const file = await contents.get(item.path, { content: true });
        if (isNotebook) {
          ((file.content as INotebookFile).cells ?? []).forEach((cell, at) =>
            scan(`${item.path} [cell ${at + 1}]`, joined(cell.source))
          );
        } else if (typeof file.content === 'string') {
          scan(item.path, file.content);
        }
      } catch {
        // A file that cannot be read is skipped.
      }
    }
  };

  await walk('', 0);
  if (!hits.length) {
    return { content: `Nothing matches "${query}" in ${seen} file(s).` };
  }
  return { content: hits.join('\n') + (hits.length >= MAX_HITS ? '\n… (more matches left out)' : '') };
}

/** One Python expression: (name, type, short value) for the learner's own variables. */
const VARIABLES_EXPRESSION =
  "[(k, type(v).__name__, __import__('reprlib').repr(v)) for k, v in list(globals().items()) " +
  "if not k.startswith('_') and k not in ('In', 'Out', 'get_ipython', 'exit', 'quit', 'open') " +
  "and type(v).__name__ not in ('module', 'function', 'type', 'builtin_function_or_method', 'ABCMeta')][:80]";

async function listVariables(panel: NotebookPanel): Promise<IToolAnswer> {
  const kernel = panel.sessionContext.session?.kernel;
  if (!kernel) {
    return { content: 'No kernel is running, so there are no variables yet.' };
  }
  // A kernel in the middle of a long cell answers only when that cell is done.
  const BUSY = 'The kernel is busy running a cell, so the variables cannot be read yet. Try again when it has finished.';
  if (kernel.status === 'busy') {
    return fail(BUSY);
  }
  const future = kernel.requestExecute(
    { code: '', silent: true, store_history: false, user_expressions: { v: VARIABLES_EXPRESSION } },
    false
  );
  let timer = 0;
  const reply = await Promise.race([
    future.done,
    new Promise<null>(resolve => (timer = window.setTimeout(() => resolve(null), VARIABLES_WAIT_MS)))
  ]);
  window.clearTimeout(timer);
  if (!reply) {
    future.dispose();
    return fail(BUSY);
  }
  const content = reply.content as { user_expressions?: Record<string, any> };
  const value = content.user_expressions?.v;
  if (value?.status !== 'ok') {
    return fail('The variables could not be listed (this needs a Python kernel).');
  }
  const text = String(value.data?.['text/plain'] ?? '[]');
  return { content: text === '[]' ? 'No variables are defined yet.' : clip(text, 8000) };
}

/** Run a tool that only looks. Tools that change something go through the functions below. */
export async function look(
  app: JupyterFrontEnd,
  panel: NotebookPanel | null,
  name: string,
  input: Record<string, unknown>
): Promise<IToolAnswer> {
  try {
    switch (name) {
      case 'get_notebook':
        return panel ? { content: notebookOverview(snapshot(panel)) } : fail(NO_NOTEBOOK);
      case 'read_cells': {
        if (!panel) {
          return fail(NO_NOTEBOOK);
        }
        const snap = snapshot(panel);
        const parts = (input.cell_ids as string[]).map(id => {
          const at = snap.cells.findIndex(c => c.id === id);
          return at < 0 ? `(no cell with the id "${id}")` : cellInFull(snap.cells[at], at + 1);
        });
        return { content: parts.join('\n') || '(no cells asked for)' };
      }
      case 'list_files':
      case 'read_file': {
        const path = safePath(input.path as string);
        if (path === null) {
          return fail('That path leaves the course folder.');
        }
        return name === 'list_files' ? await listFiles(app, path) : await readFile(app, path);
      }
      case 'search_files':
        return await searchFiles(app, (input.query as string).trim());
      case 'list_variables':
        return panel ? await listVariables(panel) : fail(NO_NOTEBOOK);
      default:
        return fail(`There is no tool named "${name}".`);
    }
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status === 404) {
      return fail('There is no such file or folder.');
    }
    return fail(`That did not work: ${(error as Error)?.message ?? 'unknown error'}`);
  }
}

// ---------------------------------------------------------------------------
// Changing (each is called only after the learner agreed)

export function editCell(panel: NotebookPanel, cellId: string, newSource: string): IToolAnswer {
  const at = cellIndex(panel, cellId);
  if (at < 0) {
    return noCell(cellId);
  }
  panel.content.widgets[at].model.sharedModel.setSource(newSource);
  return { content: `Applied: cell ${at + 1} now has the new source.` };
}

export function addCell(
  panel: NotebookPanel,
  afterCellId: string,
  cellType: 'code' | 'markdown',
  source: string
): IToolAnswer {
  const model = panel.content.model;
  if (!model) {
    return fail(NO_NOTEBOOK);
  }
  let index = 0;
  if (afterCellId) {
    const at = cellIndex(panel, afterCellId);
    if (at < 0) {
      return noCell(afterCellId);
    }
    index = at + 1;
  }
  const cell = model.sharedModel.insertCell(index, { cell_type: cellType, source });
  panel.content.activeCellIndex = index;
  // A new markdown cell shows as written text, not as its source.
  const widget = panel.content.widgets[index];
  if (cellType === 'markdown' && widget && 'rendered' in widget) {
    (widget as unknown as { rendered: boolean }).rendered = true;
  }
  return { content: `Added: the new cell is cell ${index + 1}, id "${cell.getId()}".` };
}

export function deleteCell(panel: NotebookPanel, cellId: string): IToolAnswer {
  const at = cellIndex(panel, cellId);
  if (at < 0) {
    return noCell(cellId);
  }
  panel.content.model?.sharedModel.deleteCell(at);
  return { content: `Deleted what was cell ${at + 1}.` };
}

export async function runCell(panel: NotebookPanel, cellId: string): Promise<IToolAnswer> {
  const at = cellIndex(panel, cellId);
  if (at < 0) {
    return noCell(cellId);
  }
  const cell = panel.content.widgets[at];
  if (cell.model.type !== 'code') {
    return fail(`Cell ${at + 1} is a ${cell.model.type} cell; only code cells run.`);
  }
  panel.content.activeCellIndex = at;
  panel.content.deselectAll();
  const ok = await NotebookActions.run(panel.content, panel.sessionContext);
  const output = outputOf(cell);
  return {
    content:
      `Cell ${at + 1} ${ok ? 'ran' : 'ran and raised an error'}.\n` +
      (output ? `<output>\n${clipEnd(output, OUTPUT_CHARS)}\n</output>` : '(no output)'),
    isError: !ok
  };
}

const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');

export async function createNotebook(
  app: JupyterFrontEnd,
  rawPath: string,
  cells: Array<{ cell_type: 'code' | 'markdown'; source: string }>,
  kernelspec?: unknown
): Promise<IToolAnswer> {
  let path = safePath(rawPath);
  if (!path) {
    return fail('That path leaves the course folder.');
  }
  if (!/\.ipynb$/i.test(path)) {
    path += '.ipynb';
  }
  const contents = app.serviceManager.contents;
  try {
    await contents.get(path, { content: false });
    return fail(`"${path}" already exists. Choose another name.`);
  } catch (error) {
    if ((error as { response?: { status?: number } })?.response?.status !== 404) {
      return fail(`Could not check "${path}": ${(error as Error)?.message ?? 'unknown error'}`);
    }
  }
  try {
    await contents.save(path, {
      type: 'notebook',
      format: 'json',
      content: {
        cells: cells.map(cell =>
          cell.cell_type === 'code'
            ? { cell_type: 'code', id: newId(), metadata: {}, source: cell.source, outputs: [], execution_count: null }
            : { cell_type: 'markdown', id: newId(), metadata: {}, source: cell.source }
        ),
        // Without a kernel named here, opening the notebook stops to ask for one.
        metadata: {
          kernelspec:
            kernelspec && typeof kernelspec === 'object'
              ? kernelspec
              : { name: 'python3', display_name: 'Python 3 (ipykernel)', language: 'python' }
        },
        nbformat: 4,
        nbformat_minor: 5
      }
    });
  } catch (error) {
    return fail(`Could not save "${path}": ${(error as Error)?.message ?? 'unknown error'}`);
  }
  void app.commands.execute('docmanager:open', { path });
  return { content: `Created and opened "${path}" with ${cells.length} cell(s).` };
}
