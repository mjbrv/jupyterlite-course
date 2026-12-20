/**
 * Course Kit for JupyterLab / JupyterLite
 *
 * - A ▶ play button on every cell that has narration attached.
 * - Narration comes from cell metadata:
 *     "course": { "audio": "audio/intro.mp3" }      -> plays an audio file (path relative to the notebook, or a URL)
 *     "course": { "narration": "Text to read..." }  -> reads the text aloud with the browser's voice
 *     "course": { "narration": true }               -> reads the cell's own text aloud
 * - A "Play lesson" button in the notebook toolbar narrates every cell in order.
 * - Right-click a cell to attach / change / remove narration (for course authors).
 * - A "Run" button above every code cell, with a plain status ("Ran in 0.3 s").
 */
import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { InputDialog, IThemeManager, Notification } from '@jupyterlab/apputils';
import { Cell } from '@jupyterlab/cells';
import { PageConfig, PathExt } from '@jupyterlab/coreutils';
import {
  INotebookTracker,
  NotebookActions,
  NotebookPanel
} from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import {
  bugIcon,
  buildIcon,
  extensionIcon,
  folderIcon,
  notebookIcon,
  runningIcon,
  tocIcon
} from '@jupyterlab/ui-components';
import { Widget } from '@lumino/widgets';

import { splitIntoChunks, toSpeakableText } from './narration';
import { RunState, runOutcome, runStatusText } from './runstatus';
import { DARK_THEME, LIGHT_THEME, oppositeTheme } from './themenames';
import { brandTitle } from './title';

const PLUGIN_ID = 'jupyterlab-course-kit:plugin';
const META_KEY = 'course';

interface ICourseMeta {
  audio?: string;
  narration?: string | boolean;
}

interface ISource {
  url?: string;
  text?: string;
  label: string;
}

const ICON_PLAY =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
const ICON_STOP =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><rect fill="currentColor" x="6" y="6" width="12" height="12" rx="2"/></svg>';

const MIME: { [ext: string]: string } = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac'
};

function getMeta(cell: Cell): ICourseMeta | null {
  const meta = cell.model.getMetadata(META_KEY) as ICourseMeta | undefined;
  if (!meta || (!meta.audio && !meta.narration)) {
    return null;
  }
  return meta;
}

function pickVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const base = lang.split('-')[0].toLowerCase();
  return (
    voices.find(v => v.lang.toLowerCase() === lang.toLowerCase()) ||
    voices.find(v => v.lang.toLowerCase().startsWith(base)) ||
    null
  );
}

/**
 * One player for the whole app: starting narration on one cell stops any other.
 */
class Player {
  rate = 1;
  lang = 'en-US';

  private _audio: HTMLAudioElement | null = null;
  private _cell: Cell | null = null;
  private _token = 0;
  private _resolve: ((completed: boolean) => void) | null = null;

  constructor(private _onChange: (cell: Cell, playing: boolean) => void) {}

  get current(): Cell | null {
    return this._cell;
  }

