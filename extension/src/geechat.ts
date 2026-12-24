/**
 * Ask Gee's conversation: the messages koolGee and the Gee service exchange,
 * the notebook context added to each question, and the checks on what the
 * model asks the app to do. Pure logic, no DOM; gee.ts runs it.
 *
 * The message shapes match `service/koolgee_service/providers/__init__.py`.
 */

export interface ITextBlock {
  type: 'text';
  text: string;
}
export interface IToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}
export interface IToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}
export type Block = ITextBlock | IToolUseBlock | IToolResultBlock;

export interface IMessage {
  role: 'user' | 'assistant';
  content: Block[];
  /** The AI service's own copy of its turn; sent back untouched. */
  raw?: unknown;
}

export interface IWindow {
  used_usd: number;
  limit_usd: number;
  /** 0 to 1. */
  fraction: number;
  resets_at: string;
}
export interface IAllowance {
  week: IWindow;
  month: IWindow;
}

export interface IModel {
  key: string;
  label: string;
  provider: string;
}

/** What `GET koolgee/gee/status` answers. */
export interface IGeeStatus {
  configured: boolean;
  signedIn: boolean;
  offline?: boolean;
  blocked?: boolean;
  user?: { email: string; name: string; plan: string; plan_label: string };
  allowance?: IAllowance;
  models?: IModel[];
  default_model?: string;
  upgrade_url?: string;
}

/** One event of a streamed reply. */
export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; name: string }
  | {
      type: 'message';
      message: IMessage;
      stop: 'end' | 'tool_use' | 'max_tokens' | 'refusal';
      usage: { input_tokens: number; output_tokens: number; cost_usd: number };
      allowance: IAllowance;
    }
  | { type: 'error'; code: string; message: string };

/**
 * Take the complete events out of `buffer` (a `text/event-stream` body read so
 * far); `rest` is the unfinished tail to keep for the next chunk.
 */
export function parseEvents(buffer: string): { events: StreamEvent[]; rest: string } {
  const events: StreamEvent[] = [];
  const frames = buffer.split(/\r?\n\r?\n/);
  const rest = frames.pop() ?? '';
  for (const frame of frames) {
    const data = frame
      .split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart())
      .join('\n');
    if (!data) {
      continue;
    }
    try {
      const event = JSON.parse(data);
      if (event && typeof event.type === 'string') {
        events.push(event as StreamEvent);
      }
    } catch {
      // A frame that is not JSON carries nothing for us.
    }
  }
  return { events, rest };
}

// ---------------------------------------------------------------------------
// The notebook context

export interface ICellSnap {
  id: string;
  type: string;
  source: string;
  /** The cell's output as text ("" when there is none). */
  output?: string;
  /** The task, when the cell is an exercise. */
  exercise?: string;
}

export interface INotebookSnap {
  path: string;
  cells: ICellSnap[];
}

/** How much of each cell the overview shows, and of the whole notebook. */
export const OVERVIEW_CELL_CHARS = 400;
export const OVERVIEW_TOTAL_CHARS = 12_000;
export const FULL_CELL_CHARS = 20_000;
export const OUTPUT_CHARS = 4_000;

