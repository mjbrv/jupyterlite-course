/**
 * Slide mode. A notebook with slides (`lab.slides.html` for `lab.ipynb`, beside
 * it or in the course's `slides` folder) gets a "Notebook | Slides" switch in its toolbar, also on
 * Alt+S (Ctrl+Option+S on a Mac). The slides fill the window, or just the
 * notebook's tab; the notebook stays open underneath, so its kernel, outputs and
 * place are untouched.
 */
import { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IToolbarWidgetRegistry } from '@jupyterlab/apputils';
import { PathExt } from '@jupyterlab/coreutils';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { Widget } from '@lumino/widgets';

import { frontWidget } from './notebookchrome';
import { errorPopup } from './popup';
import {
  CHANNEL,
  deckPage,
  findSlides,
  IEntry,
  moveTo,
  readMessage,
  SlideAction,
  slideAction
} from './slides';

export const SLIDES_ITEM = 'course-slides';
export const CMD_SLIDES = 'course-kit:toggle-slides';

/** The control bar hides after this long without pointer movement. */
const IDLE_MS = 1800;
/** Show the stage even if the deck has not said it is ready by then. */
const READY_MS = 3000;
/** How long a page that has loaded may take to answer. */
const ANSWER_MS = 1000;

const SHORTCUT = /^Mac/.test(navigator.platform) ? 'Ctrl+Option+S' : 'Alt+S';