  /** Play narration for a cell. Resolves true if it finished, false if stopped. */
  play(cell: Cell, getSource: () => Promise<ISource>): Promise<boolean> {
    this.stop();
    const token = ++this._token;
    this._cell = cell;
    this._onChange(cell, true);

    return new Promise<boolean>(resolve => {
      this._resolve = resolve;
      const fail = (message: string) => {
        if (token !== this._token) {
          return;
        }
        Notification.error(message, { autoClose: 6000 });
        this.stop();
      };

      getSource()
        .then(source => {
          if (token !== this._token) {
            return;
          }
          if (source.url) {
            const audio = new Audio(source.url);
            this._audio = audio;
            audio.onended = () => {
              if (token === this._token) {
                this._finish(true);
              }
            };
            audio.onerror = () =>
              fail(`Could not play the audio file "${source.label}".`);
            audio.play().catch((err: Error) => {
              if (err && err.name === 'AbortError') {
                return;
              }
              fail(
                `Could not play "${source.label}": ${err?.message ?? err}`
              );
            });
          } else if (source.text) {
            if (!('speechSynthesis' in window)) {
              fail('This browser does not support read-aloud narration.');
              return;
            }
            const chunks = splitIntoChunks(source.text);
            const synth = window.speechSynthesis;
            synth.cancel();
            const speak = (i: number) => {
              if (token !== this._token) {
                return;
              }
              if (i >= chunks.length) {
                this._finish(true);
                return;
              }
              const u = new SpeechSynthesisUtterance(chunks[i]);
              u.rate = this.rate;
              u.lang = this.lang;
              const voice = pickVoice(this.lang);
              if (voice) {
                u.voice = voice;
              }
              u.onend = () => speak(i + 1);
              u.onerror = (e: SpeechSynthesisErrorEvent) => {
                if (e.error === 'interrupted' || e.error === 'canceled') {
                  return;
                }
                fail(`Read-aloud failed: ${e.error}`);
              };
              synth.speak(u);
            };
            speak(0);
          } else {
            this._finish(true);
          }
        })
        .catch((err: Error) => fail(err?.message ?? String(err)));
    });
  }

  stop(): void {
    this._finish(false);
  }

