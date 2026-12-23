/**
 * The friendlier notebook toolbar and the plain status bar, both for Simple
 * mode (Full mode keeps the stock ones; the switch is CSS keyed to
 * `data-kg-mode` on the body, see style/notebookchrome.css).
 *
 * Toolbar: labelled "Run all" (it turns into "Stop" while code runs),
 * "Restart" and a "⋯" menu with the rest, and on the right a kernel pill:
 * "Python ready", "Running…", "Disconnected – reconnect".
 *
 * Status bar: one line of plain words, "Saved 10 s ago · Lesson 1 of 8 ·
 * 3 of 8 cells run", in place of the stock numbers and icons.
 */
import { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IToolbarWidgetRegistry } from '@jupyterlab/apputils';
import { INotebookTracker, KernelError, NotebookActions, NotebookPanel } from '@jupyterlab/notebook';
import { IStatusBar } from '@jupyterlab/statusbar';
import { Menu, Widget } from '@lumino/widgets';

import { kernelLabel, pillState } from './kernelpill';
import { wasSkipped } from './runstatus';
import { cellsText, savedText, statusLine } from './plainstatus';

/** The toolbar items' names; their places are their ranks in schema/plugin.json. */
export const RUN_ALL_ITEM = 'course-run-all';
export const RESTART_ITEM = 'course-restart';
export const MORE_ITEM = 'course-more';
export const KERNEL_PILL_ITEM = 'course-kernel-pill';

/** Kernel "busy" shorter than this (a completion, a quiet check) is not shown. */
const BUSY_DELAY_MS = 300;

const ICON_RUN_ALL =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M3 6v12l8-6zM12.5 6v12l8-6z"/></svg>';
const ICON_STOP =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect fill="currentColor" x="6" y="6" width="12" height="12" rx="2"/></svg>';
const ICON_RESTART =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4"/></svg>';

/** Commands in the "⋯" menu, in order; null is a separator. */
const MORE_COMMANDS: ReadonlyArray<string | null> = [
  'notebook:run-cell-and-select-next',
  'notebook:interrupt-kernel',
  'notebook:restart-run-all',
  null,
  'notebook:insert-cell-below',
  'notebook:cut-cell',
  'notebook:copy-cell',
  'notebook:paste-cell-below',
  null,
  'notebook:change-cell-to-code',
  'notebook:change-cell-to-markdown',
  null,
  'docmanager:save',
  'notebook:change-kernel'
];

function button(className: string, title: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = `kg-tb-btn ${className}`;
  node.title = title;
  return node;
}

/**
 * Calls `onChange(busy)` when the panel's kernel is busy for longer than a
 * moment, and at once when it is no longer busy.
 */
function watchBusy(panel: NotebookPanel, onChange: (busy: boolean) => void): void {
  const ctx = panel.sessionContext;
  let timer = 0;
  let shown = false;
  const set = (busy: boolean) => {
    if (busy !== shown) {
      shown = busy;
      onChange(busy);
    }
  };
  const update = () => {
    const busy = ctx.kernelDisplayStatus === 'busy';
    if (!busy) {
      window.clearTimeout(timer);
      timer = 0;
      set(false);
    } else if (!shown && !timer) {
      timer = window.setTimeout(() => {
        timer = 0;
        set(ctx.kernelDisplayStatus === 'busy');
      }, BUSY_DELAY_MS);
    }
  };
  ctx.statusChanged.connect(update);
  ctx.connectionStatusChanged.connect(update);
  panel.disposed.connect(() => window.clearTimeout(timer));
}