const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="${path}"/></svg>`;
const ICON_NOTEBOOK = icon('M5 3h14v18H5zM9 3v18');
const ICON_SLIDES = icon('M3 4h18v12H3zM12 16v4M8 20h8');
const ICON_PREVIOUS = icon('M15 5l-7 7 7 7');
const ICON_NEXT = icon('M9 5l7 7-7 7');

function button(html: string, title: string, onClick: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.innerHTML = html;
  node.title = title;
  node.setAttribute('aria-label', title);
  node.addEventListener('click', onClick);
  return node;
}

/** The notebook in front; the tracker alone also remembers one behind another tab. */
function notebookInFront(app: JupyterFrontEnd, tracker: INotebookTracker): NotebookPanel | null {
  const panel = tracker.currentWidget;
  return panel && frontWidget(app) === panel ? panel : null;
}

/** Whether any of a cell is in the visible part of its notebook. */
function inView(cell: HTMLElement, panel: NotebookPanel): boolean {
  if (!cell.isConnected) {
    return false; // scrolled so far away that JupyterLab took it off the page
  }
  const c = cell.getBoundingClientRect();
  const view = panel.content.outerNode.getBoundingClientRect();
  return c.height > 0 && c.bottom > view.top && c.top < view.bottom;
}

/** One showing of a deck, over the window or over its notebook. */
class Stage {
  constructor(
    private panel: NotebookPanel,
    private shell: HTMLElement,
    html: string,
    title: string,
    private fill: boolean,
    private hooks: { onLeave: () => void; onFill: (fill: boolean) => void }
  ) {
    this.node.className = 'kg-stage';
    this.node.setAttribute('role', 'region');
    this.node.setAttribute('aria-label', 'Slides');
    // No allow-same-origin: a deck must not reach koolGee, its token or the kernel.
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.title = title;
    this.frame.srcdoc = deckPage(html);
    this.frame.addEventListener('load', this.onLoad);

    this.bar.className = 'kg-stage-bar';
    this.previous = button(ICON_PREVIOUS, 'Previous slide', () => this.act('previous'));
    const next = button(ICON_NEXT, 'Next slide', () => this.act('next'));
    this.size = button('', '', () => {
      this.fill = !this.fill;
      this.hooks.onFill(this.fill);
      this.place();
      this.wake();
    });
    const back = button('Notebook', 'Back to the notebook (Esc)', () => this.act('leave'));
    back.className = 'kg-stage-back';
    this.position.className = 'kg-stage-position';
    this.bar.append(this.previous, this.position, next, this.size, back);
    this.pager = [this.previous, this.position, next];

    this.node.append(this.frame, this.bar);
    this.node.classList.add('kg-idle');
    // Before JupyterLab's own shortcuts, which listen on the document.
    window.addEventListener('keydown', this.onKeydown, true);
    this.bar.addEventListener('click', e => {
      // After a click with a pointer (not the keyboard) the keys go to the
      // slides again, and the bar can hide.
      if (e.detail > 0 && this.node.isConnected) {
        this.frame.focus();
      }
    });
    this.bar.addEventListener('mousemove', this.wake);
    this.bar.addEventListener('focusin', this.wake);
    window.addEventListener('message', this.onMessage);
    window.addEventListener('resize', this.follow);
    this.resize.observe(panel.content.node);
    this.readyTimer = window.setTimeout(this.onSilence, READY_MS);
    document.body.append(this.node);
    this.place();
    this.draw();
  }

  dispose(): void {
    window.clearTimeout(this.idleTimer);
    window.clearTimeout(this.readyTimer);
    window.clearTimeout(this.answerTimer);
    window.removeEventListener('keydown', this.onKeydown, true);
    window.removeEventListener('message', this.onMessage);
    window.removeEventListener('resize', this.follow);
    this.resize.disconnect();
    this.shell.inert = false;
    this.node.remove();
  }

  private act(action: SlideAction): void {
    const to = moveTo(action, this.index, this.count);
    if (to === 'leave') {
      this.hooks.onLeave();
      return;
    }
    this.index = to;
    this.send({ show: to });
    this.draw();
  }

  private send(message: { show?: number; idle?: boolean; ping?: boolean }): void {
    // The sandboxed page has no origin to name; the message holds nothing private.
    this.frame.contentWindow?.postMessage({ channel: CHANNEL, ...message }, '*');
  }

  private draw(): void {
    this.position.textContent = `${this.index + 1} / ${this.count}`;
    if (this.index === 0 && document.activeElement === this.previous) {
      // A disabled button drops the focus, and the keys with it.
      this.frame.focus();
    }
    this.previous.disabled = this.index === 0;
    // A page without slides is shown whole, with nothing to page through.
    this.pager.forEach(n => (n.hidden = this.count === 0));
  }

  private place(): void {
    this.node.classList.toggle('kg-in-tab', !this.fill);
    this.size.textContent = this.fill ? 'Show in tab' : 'Fill window';
    this.size.title = this.fill ? 'Keep the sidebar and toolbar in view' : 'Hide everything but the slide';
    this.size.setAttribute('aria-label', this.size.textContent);
    this.shell.inert = this.fill;
    this.follow();
  }

  /** In the tab, sit exactly over the notebook, below its toolbar. */
  private follow = (): void => {
    const s = this.node.style;
    if (this.fill) {
      s.left = s.top = s.width = s.height = '';
      return;
    }
    const r = this.panel.content.node.getBoundingClientRect();
    s.left = `${r.left}px`;
    s.top = `${r.top}px`;
    s.width = `${r.width}px`;
    s.height = `${r.height}px`;
  };

  private reveal = (): void => {
    window.clearTimeout(this.readyTimer);
    if (!this.node.classList.contains('kg-on')) {
      this.node.classList.add('kg-on');
      this.frame.focus();
    }
  };

  /**
   * Ask each page that loads for an answer. One that gives none cannot pass on
   * keys or movement: a link led out of the deck, or its script was stopped.
   * The bar then stays in view as the way back. (The deck's own "ready" may
   * come before or after its load event, so it cannot tell the two apart.)
   */
  private onLoad = (): void => {
    this.reveal();
    window.clearTimeout(this.answerTimer);
    this.answerTimer = window.setTimeout(this.onSilence, ANSWER_MS);
    this.send({ ping: true });
  };

  private onSilence = (): void => {
    this.answers = false;
    this.count = 0;
    this.draw();
    this.setIdle(false);
    this.reveal();
  };

  private onMessage = (e: MessageEvent): void => {
    if (e.source !== this.frame.contentWindow) {
      return;
    }
    const m = readMessage(e.data);
    if (m?.type === 'ready') {
      this.answers = true;
      this.count = m.count;
      this.index = 0;
      this.setIdle(true);
      this.send({ idle: true });
      this.draw();
      this.reveal();
    } else if (m?.type === 'pong') {
      window.clearTimeout(this.answerTimer);
      if (!this.answers) {
        // Only slow, not gone.
        this.answers = true;
        this.count = m.count;
        this.draw();
        this.wake();
      }
    } else if (m?.type === 'action') {
      this.act(m.action);
    } else if (m?.type === 'pointer') {
      this.wake();
    }
  };

  /**
   * Keys while the focus is on the control bar, or nowhere while the slides
   * fill the window; the deck passes on its own.
   */
  private onKeydown = (e: KeyboardEvent): void => {
    const at = e.target as Node;
    if (!this.node.contains(at) && !(this.fill && at === document.body)) {
      return;
    }
    const action = slideAction(e);
    if (!action || (e.key === ' ' && (at as Element).closest('button'))) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.act(action);
  };

  private wake = (): void => {
    this.setIdle(false);
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      if (this.bar.matches(':hover') || this.bar.querySelector(':focus-visible')) {
        this.wake(); // in use: look again later
      } else if (this.answers) {
        this.setIdle(true);
      }
    }, IDLE_MS);
  };

  private setIdle(idle: boolean): void {
    if (this.node.classList.contains('kg-idle') !== idle) {
      this.node.classList.toggle('kg-idle', idle);
      this.send({ idle });
    }
  }

  private node = document.createElement('div');
  private frame = document.createElement('iframe');
  private bar = document.createElement('div');
  private position = document.createElement('span');
  private previous: HTMLButtonElement;
  private size: HTMLButtonElement;
  private pager: HTMLElement[];
  private index = 0;
  private count = 0;
  /** The page now in the frame passes on keys and movement. */
  private answers = false;
  private idleTimer = 0;
  private readyTimer = 0;
  private answerTimer = 0;
  private resize = new ResizeObserver(() => this.follow());
}

export const slideMode: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:slide-mode',
  description: 'A Notebook | Slides switch on notebooks that have a .slides.html file.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [IToolbarWidgetRegistry],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    toolbarRegistry: IToolbarWidgetRegistry | null
  ) => {
    const { contents } = app.serviceManager;
    const switches = new WeakMap<NotebookPanel, Widget>();
    const hasSlides = new WeakSet<NotebookPanel>();
    /** Counts looks for a notebook's slides, so the latest one decides. */
    const checks = new WeakMap<NotebookPanel, number>();
    let open: { panel: NotebookPanel; stage: Stage } | null = null;
    /** Counts requests, so a slow read cannot open slides after a later choice. */
    let request = 0;
    let fill = true;

    const drawSwitch = (panel: NotebookPanel) => {
      const node = switches.get(panel)?.node;
      const showing = open?.panel === panel;
      node?.querySelector('.kg-to-notebook')?.setAttribute('aria-pressed', String(!showing));
      node?.querySelector('.kg-to-slides')?.setAttribute('aria-pressed', String(showing));
    };

    /** `refocus` is off when the user has already moved on to another tab. */
    const close = (refocus = true) => {
      request++;
      if (!open) {
        return;
      }
      const { panel, stage } = open;
      open = null;
      stage.dispose();
      if (panel.isDisposed) {
        return;
      }
      drawSwitch(panel);
      if (refocus && panel.isVisible) {
        if (panel.content.activeCell && !inView(panel.content.activeCell.node, panel)) {
          // Activating would scroll to the active cell; keep the reader's place.
          panel.content.node.focus({ preventScroll: true });
        } else {
          panel.content.activate();
        }
      }
    };

    const show = async (panel: NotebookPanel) => {
      if (open?.panel === panel) {
        return;
      }
      close(false);
      const mine = ++request;
      let path: string | undefined;
      let html: string;
      try {
        path = await find(panel.context.path);
        if (!path) {
          throw new Error('The slides file is no longer there.');
        }
        // Read every time, so slides changed on disk show their latest version.
        const model = await contents.get(path, { type: 'file', format: 'text', content: true });
        html = String(model.content);
      } catch (error) {
        if (mine === request) {
          void check(panel);
          void errorPopup('Could not open the slides', error);
        }
        return;
      }
      if (mine !== request || panel.isDisposed || !panel.isVisible) {
        return;
      }
      const stage = new Stage(panel, app.shell.node, html, PathExt.basename(path), fill, {
        onLeave: () => close(),
        onFill: now => (fill = now)
      });
      open = { panel, stage };
      drawSwitch(panel);
    };

    /** Where a notebook's slides are now. On an extra drive, paths start with its name ("RTC:"). */
    const find = async (notebook: string): Promise<string | undefined> => {
      const drive = contents.driveName(notebook);
      const prefix = drive ? `${drive}:` : '';
      const found = await findSlides(
        contents.localPath(notebook),
        async folder => (await contents.get(prefix + folder, { content: true })).content as IEntry[]
      );
      return found && prefix + found;
    };

    /** Show the switch if the notebook has slides. */
    const check = async (panel: NotebookPanel) => {
      const mine = (checks.get(panel) ?? 0) + 1;
      checks.set(panel, mine);
      let found: boolean;
      try {
        found = !!(await find(panel.context.path));
      } catch {
        return; // The server is away: keep what was known.
      }
      if (panel.isDisposed || checks.get(panel) !== mine) {
        return; // Closed, or a later look is under way.
      }
      if (found) {
        hasSlides.add(panel);
      } else {
        hasSlides.delete(panel);
      }
      switches.get(panel)?.setHidden(!found);
      app.commands.notifyCommandChanged(CMD_SLIDES);
    };

    const makeSwitch = (panel: NotebookPanel): Widget => {
      let widget = switches.get(panel);
      if (!widget) {
        widget = new Widget();
        widget.addClass('kg-view-switch');
        widget.node.setAttribute('role', 'group');
        widget.node.setAttribute('aria-label', 'View');
        const notebook = button(`${ICON_NOTEBOOK}<span>Notebook</span>`, 'Show the notebook', () => close());
        notebook.classList.add('kg-to-notebook');
        const slides = button(`${ICON_SLIDES}<span>Slides</span>`, `Show the slides (${SHORTCUT})`, () => {
          void show(panel);
        });
        slides.classList.add('kg-to-slides');
        widget.node.append(notebook, slides);
        widget.setHidden(!hasSlides.has(panel));
        switches.set(panel, widget);
        drawSwitch(panel);
      }
      return widget;
    };

    toolbarRegistry?.addFactory<NotebookPanel>('Notebook', SLIDES_ITEM, makeSwitch);
    const watch = (panel: NotebookPanel) => {
      if (!toolbarRegistry) {
        panel.toolbar.addItem(SLIDES_ITEM, makeSwitch(panel));
      }
      void panel.context.ready.then(() => check(panel));
      panel.context.pathChanged.connect(() => void check(panel));
      panel.disposed.connect(() => {
        if (open?.panel === panel) {
          close();
        }
      });
    };
    tracker.forEach(watch);
    tracker.widgetAdded.connect((_, panel) => watch(panel));

    // Slides are often written by another program, which koolGee is not told
    // about: look again on coming back to the notebook or to the window.
    const recheck = () => {
      if (tracker.currentWidget?.context.isReady) {
        void check(tracker.currentWidget);
      }
    };
    tracker.currentChanged.connect(recheck);
    window.addEventListener('focus', () => {
      // Moving between koolGee and the slides' own frame fires this as well.
      if (!open) {
        recheck();
      }
    });
    contents.fileChanged.connect((_, change) => {
      const paths = [change.oldValue?.path, change.newValue?.path];
      if (!paths.some(p => p?.endsWith('.slides.html'))) {
        return;
      }
      // An upload is a save too; saving slides already known changes nothing.
      const panel = tracker.currentWidget;
      if (change.type !== 'save' || (panel && !hasSlides.has(panel))) {
        recheck();
      }
    });
    app.shell.currentChanged?.connect(() => {
      if (open && app.shell.currentWidget !== open.panel) {
        close(false);
      }
    });

    app.commands.addCommand(CMD_SLIDES, {
      label: 'Show Slides',
      caption: 'Switch between the notebook and its slides',
      isToggled: () => !!open && open.panel === notebookInFront(app, tracker),
      isEnabled: () => {
        const panel = notebookInFront(app, tracker);
        return !!panel && hasSlides.has(panel);
      },
      execute: () => {
        const panel = notebookInFront(app, tracker);
        if (open) {
          close();
        } else if (panel) {
          return show(panel);
        }
      }
    });
    app.commands.addKeyBinding({
      command: CMD_SLIDES,
      keys: ['Alt S'],
      macKeys: ['Ctrl Alt S'], // Option+S alone types a letter there
      selector: 'body'
    });
  }
};