  private _finish(completed: boolean): void {
    this._token++;
    if (this._audio) {
      const audio = this._audio;
      this._audio = null;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const cell = this._cell;
    this._cell = null;
    if (cell) {
      this._onChange(cell, false);
    }
    const resolve = this._resolve;
    this._resolve = null;
    if (resolve) {
      resolve(completed);
    }
  }
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Per-cell narration (audio files or read-aloud) for course notebooks.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [ISettingRegistry],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    settings: ISettingRegistry | null
  ) => {
    const blobCache = new Map<string, string>();
    const decorated = new WeakSet<Cell>();

    // ----- Run button state (see "Run button on code cells" below) -----
    interface IRun {
      state: RunState;
      started: number;
      ms: number;
      /** Stop was pressed; the kernel has not stopped the cell yet. */
      stopping?: boolean;
    }
    const runs = new WeakMap<Cell, IRun>();
    let showRunButton = true;

    const player = new Player((cell, playing) => {
      cell.node.classList.toggle('jp-course-playing', playing);
      const btn = cell.node.querySelector<HTMLButtonElement>(
        ':scope > .jp-course-play'
      );
      if (btn) {
        btn.innerHTML = playing ? ICON_STOP : ICON_PLAY;
        btn.title = playing ? 'Stop narration' : 'Play narration';
        btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
      }
    });

    if (settings) {
      settings
        .load(PLUGIN_ID)
        .then(s => {
          const apply = () => {
            player.rate = (s.get('voiceRate').composite as number) ?? 1;
            player.lang = (s.get('voiceLang').composite as string) || 'en-US';
            const show = s.get('cellRunButton').composite !== false;
            if (show !== showRunButton) {
              showRunButton = show;
              tracker.forEach(panel => decorate(panel));
            }
          };
          apply();
          s.changed.connect(apply);
        })
        .catch(() => {
          /* settings are optional */
        });
    }

    /** Find the audio for a cell: a URL, or a file next to the notebook. */
    async function resolveSource(
      panel: NotebookPanel,
      cell: Cell
    ): Promise<ISource> {
      const meta = getMeta(cell);
      if (!meta) {
        return { label: '' };
      }
      if (meta.audio) {
        const ref = meta.audio.trim();
        if (/^(https?:|data:|blob:)/i.test(ref)) {
          return { url: ref, label: ref };
        }
        const path = ref.startsWith('/')
          ? ref.slice(1)
          : PathExt.join(PathExt.dirname(panel.context.path), ref);
        const cached = blobCache.get(path);
        if (cached) {
          return { url: cached, label: ref };
        }
        // Works for files shipped with the site *and* files a user uploaded.
        try {
          const model = await app.serviceManager.contents.get(path, {
            content: true,
            type: 'file',
            format: 'base64'
          });
          if (model.content && model.format === 'base64') {
            const bytes = Uint8Array.from(
              atob(String(model.content).replace(/\s/g, '')),
              c => c.charCodeAt(0)
            );
            const mime =
              MIME[PathExt.extname(path).toLowerCase()] ||
              model.mimetype ||
              'audio/mpeg';
            const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
            blobCache.set(path, url);
            return { url, label: ref };
          }
        } catch {
          // fall through to the static URL
        }
        const url =
          PageConfig.getBaseUrl() +
          'files/' +
          path.split('/').map(encodeURIComponent).join('/');
        return { url, label: ref };
      }
      const text =
        meta.narration === true
          ? toSpeakableText(cell.model.sharedModel.getSource())
          : String(meta.narration);
      return { text, label: 'narration' };
    }

    function toggleCell(panel: NotebookPanel, cell: Cell): Promise<boolean> {
      if (player.current === cell) {
        player.stop();
        return Promise.resolve(false);
      }
      return player.play(cell, () => resolveSource(panel, cell));
    }

    function updateButton(panel: NotebookPanel, cell: Cell): void {
      const meta = getMeta(cell);
      let btn = cell.node.querySelector<HTMLButtonElement>(
        ':scope > .jp-course-play'
      );
      cell.node.classList.toggle('jp-course-has-audio', !!meta);
      if (!meta) {
        btn?.remove();
        if (player.current === cell) {
          player.stop();
        }
        return;
      }
      if (!btn) {
        btn = document.createElement('button');
        btn.className = 'jp-course-play';
        btn.type = 'button';
        btn.innerHTML = ICON_PLAY;
        btn.title = 'Play narration';
        btn.setAttribute('aria-label', 'Play narration for this cell');
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          void toggleCell(panel, cell);
        });
        btn.addEventListener('dblclick', ev => ev.stopPropagation());
        cell.node.appendChild(btn);
      }
      btn.classList.toggle('jp-course-play-tts', !meta.audio);
    }

    function decorate(panel: NotebookPanel): void {
      for (const cell of panel.content.widgets) {
        if (!decorated.has(cell)) {
          decorated.add(cell);
          cell.model.metadataChanged.connect(() => updateButton(panel, cell));
          cell.disposed.connect(() => {
            if (player.current === cell) {
              player.stop();
            }
          });
          watchRun(cell);
        }
        updateButton(panel, cell);
        updateRunBar(panel, cell);
      }
    }

    // ----- Run button on code cells -----
    // The bar holds a labelled Run button and a status. It is a pill with a word
    // on it so it cannot be mistaken for the round narration button.

    /** Record a new state for a cell and redraw its bar. */
    function setRun(cell: Cell, state: RunState): void {
      const run = runs.get(cell) ?? { state: 'idle', started: 0, ms: 0 };
      if (state === 'running') {
        run.started = Date.now();
      } else if (run.state === 'running') {
        run.ms = Date.now() - run.started;
      }
      run.state = state;
      run.stopping = false;
      runs.set(cell, run);
      renderRunBar(cell);
    }

    function renderRunBar(cell: Cell): void {
      const bar = cell.node.querySelector<HTMLElement>(
        ':scope > .jp-course-runbar'
      );
      if (!bar) {
        return;
      }
      const run = runs.get(cell);
      const state = run?.state ?? 'idle';
      const running = state === 'running';
      const btn = bar.querySelector<HTMLButtonElement>('.jp-course-run')!;
      const status = bar.querySelector<HTMLElement>('.jp-course-run-status')!;
      bar.dataset.state = state;
      btn.innerHTML =
        (running ? ICON_STOP : ICON_PLAY) +
        `<span>${running ? 'Stop' : 'Run'}</span>`;
      btn.title = running
        ? 'Stop this cell'
        : 'Run this cell (Shift + Enter runs it and moves on)';
      status.textContent =
        running && run?.stopping ? 'Stopping…' : runStatusText(state, run?.ms);
    }

    /** Run one cell the way JupyterLab's own Run command does, without moving on. */
    async function runCell(panel: NotebookPanel, cell: Cell): Promise<void> {
      const current = runs.get(cell);
      if (current?.state === 'running') {
        // Some code (a long sleep, a download) only stops when its current step
        // ends, so say the press was heard.
        current.stopping = true;
        renderRunBar(cell);
        await panel.sessionContext.session?.kernel?.interrupt();
        return;
      }
      const index = panel.content.widgets.indexOf(cell);
      if (index < 0) {
        return;
      }
      app.shell.activateById(panel.id);
      panel.content.activeCellIndex = index;
      panel.content.deselectAll();
      await app.commands.execute('notebook:run-cell');
    }

    function updateRunBar(panel: NotebookPanel, cell: Cell): void {
      let bar = cell.node.querySelector<HTMLElement>(
        ':scope > .jp-course-runbar'
      );
      const wanted = showRunButton && cell.model.type === 'code';
      cell.node.classList.toggle('jp-course-has-run', wanted);
      if (!wanted) {
        bar?.remove();
        return;
      }
      if (bar) {
        return;
      }
      bar = document.createElement('div');
      bar.className = 'jp-course-runbar';
      const btn = document.createElement('button');
      btn.className = 'jp-course-run';
      btn.type = 'button';
      btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        runCell(panel, cell).catch(err =>
          console.error('Course Kit: could not run the cell', err)
        );
      });
      btn.addEventListener('dblclick', ev => ev.stopPropagation());
      const status = document.createElement('span');
      status.className = 'jp-course-run-status';
      status.setAttribute('role', 'status');
      bar.append(btn, status);
      cell.node.appendChild(bar);
      renderRunBar(cell);
    }

    /** Follow one cell's own run state, for accurate timing and for restarts. */
    function watchRun(cell: Cell): void {
      cell.model.stateChanged.connect((_, change) => {
        if (change.name !== 'executionState') {
          return;
        }
        const run = runs.get(cell);
        // JupyterLab types this signal's values as booleans; this one is a word.
        if ((change.newValue as unknown) === 'running') {
          // The cell may have waited behind others; time it from its real start.
          setRun(cell, 'running');
        } else if (run?.state === 'running') {
          // JupyterLab reports the result just after this. If it never does (the
          // kernel was restarted mid-run), the cell did not finish: say stopped.
          window.setTimeout(() => {
            if (!cell.isDisposed && runs.get(cell) === run && run.state === 'running') {
              setRun(cell, 'stopped');
            }
          }, 500);
        }
      });
    }

    // These fire for every way of running a cell: this button, the toolbar,
    // Shift + Enter and Run All. The status therefore always matches.
    NotebookActions.executionScheduled.connect((_, { cell }) => {
      if (cell.model.type === 'code') {
        setRun(cell, 'running');
      }
    });
    NotebookActions.executed.connect((_, { cell, success, error }) => {
      if (cell.model.type === 'code' && !cell.isDisposed) {
        setRun(cell, runOutcome(success, error?.errorName));
      }
    });

    /** Cells still waiting when the kernel restarts or dies will never run. */
    function watchKernel(panel: NotebookPanel): void {
      panel.sessionContext.statusChanged.connect((_, status) => {
        if (
          status === 'restarting' ||
          status === 'autorestarting' ||
          status === 'terminating' ||
          status === 'dead'
        ) {
          for (const cell of panel.content.widgets) {
            if (runs.get(cell)?.state === 'running') {
              setRun(cell, 'stopped');
            }
          }
        }
      });
    }

    /** The "Play lesson" button in the notebook toolbar. */
    function addLessonButton(panel: NotebookPanel): void {
      const node = document.createElement('button');
      node.className = 'jp-course-lesson-btn';
      node.type = 'button';
      const label = (running: boolean) => {
        node.innerHTML =
          (running ? ICON_STOP : ICON_PLAY) +
          `<span>${running ? 'Stop lesson' : 'Play lesson'}</span>`;
        node.title = running
          ? 'Stop narrating the lesson'
          : 'Narrate every cell in order';
      };
      label(false);
      let runId = 0;
      let running = false;

      node.addEventListener('click', async () => {
        if (running) {
          runId++;
          player.stop();
          return;
        }
        const myRun = ++runId;
        running = true;
        label(true);
        try {
          const cells = panel.content.widgets;
          for (let i = 0; i < cells.length; i++) {
            if (myRun !== runId || panel.isDisposed) {
              break;
            }
            const cell = cells[i];
            if (!getMeta(cell)) {
              continue;
            }
            panel.content.activeCellIndex = i;
            cell.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const completed = await player.play(cell, () =>
              resolveSource(panel, cell)
            );
            if (!completed) {
              break;
            }
            await new Promise(r => setTimeout(r, 500));
          }
        } finally {
          running = false;
          label(false);
        }
      });

      panel.toolbar.insertItem(10, 'course-play-lesson', new Widget({ node }));
    }

    tracker.widgetAdded.connect((_, panel) => {
      addLessonButton(panel);
      watchKernel(panel);
      const refresh = () => setTimeout(() => decorate(panel), 0);
      panel.context.ready.then(() => {
        decorate(panel);
        panel.content.model?.cells.changed.connect(refresh);
      });
      panel.content.modelChanged.connect(() => {
        refresh();
        panel.content.model?.cells.changed.connect(refresh);
      });
      panel.disposed.connect(() => {
        const current = player.current;
        if (current && panel.content.widgets.includes(current)) {
          player.stop();
        }
      });
    });

    // ----- Authoring commands (right-click a cell) -----
    const activeMeta = (): ICourseMeta =>
      (tracker.activeCell?.model.getMetadata(META_KEY) as ICourseMeta) || {};

    app.commands.addCommand('course-kit:attach-audio', {
      label: 'Narration: Attach Audio File…',
      isEnabled: () => !!tracker.activeCell,
      execute: async () => {
        const cell = tracker.activeCell;
        if (!cell) {
          return;
        }
        const result = await InputDialog.getText({
          title: 'Attach audio to this cell',
          label: 'Audio file path (relative to this notebook, e.g. audio/intro.mp3) or a URL',
          text: activeMeta().audio ?? '',
          placeholder: 'audio/intro.mp3'
        });
        if (result.button.accept && result.value?.trim()) {
          const meta = { ...activeMeta(), audio: result.value.trim() };
          cell.model.setMetadata(META_KEY, meta);
        }
      }
    });

    app.commands.addCommand('course-kit:set-narration', {
      label: 'Narration: Read Aloud Text…',
      isEnabled: () => !!tracker.activeCell,
      execute: async () => {
        const cell = tracker.activeCell;
        if (!cell) {
          return;
        }
        const current = activeMeta().narration;
        const result = await InputDialog.getText({
          title: 'Read-aloud narration',
          label: "Text to read aloud. Leave empty to read the cell's own text.",
          text: typeof current === 'string' ? current : ''
        });
        if (result.button.accept) {
          const meta: ICourseMeta = { ...activeMeta() };
          delete meta.audio;
          meta.narration = result.value?.trim() ? result.value.trim() : true;
          cell.model.setMetadata(META_KEY, meta);
        }
      }
    });

    app.commands.addCommand('course-kit:remove-audio', {
      label: 'Narration: Remove',
      isEnabled: () => !!tracker.activeCell && !!getMeta(tracker.activeCell),
      execute: () => {
        tracker.activeCell?.model.deleteMetadata(META_KEY);
      }
    });
  }
};