export const notebookToolbar: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:notebook-toolbar',
  description: 'Labelled Run all and Restart buttons, a ⋯ menu and a kernel status pill on notebooks in Simple mode.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [IToolbarWidgetRegistry],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    toolbarRegistry: IToolbarWidgetRegistry | null
  ) => {
    const { commands } = app;
    /** Run a notebook command on this panel, not whichever is current. */
    const run = (panel: NotebookPanel, id: string) => {
      if (tracker.currentWidget !== panel) {
        app.shell.activateById(panel.id);
      }
      return commands.execute(id);
    };

    // JupyterLab asks a factory again whenever the toolbar settings change,
    // so each panel keeps one widget per item.
    const made = new WeakMap<NotebookPanel, Map<string, Widget>>();
    const once = (name: string, make: (panel: NotebookPanel) => Widget) => (panel: NotebookPanel) => {
      let items = made.get(panel);
      if (!items) {
        made.set(panel, (items = new Map()));
      }
      let widget = items.get(name);
      if (!widget) {
        widget = make(panel);
        items.set(name, widget);
      }
      return widget;
    };

    const runAll = (panel: NotebookPanel): Widget => {
      const ctx = panel.sessionContext;
      const node = button('kg-tb-runall', '');
      let busy = false;
      const draw = () => {
        node.innerHTML = (busy ? ICON_STOP : ICON_RUN_ALL) + `<span>${busy ? 'Stop' : 'Run all'}</span>`;
        node.title = busy ? 'Stop the code that is running' : 'Run every cell from the top';
        node.classList.toggle('kg-tb-stop', busy);
      };
      draw();
      watchBusy(panel, now => {
        busy = now;
        draw();
      });
      node.addEventListener('click', () => {
        if (busy) {
          void ctx.session?.kernel?.interrupt();
        } else if (pillState(ctx.kernelDisplayStatus, ctx.hasNoKernel, '').kind === 'none') {
          // With "No Kernel" picked, JupyterLab skips cells (or most of them,
          // while it starts a kernel of its own) without a word: offer the
          // kernel picker, and run everything once a kernel is chosen.
          void run(panel, 'notebook:change-kernel').then(async () => {
            await ctx.ready;
            if (!ctx.hasNoKernel) {
              await run(panel, 'notebook:run-all-cells');
            }
          });
        } else {
          void run(panel, 'notebook:run-all-cells');
        }
      });
      return new Widget({ node });
    };

    const restart = (panel: NotebookPanel): Widget => {
      const node = button('kg-tb-restart', 'Start Python fresh: clears all variables (asks first)');
      node.innerHTML = ICON_RESTART + '<span>Restart</span>';
      node.addEventListener('click', () => void run(panel, 'notebook:restart-kernel'));
      return new Widget({ node });
    };

    const more = (panel: NotebookPanel): Widget => {
      const node = button('kg-tb-more', 'More: run one cell, add or move cells, change cell type, save');
      node.textContent = '⋯';
      node.setAttribute('aria-haspopup', 'menu');
      // One menu per panel, filled again on each open.
      const menu = new Menu({ commands });
      menu.addClass('kg-tb-menu');
      menu.aboutToClose.connect(() => node.setAttribute('aria-expanded', 'false'));
      panel.disposed.connect(() => menu.dispose());
      node.addEventListener('click', () => {
        if (tracker.currentWidget !== panel) {
          app.shell.activateById(panel.id);
        }
        menu.clearItems();
        for (const id of MORE_COMMANDS) {
          if (id === null) {
            menu.addItem({ type: 'separator' });
          } else if (commands.hasCommand(id)) {
            menu.addItem({ command: id });
          }
        }
        const rect = node.getBoundingClientRect();
        node.setAttribute('aria-expanded', 'true');
        menu.open(rect.left, rect.bottom + 4);
      });
      return new Widget({ node });
    };

    const pill = (panel: NotebookPanel): Widget => {
      const ctx = panel.sessionContext;
      const node = button('kg-kernel-pill', '');
      node.innerHTML = '<span class="kg-kernel-dot" aria-hidden="true"></span><span class="kg-kernel-text"></span>';
      const text = node.querySelector('.kg-kernel-text') as HTMLElement;
      let language: string | undefined;
      let busyShown = false;
      let action = pillState('', false, 'Python').action;
      const draw = () => {
        let status: string = ctx.kernelDisplayStatus;
        // A short busy (a completion, a quiet check) stays "ready".
        if (status === 'busy' && !busyShown) {
          status = 'idle';
        }
        const display = ctx.kernelDisplayName;
        const s = pillState(status, ctx.hasNoKernel, kernelLabel(language, display), display);
        node.dataset.kind = s.kind;
        text.textContent = s.text;
        node.title = s.title;
        action = s.action;
      };
      const readLanguage = async () => {
        const kernel = ctx.session?.kernel;
        let found: string | undefined;
        try {
          found = kernel ? (await kernel.spec)?.language : undefined;
        } catch {
          // Unknown language: the display name is used.
        }
        // Another kernel may have been picked while this one's spec loaded.
        if (ctx.session?.kernel !== kernel) {
          return;
        }
        language = found;
        draw();
      };
      ctx.statusChanged.connect(draw);
      ctx.connectionStatusChanged.connect(draw);
      ctx.kernelChanged.connect(() => void readLanguage());
      watchBusy(panel, now => {
        busyShown = now;
        draw();
      });
      void ctx.ready.then(readLanguage, draw);
      draw();
      node.addEventListener('click', () => {
        if (action === 'reconnect') {
          void run(panel, 'notebook:reconnect-to-kernel').catch(() =>
            ctx.session?.kernel?.reconnect()
          );
        } else if (action === 'restart') {
          // If the dead kernel cannot start again, let the learner pick one.
          ctx.restartKernel().catch(() => run(panel, 'notebook:change-kernel'));
        } else {
          void run(panel, 'notebook:change-kernel');
        }
      });
      return new Widget({ node });
    };

    const items: Array<[string, (panel: NotebookPanel) => Widget]> = [
      [RUN_ALL_ITEM, once(RUN_ALL_ITEM, runAll)],
      [RESTART_ITEM, once(RESTART_ITEM, restart)],
      [MORE_ITEM, once(MORE_ITEM, more)],
      [KERNEL_PILL_ITEM, once(KERNEL_PILL_ITEM, pill)]
    ];
    if (toolbarRegistry) {
      for (const [name, factory] of items) {
        toolbarRegistry.addFactory<NotebookPanel>('Notebook', name, factory);
      }
    } else {
      tracker.widgetAdded.connect((_, panel) => {
        for (const [name, factory] of items) {
          panel.toolbar.addItem(name, factory(panel));
        }
      });
    }
  }
};