/** `text` cut to `max` characters, saying how much was left out. */
export function clip(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max)}\n… (${text.length - max} more characters)`;
}

/** The end of `text`, where an error message is. */
export function clipEnd(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  return `(${text.length - max} characters before this) …\n${text.slice(-max)}`;
}

const attr = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** One cell in full, for an attached cell or a `read_cells` answer. */
export function cellInFull(cell: ICellSnap, number: number, tag = 'cell'): string {
  const lines = [
    `<${tag} number="${number}" id="${attr(cell.id)}" type="${attr(cell.type)}"${
      cell.exercise ? ' exercise="true"' : ''
    }>`,
    '<source>',
    clip(cell.source, FULL_CELL_CHARS),
    '</source>'
  ];
  if (cell.exercise) {
    lines.push('<exercise_task>', clip(cell.exercise, 2000), '</exercise_task>');
  }
  if (cell.output) {
    lines.push('<output>', clipEnd(cell.output, OUTPUT_CHARS), '</output>');
  }
  lines.push(`</${tag}>`);
  return lines.join('\n');
}

/** The list of cells, each cut short, within a budget for the whole list. */
export function notebookOverview(nb: INotebookSnap): string {
  const lines = [`<notebook path="${attr(nb.path)}" cells="${nb.cells.length}">`];
  let left = OVERVIEW_TOTAL_CHARS;
  nb.cells.forEach((cell, at) => {
    const room = Math.max(0, Math.min(OVERVIEW_CELL_CHARS, left));
    const shown = room > 0 ? clip(cell.source, room) : '… (left out; use read_cells)';
    left -= Math.min(cell.source.length, room);
    lines.push(
      `<cell number="${at + 1}" id="${attr(cell.id)}" type="${attr(cell.type)}"${
        cell.exercise ? ' exercise="true"' : ''
      }${cell.output ? ' has_output="true"' : ''}>${shown}</cell>`
    );
  });
  lines.push('</notebook>');
  return lines.join('\n');
}

/**
 * The block put in front of a question: the open notebook, and the cell the
 * question is about when there is one. Empty when no notebook is open.
 */
export function buildContext(nb: INotebookSnap | null, attachedId?: string | null): string {
  if (!nb) {
    return '<notebook_context>\nNo notebook is open.\n</notebook_context>';
  }
  const parts = ['<notebook_context>', notebookOverview(nb)];
  const at = attachedId ? nb.cells.findIndex(c => c.id === attachedId) : -1;
  if (at >= 0) {
    parts.push(cellInFull(nb.cells[at], at + 1, 'attached_cell'));
  }
  parts.push('</notebook_context>');
  return parts.join('\n');
}

/** A learner's message as it is sent: the context, then their words. */
export function userMessage(text: string, context: string): IMessage {
  return { role: 'user', content: [{ type: 'text', text: `${context}\n\n${text}` }] };
}

/** The learner's own words from a message `userMessage` built. */
export function userWords(message: IMessage): string {
  const text = message.content
    .filter((b): b is ITextBlock => b.type === 'text')
    .map(b => b.text)
    .join('\n');
  return text.replace(/^<notebook_context>[\s\S]*?<\/notebook_context>\n*/, '');
}

// ---------------------------------------------------------------------------
// Tool calls

export const toolUses = (message: IMessage): IToolUseBlock[] =>
  message.content.filter((b): b is IToolUseBlock => b.type === 'tool_use');

/**
 * Answers for tool calls that were never answered (the learner stopped the
 * reply, or it was cut off). The next message must start with these, or the
 * AI service rejects the conversation.
 */
export function unanswered(messages: ReadonlyArray<IMessage>, why: string): IToolResultBlock[] {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant') {
    return [];
  }
  return toolUses(last).map(call => ({
    type: 'tool_result',
    tool_use_id: call.id,
    content: why,
    is_error: true
  }));
}

/** Tools that change something, so the learner is asked first. */
export const ASKS_FIRST: ReadonlySet<string> = new Set([
  'edit_cell',
  'add_cell',
  'delete_cell',
  'run_cell',
  'create_notebook'
]);

const isString = (v: unknown): v is string => typeof v === 'string';

/**
 * Why a tool call cannot be run as given, or null when it is fine. The AI
 * service does not check tool inputs on our behalf, so every field used is
 * checked here.
 */
export function inputProblem(name: string, input: Record<string, unknown>): string | null {
  const need = (...fields: string[]): string | null => {
    for (const field of fields) {
      if (!isString(input[field])) {
        return `"${field}" must be a string`;
      }
    }
    return null;
  };
  switch (name) {
    case 'get_notebook':
    case 'list_variables':
      return null;
    case 'read_cells':
      return Array.isArray(input.cell_ids) && input.cell_ids.every(isString)
        ? null
        : '"cell_ids" must be a list of cell ids';
    case 'list_files':
    case 'read_file':
      return need('path');
    case 'search_files':
      return need('query') ?? ((input.query as string).trim() ? null : '"query" is empty');
    case 'edit_cell':
      return need('cell_id', 'new_source');
    case 'add_cell':
      return (
        need('after_cell_id', 'source') ??
        (input.cell_type === 'code' || input.cell_type === 'markdown'
          ? null
          : '"cell_type" must be "code" or "markdown"')
      );
    case 'delete_cell':
    case 'run_cell':
      return need('cell_id');
    case 'create_notebook': {
      const problem = need('path');
      if (problem) {
        return problem;
      }
      const cells = input.cells;
      if (
        !Array.isArray(cells) ||
        !cells.length ||
        !cells.every(
          c =>
            c &&
            typeof c === 'object' &&
            isString((c as ICellSnap).source) &&
            ((c as { cell_type?: unknown }).cell_type === 'code' ||
              (c as { cell_type?: unknown }).cell_type === 'markdown')
        )
      ) {
        return '"cells" must be a list of {cell_type, source}';
      }
      return null;
    }
    default:
      return `there is no tool named "${name}"`;
  }
}

/**
 * A path inside the course folder, tidied; null when it tries to leave it.
 * (The server refuses those too; this gives the model a clearer answer.)
 */
export function safePath(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') {
      continue;
    }
    if (part === '..') {
      return null;
    }
    parts.push(part);
  }
  if (/^[a-zA-Z]:$/.test(parts[0] ?? '')) {
    return null;
  }
  return parts.join('/');
}

/** A short line for the chat while a tool runs: "Reading cell 3…". */
export function toolLabel(name: string, input: Record<string, unknown>, cellNumber?: number): string {
  const cell = cellNumber ? `cell ${cellNumber}` : 'a cell';
  switch (name) {
    case 'get_notebook':
      return 'Looked at the notebook';
    case 'read_cells': {
      const n = Array.isArray(input.cell_ids) ? input.cell_ids.length : 0;
      return n === 1 ? 'Read 1 cell' : `Read ${n} cells`;
    }
    case 'list_files':
      return `Listed the files in ${input.path ? String(input.path) : 'the course folder'}`;
    case 'read_file':
      return `Read ${String(input.path ?? 'a file')}`;
    case 'search_files':
      return `Searched for "${String(input.query ?? '')}"`;
    case 'list_variables':
      return 'Looked at the variables';
    case 'edit_cell':
      return `Change to ${cell}`;
    case 'add_cell':
      return 'New cell';
    case 'delete_cell':
      return `Delete ${cell}`;
    case 'run_cell':
      return `Run ${cell}`;
    case 'create_notebook':
      return `New notebook ${String(input.path ?? '')}`.trim();
    default:
      return name;
  }
}

// ---------------------------------------------------------------------------
// The allowance meter

/** "resets Monday" / "resets 1 Jan", in the reader's own time zone. */
export function resetLabel(resetsAt: string, now = new Date()): string {
  const at = new Date(resetsAt);
  if (isNaN(at.getTime())) {
    return '';
  }
  const days = (at.getTime() - now.getTime()) / 86_400_000;
  if (days < 1) {
    return 'resets in less than a day';
  }
  if (days < 7) {
    return `resets ${at.toLocaleDateString(undefined, { weekday: 'long' })}`;
  }
  return `resets ${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

export interface IMeter {
  /** The fuller of the two windows, 0 to 100. */
  percent: number;
  label: string;
  /** Nearly used up (90% or more). */
  low: boolean;
  /** Nothing left. */
  out: boolean;
}

/** The meter under the chat: whichever of week and month is closer to its limit. */
export function meter(allowance: IAllowance, now = new Date()): IMeter {
  const week = allowance.week.fraction >= allowance.month.fraction;
  const w = week ? allowance.week : allowance.month;
  const percent = Math.min(100, Math.round(w.fraction * 100));
  const out = w.fraction >= 1;
  const name = week ? "this week's" : "this month's";
  const reset = resetLabel(w.resets_at, now);
  return {
    percent,
    label: out
      ? `You have used ${name} allowance${reset ? ` · ${reset}` : ''}`
      : `${percent}% of ${name} allowance used${reset ? ` · ${reset}` : ''}`,
    low: w.fraction >= 0.9,
    out
  };
}