/**
 * Branding: replaces the top-left logo and the browser tab title.
 *
 * Turned on only when the page config sets one of these (a distribution ships them in
 * etc/jupyter/labconfig/page_config.json; JupyterLite reads them from jupyter-lite.json):
 *   "courseKitBrandName": "Course Lab"
 *   "courseKitLogo": "data:image/svg+xml,..."   (any image URL)
 * With neither set, the stock look is left alone.
 */
const branding: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:branding',
  description: 'Replaces the logo and tab title with your own brand.',
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    const name = PageConfig.getOption('courseKitBrandName');
    const logo = PageConfig.getOption('courseKitLogo');
    if (!name && !logo) {
      return;
    }

    // Loading screen: JupyterLab shows an orange planet with three moons while it
    // starts. Keep the animation, but put the brand logo in the middle and use the
    // Course Kit colours. This runs before any theme has loaded, so the colours
    // are written out here instead of read from theme variables.
    if (logo) {
      const safeLogo = logo.replace(/["\\\n\r]/g, c => encodeURIComponent(c));
      const style = document.createElement('style');
      style.id = 'ck-splash-brand';
      style.textContent =
        `#jupyterlab-splash #main-logo { background: url("${safeLogo}") center / 84px no-repeat; }` +
        '#jupyterlab-splash #main-logo > svg { opacity: 0; }' +
        '#jupyterlab-splash.light { background-color: #eceef5; }' +
        '#jupyterlab-splash.dark { background-color: #0a0d16; }' +
        '#jupyterlab-splash#jupyterlab-splash #galaxy .planet { background-color: #818cf8; }';
      document.head.appendChild(style);
    }

    const applyLogo = (): boolean => {
      const host = document.getElementById('jp-MainLogo');
      if (!host || !logo) {
        return !!host;
      }
      const img = document.createElement('img');
      img.src = logo;
      img.alt = name || 'Logo';
      img.className = 'ck-brand-logo';
      host.replaceChildren(img);
      if (name) {
        host.title = name;
      }
      return true;
    };

    const applyTitle = (): void => {
      if (!name) {
        return;
      }
      const next = brandTitle(document.title, name);
      // Assigning the title fires the observer below again; only assign on a
      // real change so a brand name containing "JupyterLab" cannot loop.
      if (next !== document.title) {
        document.title = next;
      }
    };

    void app.restored.then(() => {
      if (!applyLogo()) {
        // The stock logo may be added a moment later; retry briefly.
        let tries = 0;
        const timer = window.setInterval(() => {
          if (applyLogo() || ++tries > 20) {
            window.clearInterval(timer);
          }
        }, 250);
      }
      applyTitle();
      const titleEl = document.querySelector('title');
      if (titleEl) {
        new MutationObserver(applyTitle).observe(titleEl, { childList: true });
      }
    });
  }
};