/**
 * The widget in front of the main area. Until something there has had focus
 * (right after the page loads, say), JupyterLab has no current widget, so
 * the visible tab stands in.
 */
export function frontWidget(app: JupyterFrontEnd): Widget | null {
  return app.shell.currentWidget ?? [...app.shell.widgets('main')].find(m => m.isVisible) ?? null;
}

/** A document's context, as far as the status bar needs it. */
interface IDocContext {
  path: string;
  model: { dirty: boolean; stateChanged: { connect(fn: () => void): void } };
  contentsModel: { last_modified?: string } | null;
  saveState: { connect(fn: (sender: unknown, state: string) => void): void };
  ready: Promise<void>;
}

function contextOf(w: Widget | null | undefined): IDocContext | null {
  const ctx = (w as unknown as { context?: IDocContext } | null)?.context;
  return ctx && typeof ctx.path === 'string' && ctx.model && ctx.saveState ? ctx : null;
}

export interface IPlainStatus {
  /** Draw again (the open file or the lessons changed). */
  refresh(): void;
}

/**
 * The plain status bar item. `lessonPosition(path)` gives "Lesson 2 of 8"
 * for a lesson's path. The stock items are tagged with their ids
 * (`data-kg-status`) so Simple mode can hide them in CSS.
 */
export function addPlainStatus(
  app: JupyterFrontEnd,
  tracker: INotebookTracker,
  statusBar: IStatusBar,
  lessonPosition: (path: string) => string | undefined
): IPlainStatus {
  const item = new Widget();
  item.addClass('kg-plain-status');
  const savedAt = new WeakMap<IDocContext, number>();
  const watched = new WeakSet<IDocContext>();
  /** Code cells run since the kernel last started, by cell model id. */
  const ran = new WeakMap<NotebookPanel, Set<string>>();

  const refresh = () => {
    const w = frontWidget(app);
    const ctx = contextOf(w);
    if (!ctx) {
      item.node.textContent = '';
      return;
    }
    if (!watched.has(ctx)) {
      watched.add(ctx);
      ctx.saveState.connect((_, state) => {
        if (state === 'completed') {
          savedAt.set(ctx, Date.now());
          refresh();
        }
      });
      ctx.model.stateChanged.connect(refresh);
      void ctx.ready.then(() => {
        const last = Date.parse(ctx.contentsModel?.last_modified ?? '');
        if (!savedAt.has(ctx) && Number.isFinite(last)) {
          savedAt.set(ctx, last);
        }
        refresh();
      });
    }
    let cells: string | undefined;
    if (w instanceof NotebookPanel) {
      const run = ran.get(w);
      let total = 0;
      let done = 0;
      for (const cell of w.content.widgets) {
        if (cell.model.type === 'code') {
          total++;
          if (run?.has(cell.model.id)) {
            done++;
          }
        }
      }
      cells = cellsText(done, total);
    }
    item.node.textContent = statusLine([
      savedText(savedAt.get(ctx) ?? null, ctx.model.dirty, Date.now()),
      lessonPosition(ctx.path),
      cells
    ]);
  };

  NotebookActions.executed.connect((_, { notebook, cell, success, error }) => {
    const panel = tracker.find(p => p.content === notebook);
    // A cell skipped after an earlier one failed did not run.
    if (!panel || cell.model.type !== 'code' || wasSkipped(success, error, error instanceof KernelError)) {
      return;
    }
    let set = ran.get(panel);
    if (!set) {
      ran.set(panel, (set = new Set()));
    }
    set.add(cell.model.id);
    if (panel === frontWidget(app)) {
      refresh();
    }
  });
  tracker.widgetAdded.connect((_, panel) => {
    const ctx = panel.sessionContext;
    // A restarted kernel has run nothing yet.
    ctx.statusChanged.connect((_, status) => {
      if (status === 'restarting' || status === 'autorestarting' || status === 'starting') {
        ran.delete(panel);
        refresh();
      }
    });
    ctx.kernelChanged.connect(() => {
      ran.delete(panel);
      refresh();
    });
    void panel.context.ready.then(() => panel.content.model?.cells.changed.connect(refresh));
  });

  statusBar.registerStatusItem('jupyterlab-course-kit:plain-status', {
    item,
    align: 'left',
    rank: -1
  });
  app.shell.currentChanged?.connect(refresh);
  // Tag every status item with its id for the CSS; again on every tick, so
  // items that extensions register later are tagged too.
  const tag = () => {
    const all = (statusBar as unknown as { _statusItems?: Record<string, { item: Widget }> })._statusItems;
    for (const [id, s] of Object.entries(all ?? {})) {
      s.item.node.dataset.kgStatus = id;
    }
  };
  void app.restored.then(() => {
    tag();
    refresh();
  });
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      tag();
      refresh();
    }
  }, 5000);
  return { refresh };
}
