/**
 * Ask Gee: the AI helper in the right sidebar.
 *
 * - A chat about the notebook in front. Each question carries a short view of
 *   the notebook; asking from a cell (its toolbar button or right-click)
 *   attaches that cell in full, with its output.
 * - Gee can look around (cells, files, variables) on its own. Anything that
 *   changes the notebook is proposed first: the change shows in the chat and
 *   on the cell with added lines green and removed lines red, and nothing
 *   happens until the learner presses Accept.
 * - Learners sign in to an account on the Gee service, which holds the AI
 *   keys and each account's weekly and monthly allowance. The page talks only
 *   to koolGee's own server (`koolgee/gee/…`, see distribution/koolgee/gee.py).
 *
 * Without that server (JupyterLite, plain JupyterLab) there is no Ask Gee.
 */
import { ILayoutRestorer, JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { Cell } from '@jupyterlab/cells';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { IRenderMimeRegistry } from '@jupyterlab/rendermime';
import { LabIcon } from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

import {
  ASKS_FIRST,
  buildContext,
  IGeeStatus,
  IMessage,
  inputProblem,
  IToolResultBlock,
  IToolUseBlock,
  parseEvents,
  StreamEvent,
  toolLabel,
  toolUses,
  unanswered,
  userMessage
} from './geechat';
import { diffLines, IDiffLine } from './geediff';
import { GEE_ICON_BODY, GeeView, IReplyView, ISignInFields, Proposal } from './geepanel';
import {
  addCell,
  cellIndex,
  createNotebook,
  deleteCell,
  editCell,
  IToolAnswer,
  look,
  runCell,
  snapshot
} from './geetools';
import { frontWidget } from './notebookchrome';

export const CMD_ASK_GEE = 'course-kit:ask-gee';
export const CMD_GEE_CELL = 'course-kit:gee-ask-cell';
export const CMD_GEE_EXPLAIN = 'course-kit:gee-explain-cell';
export const CMD_GEE_FIX = 'course-kit:gee-fix-error';

const PANEL_ID = 'kg-gee';
const MODEL_KEY = 'koolgee:gee-model';
/** Steps Gee may take for one question before it must stop and say where it is. */
const MAX_STEPS = 16;

export const geeIcon = new LabIcon({
  name: 'course-kit:gee',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    `${GEE_ICON_BODY}</svg>`
});

interface IGeeError {
  code: string;
  message: string;
  upgrade_url?: string;
}

class GeeFailure extends Error {
  constructor(readonly error: IGeeError, readonly status: number) {
    super(error.message);
  }
}

const STOPPED = 'The learner stopped Gee before this was done.';

export const askGee: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:ask-gee',
  description: 'Ask Gee: an AI helper that can explain, add and change notebook cells.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [IRenderMimeRegistry, ILayoutRestorer],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    rendermime: IRenderMimeRegistry | null,
    restorer: ILayoutRestorer | null
  ) => {
    const server = app.serviceManager.serverSettings;

    // ---- talking to koolGee's server ------------------------------------

    function request(path: string, init: RequestInit = {}): Promise<Response> {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (server.token) {
        headers['Authorization'] = `token ${server.token}`;
      }
      const xsrf = document.cookie.match(/(?:^|;\s*)_xsrf=([^;]+)/);
      if (xsrf) {
        headers['X-XSRFToken'] = decodeURIComponent(xsrf[1]);
      }
      const url = server.baseUrl.replace(/\/?$/, '/') + 'koolgee/gee/' + path;
      // fetch must not be called as a method of the settings object (see updates.ts).
      return server.fetch.call(null, url, { ...server.init, ...init, headers });
    }

    async function failure(response: Response): Promise<GeeFailure> {
      let error: IGeeError | undefined;
      try {
        error = (await response.json())?.error;
      } catch {
        // Not JSON: the words below will do.
      }
      return new GeeFailure(
        error?.message ? error : { code: 'error', message: 'Ask Gee had a problem. Try again in a moment.' },
        response.status
      );
    }

    /** The account state; null when this server has no Ask Gee at all. */
    async function fetchStatus(): Promise<IGeeStatus | null> {
      try {
        const response = await request('status');
        if (!response.ok) {
          return null;
        }
        const status = (await response.json()) as IGeeStatus;
        return typeof status?.configured === 'boolean' ? status : null;
      } catch {
        return null;
      }
    }

    // ---- state ----------------------------------------------------------

    let status: IGeeStatus | null = null;
    let available = false;
    let model = '';
    let messages: IMessage[] = [];
    let busy = false;
    let abort: AbortController | null = null;
    let attached: { panel: NotebookPanel; cellId: string } | null = null;
    const pending = new Set<Proposal>();

    const currentPanel = (): NotebookPanel | null => {
      const front = frontWidget(app);
      if (front instanceof NotebookPanel) {
        return front;
      }
      // The chat itself may have focus: the notebook last worked in stands in, while it shows.
      const last = tracker.currentWidget;
      return last && last.isVisible ? last : null;
    };

    // ---- the panel ------------------------------------------------------

    const renderers = new WeakMap<HTMLElement, ReturnType<IRenderMimeRegistry['createRenderer']>>();

    const view = new GeeView({
      send: text => void ask(text),
      stop: () => stop(),
      newChat: () => {
        stop();
        messages = [];
        view.clear();
      },
      signIn: async (mode, fields: ISignInFields) => {
        try {
          const response = await request(mode, { method: 'POST', body: JSON.stringify(fields) });
          if (!response.ok) {
            return (await failure(response)).message;
          }
          applyStatus((await response.json()) as IGeeStatus);
          view.focusInput();
          return null;
        } catch {
          return 'Could not reach Ask Gee. Check your internet connection.';
        }
      },
      signOut: () => {
        stop();
        messages = [];
        view.clear();
        void request('logout', { method: 'POST', body: '{}' })
          .then(r => r.json())
          .then(applyStatus)
          .catch(() => applyStatus({ configured: true, signedIn: false }));
      },
      pickModel: key => {
        model = key;
        try {
          window.localStorage.setItem(MODEL_KEY, key);
        } catch {
          // Blocked storage: the choice lasts for this visit.
        }
      },
      detachCell: () => {
        attached = null;
        showAbout();
      },
      refresh: () => void refresh(),
      renderMarkdown: (host, text) => {
        if (!rendermime) {
          host.textContent = text;
          return;
        }
        let renderer = renderers.get(host);
        if (!renderer) {
          renderer = rendermime.createRenderer('text/markdown');
          renderers.set(host, renderer);
          host.replaceChildren(renderer.node);
        }
        void renderer.renderModel(
          rendermime.createModel({ data: { 'text/markdown': text }, trusted: false })
        );
      }
    });

    const panel = new Widget();
    panel.id = PANEL_ID;
    panel.addClass('kg-gee-panel');
    panel.title.icon = geeIcon;
    panel.title.caption = 'Ask Gee';
    panel.node.append(view.node);

    function applyStatus(next: IGeeStatus): void {
      status = next;
      const models = next.models ?? [];
      let stored: string | null = null;
      try {
        stored = window.localStorage.getItem(MODEL_KEY);
      } catch {
        // Blocked storage: the default model is used.
      }
      model =
        [model, stored, next.default_model].find(key => key && models.some(m => m.key === key)) ??
        models[0]?.key ??
        '';
      view.setStatus(next, model);
      showAbout();
    }

    async function refresh(): Promise<void> {
      const next = await fetchStatus();
      if (next) {
        applyStatus(next);
      }
    }

    function attachedNumber(): number {
      if (!attached || attached.panel.isDisposed) {
        return 0;
      }
      return cellIndex(attached.panel, attached.cellId) + 1;
    }

    function showAbout(): void {
      const nb = currentPanel();
      if (attached && (attached.panel !== nb || !attachedNumber())) {
        attached = null;
      }
      view.setAbout(nb ? nb.title.label : null, attached ? `Cell ${attachedNumber()}` : null);
    }

    function open(): void {
      app.shell.activateById(PANEL_ID);
      if (status?.signedIn) {
        view.focusInput();
      }
    }

    // ---- proposals: nothing changes until the learner agrees ------------

    function sourceLines(kind: 'add' | 'del' | 'same', source: string): IDiffLine[] {
      return source.split('\n').map((text, at) => ({
        kind,
        text,
        ...(kind === 'add' ? { newNo: at + 1 } : { oldNo: at + 1, ...(kind === 'same' ? { newNo: at + 1 } : {}) })
      }));
    }

    /** Put the proposal's second card on the cell it is about, and bring that cell into view. */
    function showOnCell(nb: NotebookPanel, cell: Cell | undefined, proposal: Proposal, below = false): void {
      if (!cell) {
        return;
      }
      const card = proposal.card();
      card.classList.add('kg-gee-proposal-inline');
      const input = cell.node.querySelector(':scope > .jp-Cell-inputWrapper');
      if (below || !input) {
        cell.node.append(card);
      } else {
        input.after(card);
      }
      const index = nb.content.widgets.indexOf(cell);
      void nb.content.scrollToItem(index, 'smart').catch(() => undefined);
    }

    function locate(nb: NotebookPanel, cellId: string): () => void {
      return () => {
        if (nb.isDisposed) {
          return;
        }
        app.shell.activateById(nb.id);
        const at = cellIndex(nb, cellId);
        if (at >= 0) {
          nb.content.activeCellIndex = at;
          void nb.content.scrollToItem(at, 'smart').catch(() => undefined);
        }
      };
    }

    /** Ask the learner about one change; resolves to what the model is told. */
    async function propose(
      call: IToolUseBlock,
      nb: NotebookPanel | null,
      reply: IReplyView
    ): Promise<IToolAnswer> {
      const input = call.input;
      const summary = typeof input.summary === 'string' ? input.summary : undefined;
      const needsNotebook = call.name !== 'create_notebook';
      if (needsNotebook && (!nb || nb.isDisposed)) {
        return { content: 'No notebook is open. Ask the learner to open one.', isError: true };
      }
      const cellId = (input.cell_id ?? input.after_cell_id ?? '') as string;
      const at = nb && cellId ? cellIndex(nb, cellId) : -1;
      // Only add_cell may leave the id empty ("put it first").
      const needsCell = needsNotebook && call.name !== 'add_cell';
      if (needsNotebook && (cellId || needsCell) && at < 0) {
        return {
          content: `There is no cell with the id "${cellId}". Call get_notebook to see the current cells.`,
          isError: true
        };
      }
      const cell = nb && at >= 0 ? nb.content.widgets[at] : undefined;
      const title = toolLabel(call.name, input, at + 1);
      const onLocate = nb && cellId ? locate(nb, cellId) : undefined;

      let proposal: Proposal;
      let apply: () => IToolAnswer | Promise<IToolAnswer>;
      let declined = 'The learner rejected this change. Nothing was changed.';
      switch (call.name) {
        case 'edit_cell': {
          const before = cell!.model.sharedModel.getSource();
          const lines = diffLines(before, input.new_source as string);
          if (!lines.some(l => l.kind !== 'same')) {
            return { content: 'The new source is the same as the cell already has; nothing to change.' };
          }
          proposal = new Proposal({ title, summary, lines, acceptLabel: 'Accept', rejectLabel: 'Reject', onLocate });
          showOnCell(nb!, cell, proposal);
          apply = () => {
            // The red and green lines were for the cell as it was then. If the learner has
            // typed in it since, their work is not thrown away for a change they did not see.
            const now = cellIndex(nb!, cellId);
            if (now >= 0 && nb!.content.widgets[now].model.sharedModel.getSource() !== before) {
              view.addNotice('info', 'That cell changed after Gee proposed the edit, so the edit was not applied.');
              return {
                content:
                  'Not applied: the learner changed this cell after the change was proposed. ' +
                  'Read the cell again and propose the change against its current source.',
                isError: true
              };
            }
            return editCell(nb!, cellId, input.new_source as string);
          };
          break;
        }
        case 'add_cell': {
          const type = input.cell_type as 'code' | 'markdown';
          proposal = new Proposal({
            title: `New ${type} cell ${at >= 0 ? `after cell ${at + 1}` : 'at the top'}`,
            summary,
            lines: sourceLines('add', input.source as string),
            acceptLabel: 'Add cell',
            rejectLabel: 'Reject',
            onLocate
          });
          showOnCell(nb!, cell, proposal, true);
          apply = () => addCell(nb!, cellId, type, input.source as string);
          break;
        }
        case 'delete_cell':
          proposal = new Proposal({
            title,
            summary,
            lines: sourceLines('del', cell!.model.sharedModel.getSource()),
            acceptLabel: 'Delete cell',
            rejectLabel: 'Keep it',
            onLocate
          });
          showOnCell(nb!, cell, proposal);
          apply = () => deleteCell(nb!, cellId);
          break;
        case 'run_cell':
          proposal = new Proposal({
            title,
            lines: sourceLines('same', cell!.model.sharedModel.getSource()),
            plain: true,
            acceptLabel: 'Run',
            rejectLabel: 'Skip',
            onLocate
          });
          declined = 'The learner chose not to run this cell.';
          apply = () => runCell(nb!, cellId);
          break;
        default: {
          // create_notebook: every cell, one after another, all new.
          const cells = input.cells as Array<{ cell_type: 'code' | 'markdown'; source: string }>;
          const lines: IDiffLine[] = [];
          cells.forEach((c, i) => {
            lines.push({ kind: 'same', text: `── ${c.cell_type} cell ${i + 1} ──` });
            lines.push(...c.source.split('\n').map((text): IDiffLine => ({ kind: 'add', text })));
          });
          proposal = new Proposal({
            title,
            summary,
            lines,
            plain: false,
            acceptLabel: 'Create notebook',
            rejectLabel: 'Reject'
          });
          // The new notebook starts with the same kernel as the one in front.
          const kernelspec = nb?.content.model?.getMetadata('kernelspec');
          apply = () => createNotebook(app, input.path as string, cells, kernelspec);
        }
      }

      pending.add(proposal);
      reply.proposal(proposal);
      const answer = await proposal.decided;
      pending.delete(proposal);
      if (answer === 'cancel') {
        return { content: STOPPED, isError: true };
      }
      if (answer === 'reject') {
        return { content: declined, isError: true };
      }
      if (needsNotebook && nb!.isDisposed) {
        return { content: 'The notebook was closed before the change could be made.', isError: true };
      }
      try {
        return await apply();
      } catch (error) {
        return { content: `That did not work: ${(error as Error)?.message ?? 'unknown error'}`, isError: true };
      }
    }

    async function runTool(
      call: IToolUseBlock,
      nb: NotebookPanel | null,
      reply: IReplyView
    ): Promise<IToolResultBlock> {
      const live = nb && !nb.isDisposed ? nb : null;
      let answer: IToolAnswer;
      const problem = inputProblem(call.name, call.input);
      if (problem) {
        // Tool inputs are not checked upstream: tell the model what was wrong so it can retry.
        answer = { content: JSON.stringify({ INVALID_INPUT: problem, received: call.input }), isError: true };
      } else if (ASKS_FIRST.has(call.name)) {
        answer = await propose(call, live, reply);
      } else {
        answer = await look(app, live, call.name, call.input);
        reply.note(toolLabel(call.name, call.input));
      }
      return { type: 'tool_result', tool_use_id: call.id, content: answer.content, is_error: !!answer.isError };
    }

    // ---- one question, start to finish ----------------------------------

    /** One request to the AI: streams text into `reply`, resolves with the finished message. */
    async function step(
      chat: IMessage[],
      reply: IReplyView,
      signal: AbortSignal
    ): Promise<Extract<StreamEvent, { type: 'message' }>> {
      const response = await request('chat', {
        method: 'POST',
        body: JSON.stringify({ model, messages: chat }),
        signal
      });
      if (!response.ok || !response.body) {
        throw await failure(response);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseEvents(buffer);
        buffer = parsed.rest;
        for (const event of parsed.events) {
          if (event.type === 'text') {
            reply.text(event.text);
          } else if (event.type === 'message') {
            return event;
          } else if (event.type === 'error') {
            throw new GeeFailure(event, 502);
          }
        }
      }
      throw new GeeFailure({ code: 'cut_off', message: 'The reply was cut off. Please try again.' }, 502);
    }

    function stop(): void {
      abort?.abort();
      for (const proposal of [...pending]) {
        proposal.settle('cancel');
      }
    }

    async function ask(text: string, cell?: { panel: NotebookPanel; cellId: string }): Promise<void> {
      if (busy || !status?.signedIn) {
        return;
      }
      if (!model) {
        view.addNotice('error', 'No AI model is available for your plan right now.');
        return;
      }
      if (cell) {
        attached = cell;
      }
      showAbout();
      const nb = attached?.panel ?? currentPanel();
      const cellLabel = attached ? `Cell ${attachedNumber()}` : null;
      const context = buildContext(nb ? snapshot(nb) : null, attached?.cellId);

      // This question belongs to the chat it was asked in. "New chat" and signing out put a
      // new list in `messages`; a question still winding down then writes to the old one.
      const chat = messages;
      const notice: typeof view.addNotice = (...args) => {
        if (chat === messages) {
          view.addNotice(...args);
        }
      };

      // Tool calls left unanswered by a stopped or cut-off reply are answered first.
      const loose = unanswered(chat, STOPPED);
      const fresh = userMessage(text, context);
      const last = chat[chat.length - 1];
      // Where this question starts, to take it back out if the AI declines it.
      const mark = last?.role === 'user' ? chat.length - 1 : chat.length;
      if (last?.role === 'user') {
        // The reply to that message never came: the new words join it.
        last.content.push(...fresh.content);
      } else {
        chat.push({ role: 'user', content: [...loose, ...fresh.content] });
      }

      view.addUser(text, cellLabel);
      attached = null;
      showAbout();

      busy = true;
      view.setBusy(true);
      abort = new AbortController();
      const signal = abort.signal;
      const reply = view.startReply();
      try {
        for (let n = 0; n < MAX_STEPS; n++) {
          const result = await step(chat, reply, signal);
          view.setAllowance(result.allowance);
          if (status) {
            status.allowance = result.allowance;
          }
          if (result.stop === 'refusal') {
            // A declined exchange left in the chat would be sent again with every later
            // question, and declined again: the question and its reply are taken back out.
            chat.length = mark;
            notice('info', 'Gee could not help with that request.');
            break;
          }
          chat.push(result.message);
          const calls = toolUses(result.message);
          if (result.stop === 'max_tokens') {
            notice('info', 'That reply was cut short because it got too long. Ask Gee to continue.');
            break;
          }
          if (result.stop !== 'tool_use' || !calls.length) {
            break;
          }
          const results: IToolResultBlock[] = [];
          for (const call of calls) {
            results.push(
              signal.aborted
                ? { type: 'tool_result', tool_use_id: call.id, content: STOPPED, is_error: true }
                : await runTool(call, nb, reply)
            );
          }
          chat.push({ role: 'user', content: results });
          if (signal.aborted) {
            notice('info', 'Stopped.');
            break;
          }
          if (n === MAX_STEPS - 1) {
            notice('info', 'Gee has taken many steps on this. Ask it to carry on if you want more.');
          }
        }
      } catch (error) {
        if (signal.aborted || (error as Error)?.name === 'AbortError') {
          notice('info', 'Stopped.');
        } else if (error instanceof GeeFailure) {
          const e = error.error;
          if (e.code === 'limit_reached') {
            notice('limit', e.message, e.upgrade_url ? { label: 'Get more', href: e.upgrade_url } : undefined);
            void refresh();
          } else if (error.status === 401) {
            notice('error', 'You have been signed out. Sign in again to carry on.');
            void refresh();
          } else {
            notice('error', e.message);
          }
        } else {
          notice('error', 'Could not reach Ask Gee. Check your internet connection.');
        }
      } finally {
        reply.done();
        busy = false;
        abort = null;
        view.setBusy(false);
      }
    }

    // ---- commands -------------------------------------------------------

    /**
     * The cell a command is about: the one named, the one right-clicked when the
     * command came from the right-click menu, else the active one. (JupyterLab
     * remembers the last right-click long after its menu closed, so it is asked
     * only for commands that the menu itself ran.)
     */
    function targetCell(args: { cellId?: unknown; menu?: unknown }): { panel: NotebookPanel; cellId: string } | null {
      const nb = currentPanel();
      if (!nb) {
        return null;
      }
      if (typeof args.cellId === 'string' && cellIndex(nb, args.cellId) >= 0) {
        return { panel: nb, cellId: args.cellId };
      }
      const node = args.menu ? app.contextMenuHitTest(n => n.classList.contains('jp-Cell')) : undefined;
      const hit = node ? nb.content.widgets.find(c => c.node === node) : undefined;
      const cell = hit ?? nb.content.activeCell;
      return cell ? { panel: nb, cellId: cell.model.id } : null;
    }

    const usable = () => available && !!status?.configured;

    app.commands.addCommand(CMD_ASK_GEE, {
      label: 'Ask Gee',
      caption: 'Open the AI helper',
      icon: geeIcon,
      isVisible: usable,
      execute: () => open()
    });

    app.commands.addCommand(CMD_GEE_CELL, {
      label: args => (args.toolbar ? '' : 'Ask Gee About This Cell'),
      caption: 'Ask Gee about this cell',
      icon: geeIcon,
      isVisible: usable,
      execute: args => {
        const cell = targetCell(args);
        if (cell && status?.signedIn) {
          attached = cell;
          showAbout();
        }
        open();
      }
    });

    const askAbout = (question: string) => (args: { cellId?: unknown; menu?: unknown }) => {
      const cell = targetCell(args);
      open();
      if (cell && status?.signedIn && !busy) {
        void ask(question, cell);
      }
    };

    app.commands.addCommand(CMD_GEE_EXPLAIN, {
      label: 'Gee: Explain This Cell',
      caption: 'Ask Gee what this cell does',
      isVisible: usable,
      execute: askAbout('Explain what this cell does.')
    });

    app.commands.addCommand(CMD_GEE_FIX, {
      label: 'Gee: Help Me Fix This Error',
      caption: 'Ask Gee what went wrong in this cell and how to fix it',
      isVisible: usable,
      execute: askAbout('This cell raises an error. Explain what went wrong and fix it.')
    });

    // ---- start ----------------------------------------------------------

    void fetchStatus().then(first => {
      if (!first) {
        return;
      }
      available = true;
      // Lets the rest of the app show its Ask Gee buttons (command bar, error boxes).
      document.body.dataset.kgGee = first.configured ? 'on' : 'off';
      applyStatus(first);
      // No tab in the sidebar where there is no Gee service to talk to.
      if (first.configured) {
        app.shell.add(panel, 'right', { rank: 1 });
        restorer?.add(panel, PANEL_ID);
      }
      for (const id of [CMD_ASK_GEE, CMD_GEE_CELL, CMD_GEE_EXPLAIN, CMD_GEE_FIX]) {
        app.commands.notifyCommandChanged(id);
      }
      // The chips follow the notebook in front.
      (app.shell as unknown as { currentChanged?: { connect(fn: () => void): void } }).currentChanged?.connect(
        showAbout
      );
      tracker.currentChanged.connect(showAbout);
    });
  }
};