const ICON_SUN =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></g></svg>';
const ICON_MOON =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1z"/></svg>';

/**
 * Themes: "Course Kit Light" and "Course Kit Dark".
 *
 * Each one loads the matching stock JupyterLab theme and then marks the page with
 * `data-ck-theme="light|dark"`. The rules in style/theme.css and style/chrome.css
 * are scoped to that attribute, so they restyle JupyterLab only while a Course Kit
 * theme is active. Picking a stock theme in Settings → Theme brings the stock look
 * back. New JupyterLab variables keep their stock values until overridden here.
 */
const themes: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:themes',
  description: 'Adds the Course Kit light and dark themes.',
  autoStart: true,
  requires: [IThemeManager],
  activate: (_app: JupyterFrontEnd, manager: IThemeManager) => {
    const brand = PageConfig.getOption('courseKitBrandName') || 'Course Kit';
    const register = (name: string, mode: 'light' | 'dark'): void => {
      manager.register({
        name,
        displayName: `${brand} ${mode === 'light' ? 'Light' : 'Dark'}`,
        isLight: mode === 'light',
        themeScrollbars: mode === 'dark',
        load: async () => {
          await manager.loadCSS(
            `@jupyterlab/theme-${mode}-extension/index.css`
          );
          document.documentElement.dataset.ckTheme = mode;
        },
        unload: async () => {
          delete document.documentElement.dataset.ckTheme;
        }
      });
    };
    register(LIGHT_THEME, 'light');
    register(DARK_THEME, 'dark');
  }
};

/** Wraps outline shapes in the markup JupyterLab's icon colours expect. */
const outline = (shapes: string, selectable = true): string =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" viewBox="0 0 24 24" fill="none">' +
  `<g class="jp-icon3${selectable ? ' jp-icon-selectable' : ''}" stroke="#616161" ` +
  'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  shapes +
  '</g></svg>';

/**
 * Icons: replaces the notebook icon and the sidebar icons with the Course Kit set.
 * JupyterLab draws every use of an icon from the same object, so swapping the
 * artwork here changes it in the file list, the tabs, the launcher and the sidebars.
 */
const icons: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:icons',
  description: 'Replaces the notebook and sidebar icons.',
  autoStart: true,
  activate: () => {
    notebookIcon.svgstr =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" viewBox="0 0 24 24">' +
      '<path class="jp-notebook-icon-color jp-icon-selectable" fill="#4f46e5" fill-rule="evenodd" ' +
      'd="M6.5 2h11A3.5 3.5 0 0 1 21 5.5v13a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 18.5v-13A3.5 3.5 0 0 1 6.5 2Z' +
      'M7.5 7v2h9V7ZM7.5 11v2h9v-2ZM7.5 15v2h5.5v-2Z"/></svg>';
    folderIcon.svgstr = outline(
      '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6a2 2 0 0 1 1.5.7l1 1.1a2 2 0 0 0 1.5.7h5.4A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17Z"/>'
    );
    runningIcon.svgstr = outline(
      '<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
      false
    );
    tocIcon.svgstr = outline(
      '<path d="M9 6h11M9 12h11M9 18h11"/><path stroke-width="2.6" d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'
    );
    buildIcon.svgstr = outline(
      '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
      false
    );
    extensionIcon.svgstr = outline(
      '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/><path d="M16.5 4.5v6M13.5 7.5h6"/>',
      false
    );
    bugIcon.svgstr = outline(
      '<rect x="8" y="8" width="8" height="12" rx="4"/><path d="M9.5 8a2.5 2.5 0 0 1 5 0M9.3 4.5l1.2 1.5M14.7 4.5l-1.2 1.5M12 12v8M4 13h4M16 13h4M5 8.5l3 1.5M19 8.5l-3 1.5M5 19l3-2M19 19l-3-2"/>'
    );
  }
};

/** A sun / moon button in the top bar that switches between light and dark. */
const themeToggle: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:theme-toggle',
  description: 'One-click light / dark mode switch in the top bar.',
  autoStart: true,
  requires: [IThemeManager],
  activate: (app: JupyterFrontEnd, themes: IThemeManager) => {
    const host = new Widget();
    host.id = 'ck-theme-toggle';
    host.addClass('ck-theme-toggle');
    const btn = document.createElement('button');
    btn.type = 'button';
    host.node.appendChild(btn);

    const isDark = () =>
      !!themes.theme && !themes.isLight(themes.theme);

    const render = () => {
      const dark = isDark();
      // Show what a click will switch to.
      btn.innerHTML = dark ? ICON_SUN : ICON_MOON;
      btn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', btn.title);
    };

    btn.addEventListener('click', async () => {
      const target = oppositeTheme(themes.theme, isDark());
      // With "Synchronize with system" on, JupyterLab ignores the chosen theme and
      // follows the OS, so a manual switch must turn that mode off first.
      const ADAPTIVE = 'apputils:adaptive-theme';
      if (
        app.commands.hasCommand(ADAPTIVE) &&
        app.commands.isToggled(ADAPTIVE)
      ) {
        await app.commands.execute(ADAPTIVE);
      }
      await themes.setTheme(target);
    });
    themes.themeChanged.connect(render);
    render();

    app.shell.add(host, 'top', { rank: 900 });
  }
};

export default [plugin, branding, themes, icons, themeToggle];
