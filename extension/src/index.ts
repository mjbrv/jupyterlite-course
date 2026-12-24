/**
 * Course Kit for JupyterLab / JupyterLite
 *
 * - A ▶ play button on every cell that has narration attached.
 * - Narration comes from cell metadata:
 *     "course": { "audio": "audio/intro.mp3" }      -> plays an audio file (path relative to the notebook, or a URL)
 *     "course": { "narration": "Text to read..." }  -> reads the text aloud with the browser's voice
 *     "course": { "narration": true }               -> reads the cell's own text aloud
 * - A "Play lesson" button in the notebook toolbar narrates every cell in order.
 * - A player bar docked under the lesson while narration is in use: previous,
 *   play / pause, next, the current step, progress and speed.
 * - Right-click a cell to attach / change / remove narration (for course authors).
 * - A column beside every cell: a "Run" button on code cells with a plain status
 *   ("Ran in 0.3 s"), a "Render" button on markdown cells being edited, and
 *   under them the cell's narration button.
 * - A lesson progress strip along the top of notebooks marked as lessons with
 *     "metadata": { "course": { "lesson": true } }
 *   showing the current part (from # and ## headings) and how far down the reader is.
 *   Its close button hides it on that open notebook.
 * - A Notebook | Slides switch on notebooks with a `<name>.slides.html`, beside them or in the
 *   course's `slides` folder.
 */
import {
  ILayoutRestorer,
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import {
  Clipboard,
  Dialog,
  IThemeManager,
  IToolbarWidgetRegistry,
  Notification
} from '@jupyterlab/apputils';
import { Cell, CodeCell, MarkdownCell } from '@jupyterlab/cells';
import { PageConfig, PathExt } from '@jupyterlab/coreutils';
import {
  INotebookTracker,
  KernelError,
  NotebookActions,
  NotebookPanel
} from '@jupyterlab/notebook';
import { IDefaultFileBrowser } from '@jupyterlab/filebrowser';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import {
  bugIcon,
  buildIcon,
  extensionIcon,
  folderIcon,
  LabIcon,
  markdownIcon,
  MenuSvg,
  notebookIcon,
  runningIcon,
  tocIcon
} from '@jupyterlab/ui-components';
import type { ReadonlyJSONObject } from '@lumino/coreutils';
import type { ISignal } from '@lumino/signaling';
import { BoxLayout, Menu, MenuBar, PanelLayout, Widget } from '@lumino/widgets';

import {
  formatClock,
  ISection,
  isLesson,
  lessonFraction,
  lessonSections,
  nextSpeed,
  previousStep,
  scrollFraction,
  sectionAt,
  speedLabel,
  stepLabel,
  stepTitle
} from './lesson';
import { sideAction, sideHeight } from './cellside';
import {
  ILessonInfo,
  ILessonProgress,
  IManifestLesson,
  applyChange,
  courseTitle,
  lessonFromNotebook,
  lessonNumber,
  lessonStatus,
  movePaths,
  naturalCompare,
  manifestEntryNumber,
  manifestProblems,
  parseManifest,
  readStore,
  recordVisit,
  searchFolder,
  setDone,
  summarize,
  withManifest
} from './course';
import { ICourseActions, ICourseView, renderHome, renderPanel } from './coursenav';
import { LessonProgress } from './lessonprogress';
import { isMarkdownPath, redirectCommand } from './mdpreview';
import { splitIntoChunks, toSpeakableText } from './narration';
import { IPlayerBarView, PlayerBar } from './playerbar';
import { RunState, runOutcome, runStatusText, wasSkipped } from './runstatus';
import {
  errorLine,
  explainError,
  formatInline,
  hasCopyableText,
  IErrorOutput,
  IOutputLike,
  outputsText
} from './errorhelp';
import {
  COURSE_THEMES,
  ThemeIcon,
  findCourseTheme,
  themeButtonIcon
} from './themenames';
import { brandTitle } from './title';
import {
  fetchUpdateStatus,
  LAST_ANNOUNCED_KEY,
  shouldAnnounce,
  updateNotice
} from './updates';
import { buildCommandBar, SearchBox } from './commandbar';
import { CMD_SIDEBAR_LABELS, sidebarLabels } from './sidebar';
import { lessonEnd, renderLessonEnd } from './lessonend';
import { CMD_SLIDES, slideMode } from './slidemode';
import { askGee, CMD_ASK_GEE, CMD_GEE_FIX } from './gee';
import { aboutText, CMD_OPEN_FOLDER, DESKTOP_COMMANDS, DesktopAction, desktopAction } from './desktopapp';
import { addPlainStatus, frontWidget, IPlainStatus, notebookToolbar } from './notebookchrome';
import { IStatusBar } from '@jupyterlab/statusbar';
import {
  CheckOutcome,
  doneLabel,
  exerciseKeys,
  feedback,
  hintButtonLabel,
  IExercise,
  IFeedback,
  isSolved,
  moveSolved,
  readExercise,
  readSolved,
  setSolved,
  solutionReady,
  SolvedStore,
  wrapCheck,
  writeExercise
} from './exercise';
import { ExerciseForm } from './exerciseform';
import { askTextPopup, confirmPopup, messagePopup, showPopup } from './popup';
import { crumbs, MODE_KEY, readMode, showMenu, SIMPLE_HIDDEN_PANELS } from './mode';
import { ISearchItem, splitPath } from './search';

const PLUGIN_ID = 'jupyterlab-course-kit:plugin';
/** The "Play lesson" button's name in the notebook toolbar; see schema/plugin.json. */
const LESSON_BUTTON = 'course-play-lesson';
const META_KEY = 'course';
const CMD_HOME = 'course-kit:home';
const CMD_LESSON_DONE = 'course-kit:lesson-done';
const CMD_SHOW_LESSONS = 'course-kit:show-lessons';
const CMD_SIMPLE_MODE = 'course-kit:simple-mode';
const CMD_SEARCH = 'course-kit:search';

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
// The column sits in the row that holds the cell's input, so it can stay in
// view while that row scrolls; a cell not yet drawn has no such row, and the
// column waits in the cell itself until it does.
const INPUT_ROW_CLASS = 'jp-Cell-inputWrapper';
const RUNBAR_SELECTOR = ':scope > .jp-course-runbar';
const PLAY_SELECTOR = ':scope > .jp-course-play';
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

type PlayState = 'playing' | 'paused' | 'stopped';

/**
 * One player for the whole app: starting narration on one cell stops any other.
 * It plays one cell at a time; moving through a lesson is decided by its caller.
 */
class Player {
  lang = 'en-US';

  private _rate = 1;
  private _audio: HTMLAudioElement | null = null;
  /** The audio file's name, for error messages. */
  private _label = '';
  /** Read-aloud text, in sentence-sized pieces, and the piece being spoken. */
  private _chunks: string[] | null = null;
  private _chunk = 0;
  private _cell: Cell | null = null;
  private _paused = false;
  /** Changes on every play() and stop(), so late callbacks can tell they are stale. */
  private _token = 0;
  /** Changes whenever speech is started or cut off, for the same reason. */
  private _voice = 0;
  private _resolve: ((completed: boolean) => void) | null = null;

  constructor(
    private _onChange: (cell: Cell, state: PlayState) => void,
    private _onProgress: () => void
  ) {}

  /** The cell whose narration is loaded, whether playing or paused. */
  get current(): Cell | null {
    return this._cell;
  }

  get playing(): boolean {
    return !!this._cell && !this._paused;
  }

  get rate(): number {
    return this._rate;
  }

  /** Narration speed, for audio files and read-aloud alike. */
  set rate(value: number) {
    if (value === this._rate) {
      return;
    }
    this._rate = value;
    if (this._audio) {
      this._audio.playbackRate = value;
    }
    if (this._chunks && this.playing) {
      // A sentence keeps the speed it started with, so start it again.
      this._hush();
      this._speak(this._chunk, this._token);
    }
  }

  /** How much of the current cell has been heard. */
  get progress(): { fraction: number; elapsed?: number; duration?: number } {
    const audio = this._audio;
    if (audio) {
      const duration = audio.duration;
      if (Number.isFinite(duration) && duration > 0) {
        return {
          fraction: audio.currentTime / duration,
          elapsed: audio.currentTime,
          duration
        };
      }
      return { fraction: 0 };
    }
    if (this._chunks && this._chunks.length) {
      return { fraction: this._chunk / this._chunks.length };
    }
    return { fraction: 0 };
  }

  /** True once the listener is properly into the cell, not just at its start. */
  get heardSome(): boolean {
    return this._audio ? this._audio.currentTime > 3 : this._chunk > 0;
  }

  /** Play narration for a cell from its start. Resolves true if it finished, false if stopped. */
  play(cell: Cell, getSource: () => Promise<ISource>): Promise<boolean> {
    this.stop();
    const token = ++this._token;
    this._cell = cell;
    this._onChange(cell, 'playing');

    return new Promise<boolean>(resolve => {
      this._resolve = resolve;
      getSource()
        .then(source => {
          if (token !== this._token) {
            return;
          }
          if (source.url) {
            const audio = new Audio(source.url);
            this._audio = audio;
            audio.playbackRate = this._rate;
            audio.onended = () => {
              if (token === this._token) {
                this._finish(true);
              }
            };
            audio.onerror = () =>
              this._fail(token, `Could not play the audio file "${source.label}".`);
            audio.ontimeupdate = audio.ondurationchange = () => {
              if (token === this._token) {
                this._onProgress();
              }
            };
            this._label = source.label;
            if (!this._paused) {
              this._startAudio(token);
            }
          } else if (source.text) {
            if (!('speechSynthesis' in window)) {
              this._fail(token, 'This browser does not support read-aloud narration.');
              return;
            }
            this._chunks = splitIntoChunks(source.text);
            this._chunk = 0;
            window.speechSynthesis.cancel();
            if (!this._paused) {
              this._speak(0, token);
            }
          } else {
            this._finish(true);
          }
        })
        .catch((err: Error) => this._fail(token, err?.message ?? String(err)));
    });
  }

  /** Hold the narration where it is. Read-aloud resumes from the current sentence. */
  pause(): void {
    const cell = this._cell;
    if (!cell || this._paused) {
      return;
    }
    this._paused = true;
    this._audio?.pause();
    if (this._chunks) {
      this._hush();
    }
    this._onChange(cell, 'paused');
  }

  resume(): void {
    const cell = this._cell;
    if (!cell || !this._paused) {
      return;
    }
    this._paused = false;
    if (this._audio) {
      this._startAudio(this._token);
    } else if (this._chunks) {
      this._speak(this._chunk, this._token);
    }
    this._onChange(cell, 'playing');
  }

  stop(): void {
    this._finish(false);
  }

  private _startAudio(token: number): void {
    this._audio?.play().catch((err: Error) => {
      if (err && err.name === 'AbortError') {
        return;
      }
      this._fail(token, `Could not play "${this._label}": ${err?.message ?? err}`);
    });
  }

  /** Cut off the sentence being spoken, without ending the narration. */
  private _hush(): void {
    this._voice++;
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  /** Speak piece `i` of the text, then the ones after it. */
  private _speak(i: number, token: number): void {
    const chunks = this._chunks;
    if (!chunks || token !== this._token) {
      return;
    }
    if (i >= chunks.length) {
      this._finish(true);
      return;
    }
    const voiceId = ++this._voice;
    this._chunk = i;
    this._onProgress();
    const u = new SpeechSynthesisUtterance(chunks[i]);
    u.rate = this._rate;
    u.lang = this.lang;
    const voice = pickVoice(this.lang);
    if (voice) {
      u.voice = voice;
    }
    u.onend = () => {
      if (voiceId === this._voice) {
        this._speak(i + 1, token);
      }
    };
    u.onerror = (e: SpeechSynthesisErrorEvent) => {
      if (
        voiceId !== this._voice ||
        e.error === 'interrupted' ||
        e.error === 'canceled'
      ) {
        return;
      }
      this._fail(token, `Read-aloud failed: ${e.error}`);
    };
    window.speechSynthesis.speak(u);
  }

  private _fail(token: number, message: string): void {
    if (token !== this._token) {
      return;
    }
    Notification.error(message, { autoClose: 6000 });
    this.stop();
  }

  private _finish(completed: boolean): void {
    this._token++;
    this._voice++;
    if (this._audio) {
      const audio = this._audio;
      this._audio = null;
      audio.onended = null;
      audio.onerror = null;
      audio.ontimeupdate = null;
      audio.ondurationchange = null;
      audio.pause();
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this._chunks = null;
    this._chunk = 0;
    this._paused = false;
    const cell = this._cell;
    this._cell = null;
    if (cell) {
      this._onChange(cell, 'stopped');
    }
    const resolve = this._resolve;
    this._resolve = null;
    if (resolve) {
      resolve(completed);
    }
  }
}

/**
 * The first cell whose bottom is below the top of the view. Cells are in
 * page order, so a binary search finds it; a cell that is not on the page
 * (windowed out) has no size, and then every cell is checked in turn.
 */
function topCellIndex(panel: NotebookPanel): number {
  const top = panel.content.outerNode.getBoundingClientRect().top + 24;
  const cells = panel.content.widgets;
  let lo = 0;
  let hi = cells.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const rect = cells[mid].node.getBoundingClientRect();
    if (rect.height === 0) {
      found = cells.findIndex(cell => {
        const r = cell.node.getBoundingClientRect();
        return r.height > 0 && r.bottom > top;
      });
      break;
    }
    if (rect.bottom > top) {
      found = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return found >= 0 ? found : Math.max(0, panel.content.activeCellIndex);
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'Per-cell narration (audio files or read-aloud) for course notebooks.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [ISettingRegistry, IToolbarWidgetRegistry],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    settings: ISettingRegistry | null,
    toolbarRegistry: IToolbarWidgetRegistry | null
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
      /** The cell's line an error happened on, when the traceback says. */
      line?: number | null;
    }
    const runs = new WeakMap<Cell, IRun>();
    let showRunButton = true;

    // ----- Narration session (see "Lesson steps and the player bar" below) -----
    /** The step the listener is on. It outlives a pause and the gap between steps. */
    interface ISession {
      panel: NotebookPanel;
      cell: Cell;
      /** Carry on to the following steps when this one ends. */
      continuous: boolean;
      /** This step was heard to its end. */
      ended: boolean;
      /** In the short gap before the next step starts. */
      advancing: boolean;
    }
    let session: ISession | null = null;
    /** Changes whenever the session is redirected, so a finished step can tell. */
    let seq = 0;
    let showPlayerBar = true;
    let showLessonProgress = true;
    let courseSettings: ISettingRegistry.ISettings | null = null;
    const bars = new Map<NotebookPanel, { bar: PlayerBar; widget: Widget }>();
    const lessonButtons = new Map<
      NotebookPanel,
      { widget: Widget; label: (running: boolean) => void }
    >();
    let currentMark: Cell | null = null;

    const player = new Player(
      (cell, state) => {
        const playing = state === 'playing';
        cell.node.classList.toggle('jp-course-playing', playing);
        const btn = findSide(cell)?.querySelector<HTMLButtonElement>(PLAY_SELECTOR);
        if (btn) {
          btn.innerHTML = playing ? ICON_STOP : ICON_PLAY;
          btn.title = playing ? 'Stop narration' : 'Play narration';
          btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
        }
        render();
      },
      () => {
        if (session) {
          renderBar(session.panel);
        }
      }
    );

    if (settings) {
      settings
        .load(PLUGIN_ID)
        .then(s => {
          courseSettings = s;
          const apply = () => {
            player.rate = (s.get('voiceRate').composite as number) ?? 1;
            player.lang = (s.get('voiceLang').composite as string) || 'en-US';
            const show = s.get('cellRunButton').composite !== false;
            if (show !== showRunButton) {
              showRunButton = show;
              tracker.forEach(panel => decorate(panel));
            }
            showPlayerBar = s.get('playerBar').composite !== false;
            showLessonProgress = s.get('lessonProgress').composite !== false;
            tracker.forEach(panel => renderProgress(panel));
            render();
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

    /** The round button on a cell: play just that cell, or stop it. */
    function toggleCell(panel: NotebookPanel, cell: Cell): void {
      if (player.current !== cell) {
        // The listener pressed a button they can see, so the page stays put.
        startStep(panel, cell, false, false);
      } else if (player.playing) {
        seq++;
        session = { panel, cell, continuous: false, ended: false, advancing: false };
        player.stop();
      } else {
        // Paused from the player bar: carry on from where it was.
        player.resume();
      }
    }

    function updateButton(panel: NotebookPanel, cell: Cell): void {
      const meta = getMeta(cell);
      let btn = findSide(cell)?.querySelector<HTMLButtonElement>(PLAY_SELECTOR);
      cell.node.classList.toggle('jp-course-has-audio', !!meta);
      if (!meta) {
        btn?.remove();
        layoutSide(cell);
        if (session?.cell === cell) {
          closeSession();
        } else if (player.current === cell) {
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
          toggleCell(panel, cell);
        });
        btn.addEventListener('dblclick', ev => ev.stopPropagation());
        // Under the Run button, which is always first in the column.
        sideOf(cell).append(btn);
      }
      btn.classList.toggle('jp-course-play-tts', !meta.audio);
      layoutSide(cell);
    }

    // ----- The column beside each cell -----
    // It sits in the space left of the editor: the Run (or Render) button and
    // its status first, then the narration button. It shows while the pointer
    // is on the cell or the cell is selected, and stays at the top of the part
    // of the input that is in view; the cell's own prompt ("[1]:") stays at
    // the bottom of that part. The styles in index.css do both.

    // Each cell's column is kept here and its input row is found among the
    // cell's own parts, never by searching the page: JupyterLab's "full"
    // windowing takes the input row out of a code cell that is out of view,
    // and the column must still be found then to keep its status up to date.
    const sides = new WeakMap<Cell, HTMLElement>();

    function findSide(cell: Cell): HTMLElement | null {
      return sides.get(cell) ?? null;
    }

    function inputRow(cell: Cell): HTMLElement | null {
      // Every kind of cell lays its parts out in a panel.
      const parts = (cell.layout as PanelLayout | null)?.widgets ?? [];
      for (const part of parts) {
        if (part.hasClass(INPUT_ROW_CLASS)) {
          return part.node;
        }
      }
      return null;
    }

    /**
     * Keep the column in the row that holds the cell's input. It goes last
     * there, so JupyterLab's own children keep their places; the styles draw
     * it first.
     */
    function homeSide(cell: Cell, side: HTMLElement): void {
      const home = inputRow(cell) ?? cell.node;
      if (side.parentElement !== home) {
        home.appendChild(side);
      }
    }

    function sideOf(cell: Cell): HTMLElement {
      let side = findSide(cell);
      if (!side) {
        side = document.createElement('div');
        side.className = 'jp-course-side';
        sides.set(cell, side);
      }
      homeSide(cell, side);
      return side;
    }

    /** Make room for the column, or put it away once it is empty. */
    function layoutSide(cell: Cell): void {
      const side = findSide(cell);
      if (side) {
        homeSide(cell, side);
      }
      const bar = side?.querySelector<HTMLElement>(RUNBAR_SELECTOR);
      const status = bar?.querySelector<HTMLElement>('.jp-course-run-status');
      const height = sideHeight({
        action: !!bar,
        status: !!status?.textContent,
        play: !!side?.querySelector(PLAY_SELECTOR)
      });
      cell.node.classList.toggle('jp-course-has-side', height > 0);
      if (height > 0) {
        cell.node.style.setProperty('--course-side-height', `${height}px`);
      } else {
        cell.node.style.removeProperty('--course-side-height');
        side?.remove();
        sides.delete(cell);
      }
    }

    function decorate(panel: NotebookPanel): void {
      // A wider space left of the editor, so a labelled button fits there.
      panel.content.node.classList.toggle('jp-course-side-rail', showRunButton);
      // Marks the notebook for the styles that place each cell's number.
      panel.content.node.classList.add('jp-course-notebook');
      for (const cell of panel.content.widgets) {
        if (!decorated.has(cell)) {
          decorated.add(cell);
          if (cell instanceof MarkdownCell) {
            // Render shows only while the cell is being edited.
            cell.renderedChanged.connect(() => updateRunBar(panel, cell));
          }
          cell.model.metadataChanged.connect(() => {
            updateButton(panel, cell);
            // An exercise added, changed or removed renumbers the others.
            renderExercises(panel);
            // Narration added or removed: the toolbar button may come or go.
            render();
          });
          cell.disposed.connect(() => {
            if (session?.cell === cell) {
              closeSession();
            } else if (player.current === cell) {
              player.stop();
            }
          });
          watchRun(cell);
          if (cell instanceof CodeCell) {
            watchOutputs(cell);
          }
          // A cell far down the notebook is drawn later; its column moves into
          // the input's row once that row exists.
          void cell.ready.then(() => {
            if (!cell.isDisposed) {
              layoutSide(cell);
              renderExercises(panel);
            }
          });
        }
        updateButton(panel, cell);
        updateRunBar(panel, cell);
      }
      renderExercises(panel);
      render();
    }

    // ----- Run button on code cells, Render button on markdown -----
    // The bar holds a labelled Run button and a status. It is a pill with a word
    // on it so it cannot be mistaken for the round narration button. Markdown
    // being edited gets the same pill saying Render, with no status.

    /** Record a new state for a cell and redraw its bar. */
    function setRun(cell: Cell, state: RunState, line: number | null = null): void {
      const run = runs.get(cell) ?? { state: 'idle', started: 0, ms: 0 };
      run.line = state === 'error' ? line : null;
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
      const bar = findSide(cell)?.querySelector<HTMLElement>(RUNBAR_SELECTOR);
      // A running cell keeps its Stop button in view without the pointer on it.
      cell.node.classList.toggle(
        'jp-course-running',
        bar?.dataset.kind === 'run' && runs.get(cell)?.state === 'running'
      );
      if (!bar) {
        return;
      }
      if (bar.dataset.kind === 'render') {
        const btn = bar.querySelector<HTMLButtonElement>('.jp-course-run')!;
        btn.innerHTML = ICON_PLAY + '<span>Render</span>';
        btn.title = 'Show this cell as formatted text (Ctrl + Enter)';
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
        running && run?.stopping ? 'Stopping…' : runStatusText(state, run?.ms, run?.line);
      // The column is narrow; the whole status shows on hover.
      status.title =
        state === 'skipped'
          ? 'Not run: a cell above stopped with an error. Fix it, then run again.'
          : status.textContent;
      // The status line comes and goes, and the prompt below moves with it.
      layoutSide(cell);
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
      let bar = findSide(cell)?.querySelector<HTMLElement>(RUNBAR_SELECTOR) ?? null;
      const kind = sideAction(
        cell.model.type,
        cell instanceof MarkdownCell ? cell.rendered : true,
        showRunButton
      );
      if (bar && bar.dataset.kind !== kind) {
        bar.remove();
        bar = null;
      }
      if (!kind || bar) {
        if (!kind) {
          cell.node.classList.remove('jp-course-running');
        }
        layoutSide(cell);
        return;
      }
      bar = document.createElement('div');
      bar.className = 'jp-course-runbar';
      bar.dataset.kind = kind;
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
      bar.append(btn);
      if (kind === 'run') {
        const status = document.createElement('span');
        status.className = 'jp-course-run-status';
        status.setAttribute('role', 'status');
        bar.append(status);
      }
      // First in the column, above the narration button.
      sideOf(cell).prepend(bar);
      renderRunBar(cell);
      layoutSide(cell);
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
        if (wasSkipped(success, error, error instanceof KernelError)) {
          setRun(cell, 'skipped');
          return;
        }
        setRun(cell, runOutcome(success, error?.errorName), errorLine(error?.traceback ?? []));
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

    // ----- Friendlier errors and the Copy button on outputs -----
    // An error output gets a short explanation on top, and its traceback is
    // folded away behind "Show full error". The output wrapper of a code cell
    // gets a Copy button for everything the cell printed. Both are drawn into
    // JupyterLab's own output nodes, so they are checked again whenever the
    // outputs change: a redrawn output loses them.

    const pendingOutputs = new Set<CodeCell>();
    const copyButtons = new WeakMap<CodeCell, HTMLButtonElement>();

    function watchOutputs(cell: CodeCell): void {
      cell.model.outputs.changed.connect(() => scheduleOutputs(cell));
      void cell.ready.then(() => {
        if (cell.isDisposed) {
          return;
        }
        // Also when "Show more outputs" draws the ones past JupyterLab's limit.
        cell.outputArea.outputLengthChanged.connect(() => scheduleOutputs(cell));
        scheduleOutputs(cell);
      });
    }

    /** Streamed output changes many times a second; draw once per frame. */
    function scheduleOutputs(cell: CodeCell): void {
      if (pendingOutputs.has(cell)) {
        return;
      }
      pendingOutputs.add(cell);
      requestAnimationFrame(() => {
        pendingOutputs.delete(cell);
        if (!cell.isDisposed) {
          decorateOutputs(cell);
        }
      });
    }

    function decorateOutputs(cell: CodeCell): void {
      const outputs = cell.model.outputs;
      const children = cell.outputArea.widgets;
      let copyable = false;
      for (let i = 0; i < outputs.length; i++) {
        const out = outputs.get(i);
        if (hasCopyableText(out.type, Object.keys(out.data))) {
          copyable = true;
        }
        if (out.type !== 'error') {
          continue;
        }
        // The first children match the outputs one to one. Past JupyterLab's
        // limit of outputs shown there are no more (a "show more" marker
        // instead), and an input() box can follow them: the mime type check
        // makes sure this child really shows an error.
        const host = children[i]?.node.querySelector<HTMLElement>(
          ':scope > .jp-OutputArea-output'
        );
        if (
          host &&
          host.dataset.mimeType === 'application/vnd.jupyter.stderr' &&
          !host.querySelector(':scope > .kg-err')
        ) {
          const box = errorBox(host, out.toJSON() as unknown as IErrorOutput, cell.model.id);
          host.prepend(box);
          // JupyterLab redraws an output in place (for one, when a reopened
          // notebook is trusted), which empties the node; put the box back.
          new MutationObserver(() => {
            if (box.parentElement !== host) {
              host.prepend(box);
            }
          }).observe(host, { childList: true });
        }
      }
      updateCopyButton(cell, copyable);
    }

    function errorBox(host: HTMLElement, err: IErrorOutput, cellId: string): HTMLElement {
      const ename = err.ename || 'Error';
      const help = explainError(ename, err.evalue ?? '');
      const line = errorLine(err.traceback ?? []);
      const stopped = ename === 'KeyboardInterrupt';
      const box = document.createElement('div');
      box.className = 'kg-err';
      box.classList.toggle('kg-err-stopped', stopped);
      const head = document.createElement('div');
      head.className = 'kg-err-head';
      head.innerHTML =
        `<span class="kg-err-icon" aria-hidden="true">${stopped ? '\u25A0' : '!'}</span>` +
        `<span class="kg-err-name">${formatInline(stopped ? 'Stopped' : ename)}</span>` +
        (line && !stopped ? `<span class="kg-err-line">on line ${line}</span>` : '');
      box.append(head);
      const summary = document.createElement('p');
      summary.className = 'kg-err-summary';
      summary.innerHTML = formatInline(help.summary);
      box.append(summary);
      if (help.hint) {
        const hint = document.createElement('p');
        hint.className = 'kg-err-hint';
        hint.innerHTML = formatInline(help.hint);
        box.append(hint);
      }
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'kg-err-toggle';
      const setOpen = (open: boolean) => {
        host.classList.toggle('kg-err-folded', !open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        const what = stopped ? 'details' : 'full error';
        toggle.textContent = open ? `Hide ${what}` : `Show ${what}`;
      };
      toggle.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(host.classList.contains('kg-err-folded'));
      });
      toggle.addEventListener('dblclick', ev => ev.stopPropagation());
      const actions = document.createElement('div');
      actions.className = 'kg-err-actions';
      actions.append(toggle);
      if (!stopped) {
        // Shows only where Ask Gee is set up (style/gee.css, keyed to data-kg-gee).
        const ask = document.createElement('button');
        ask.type = 'button';
        ask.className = 'kg-err-ask';
        ask.textContent = 'Ask Gee to help';
        ask.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          if (app.commands.hasCommand(CMD_GEE_FIX)) {
            void app.commands.execute(CMD_GEE_FIX, { cellId });
          }
        });
        ask.addEventListener('dblclick', ev => ev.stopPropagation());
        actions.append(ask);
      }
      box.append(actions);
      setOpen(false);
      return box;
    }

    function outputWrapper(cell: CodeCell): HTMLElement | null {
      const parts = (cell.layout as PanelLayout | null)?.widgets ?? [];
      for (const part of parts) {
        if (part.hasClass('jp-Cell-outputWrapper')) {
          return part.node;
        }
      }
      return null;
    }

    function updateCopyButton(cell: CodeCell, show: boolean): void {
      let btn = copyButtons.get(cell);
      if (!show) {
        btn?.remove();
        return;
      }
      if (!btn) {
        const button = document.createElement('button');
        btn = button;
        btn.type = 'button';
        btn.className = 'kg-copy-output';
        btn.title = 'Copy everything this cell printed';
        btn.setAttribute('aria-label', 'Copy output');
        btn.textContent = 'Copy';
        let reset = 0;
        btn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const outputs = cell.model.outputs.toJSON() as unknown as IOutputLike[];
          Clipboard.copyToSystem(outputsText(outputs));
          button.textContent = 'Copied';
          button.classList.add('kg-copied');
          window.clearTimeout(reset);
          reset = window.setTimeout(() => {
            button.textContent = 'Copy';
            button.classList.remove('kg-copied');
          }, 1500);
        });
        btn.addEventListener('dblclick', ev => ev.stopPropagation());
        copyButtons.set(cell, btn);
      }
      const wrapper = outputWrapper(cell);
      if (wrapper && btn.parentElement !== wrapper) {
        wrapper.append(btn);
      }
    }

    // ----- Exercise cells -----
    // A code cell set up as a "Try it" task (see exercise.ts). Above the
    // editor: the task and where it stands. Under it: Check answer, the hints,
    // the solution (after two tries) and Reset, with the feedback. Both parts
    // are widgets of the cell's own layout, around its input row.

    interface IExerciseState {
      tries: number;
      hints: number;
      checking: boolean;
      showSolution: boolean;
      feedback: IFeedback | null;
    }
    interface IExerciseParts {
      head: Widget;
      foot: Widget;
    }
    const exerciseStates = new WeakMap<Cell, IExerciseState>();
    const exerciseParts = new WeakMap<Cell, IExerciseParts>();
    /** Each exercise's key in the solved record, from the last drawing. */
    const exerciseKeyOf = new WeakMap<Cell, string>();
    const solvedKey = (): string => `koolgee:exercises:${courseKey()}`;
    let solved: SolvedStore = readSolved(loadJSON(solvedKey()));

    function saveSolved(): void {
      try {
        window.localStorage.setItem(solvedKey(), JSON.stringify(solved));
      } catch {
        // Storage full or blocked: the exercise still shows as solved until reload.
      }
    }

    // Another tab of the same course solved one: show it here too.
    window.addEventListener('storage', ev => {
      if (ev.key === solvedKey()) {
        solved = readSolved(loadJSON(solvedKey()));
        tracker.forEach(panel => renderExercises(panel));
      }
    });

    function exerciseOf(cell: Cell): IExercise | null {
      return cell.model.type === 'code' ? readExercise(cell.model.getMetadata(META_KEY)) : null;
    }

    function exerciseState(cell: Cell): IExerciseState {
      let st = exerciseStates.get(cell);
      if (!st) {
        st = { tries: 0, hints: 0, checking: false, showSolution: false, feedback: null };
        exerciseStates.set(cell, st);
      }
      return st;
    }

    const escapeHtml = (text: string): string =>
      text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    /** Task and hint text: `code` as code, line breaks kept. */
    const richText = (text: string): string => formatInline(text).replace(/\n/g, '<br>');

    function removeExerciseParts(cell: Cell): void {
      const parts = exerciseParts.get(cell);
      if (parts) {
        parts.head.dispose();
        parts.foot.dispose();
        exerciseParts.delete(cell);
      }
      cell.node.classList.remove('kg-ex-cell', 'kg-ex-solved');
    }

    /** The head and foot of an exercise, made once and put around the input. */
    function partsOf(panel: NotebookPanel, cell: Cell): IExerciseParts | null {
      const layout = cell.layout as PanelLayout | null;
      const parts = layout?.widgets ?? [];
      const input = parts.findIndex(w => w.hasClass(INPUT_ROW_CLASS));
      if (!layout || input < 0) {
        // Not drawn yet; decorate draws it once the cell is ready.
        return null;
      }
      let made = exerciseParts.get(cell);
      if (!made) {
        const head = new Widget();
        head.addClass('kg-ex-head');
        const foot = new Widget();
        foot.addClass('kg-ex-foot');
        foot.node.addEventListener('click', ev => {
          const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
          if (!btn) {
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          exerciseAction(panel, cell, btn.dataset.act ?? '');
        });
        foot.node.addEventListener('dblclick', ev => ev.stopPropagation());
        made = { head, foot };
        exerciseParts.set(cell, made);
      }
      if (layout.widgets.indexOf(made.head) !== input - 1) {
        layout.insertWidget(input, made.head);
      }
      const at = layout.widgets.findIndex(w => w.hasClass(INPUT_ROW_CLASS));
      if (layout.widgets.indexOf(made.foot) !== at + 1) {
        layout.insertWidget(at + 1, made.foot);
      }
      return made;
    }

    /** Draw every exercise in a notebook: their numbers and counts depend on each other. */
    function renderExercises(panel: NotebookPanel): void {
      if (panel.isDisposed) {
        return;
      }
      const path = panel.context.path;
      const cells = panel.content.widgets;
      const exercises: { cell: Cell; ex: IExercise }[] = [];
      for (const cell of cells) {
        const ex = exerciseOf(cell);
        if (ex) {
          exercises.push({ cell, ex });
        } else if (exerciseParts.has(cell) || cell.node.classList.contains('kg-ex-cell')) {
          removeExerciseParts(cell);
        }
      }
      const keys = exerciseKeys(exercises.map(e => e.ex));
      exercises.forEach((e, i) => exerciseKeyOf.set(e.cell, keys[i]));
      const done = keys.filter(key => isSolved(solved, path, key)).length;
      exercises.forEach(({ cell, ex }, i) => {
        const parts = partsOf(panel, cell);
        if (parts) {
          drawExercise(cell, ex, parts, i + 1, exercises.length, done, path, keys[i]);
        }
      });
    }

    function drawExercise(
      cell: Cell,
      ex: IExercise,
      parts: IExerciseParts,
      number: number,
      total: number,
      done: number,
      path: string,
      key: string
    ): void {
      const st = exerciseState(cell);
      const isDone = isSolved(solved, path, key);
      // The last check in this session says where it stands now; the stored
      // record (progress, kept even if the code breaks later) says it otherwise.
      // A wrong answer counts as a try; a missing kernel or a busy cell does not
      // say anything about the answer, so those leave the status as it was.
      const fb0 = st.feedback;
      const state = st.checking
        ? 'checking'
        : fb0?.solved
          ? 'solved'
          : fb0?.counts
            ? 'notyet'
            : isDone
              ? 'solved'
              : 'new';
      cell.node.classList.add('kg-ex-cell');
      cell.node.classList.toggle('kg-ex-solved', state === 'solved');
      const stateLabel = {
        solved: 'Solved',
        checking: 'Checking…',
        notyet: 'Not yet',
        new: 'Not tried yet'
      }[state];
      parts.head.node.innerHTML =
        '<div class="kg-ex-bar">' +
        '<span class="kg-ex-badge"><span aria-hidden="true">\u270E</span> Try it</span>' +
        `<span class="kg-ex-count">Exercise ${number} of ${total}</span>` +
        `<span class="kg-ex-status" data-state="${state}">${stateLabel}</span>` +
        (total > 1 ? `<span class="kg-ex-done">${doneLabel(done, total)}</span>` : '') +
        '</div>' +
        (ex.task ? `<p class="kg-ex-task">${richText(ex.task)}</p>` : '');

      const hintLabel = hintButtonLabel(st.hints, ex.hints.length);
      const offerSolution = solutionReady(ex, st.tries, isDone) && !st.showSolution;
      let html =
        '<div class="kg-ex-actions">' +
        `<button type="button" class="kg-ex-btn kg-ex-primary" data-act="check"${st.checking ? ' disabled' : ''}>` +
        (st.checking ? 'Checking…' : 'Check answer') +
        '</button>' +
        (hintLabel ? `<button type="button" class="kg-ex-btn" data-act="hint">${hintLabel}</button>` : '') +
        (offerSolution
          ? '<button type="button" class="kg-ex-btn" data-act="solution">Show solution</button>'
          : '') +
        '<span class="kg-ex-spacer"></span>' +
        (ex.starter !== null
          ? '<button type="button" class="kg-ex-btn kg-ex-quiet" data-act="reset" title="Put the starting code back">Reset</button>'
          : '') +
        '</div>';
      for (let i = 0; i < Math.min(st.hints, ex.hints.length); i++) {
        html +=
          '<div class="kg-ex-note kg-ex-hint">' +
          `<span class="kg-ex-note-label">Hint${ex.hints.length > 1 ? ` ${i + 1}` : ''}</span>` +
          `<span>${richText(ex.hints[i])}</span></div>`;
      }
      const fb = st.feedback;
      if (fb && !st.checking) {
        html +=
          `<div class="kg-ex-note kg-ex-feedback" data-solved="${fb.solved}" role="status">` +
          `<span class="kg-ex-note-label">${fb.solved ? '\u2713 Solved' : 'Not yet'}</span>` +
          `<span>${richText(fb.message)}</span></div>`;
      }
      if (st.showSolution && ex.solution.trim()) {
        html +=
          '<div class="kg-ex-solution">' +
          '<div class="kg-ex-solution-head"><span>Solution</span>' +
          '<button type="button" class="kg-ex-btn kg-ex-quiet" data-act="copy-solution">Copy</button></div>' +
          `<pre>${escapeHtml(ex.solution)}</pre></div>`;
      }
      // Redrawing replaces the buttons; keep the keyboard on the one in use, or
      // on Check answer when that one is gone (the last hint, the solution).
      const active = document.activeElement as HTMLElement | null;
      const had = parts.foot.node.contains(active) ? (active?.dataset.act ?? 'check') : null;
      parts.foot.node.innerHTML = html;
      if (had) {
        const next =
          parts.foot.node.querySelector<HTMLButtonElement>(`button[data-act="${had}"]`) ??
          parts.foot.node.querySelector<HTMLButtonElement>('button[data-act="check"]');
        next?.focus();
      }
    }

    function exerciseAction(panel: NotebookPanel, cell: Cell, act: string): void {
      const ex = exerciseOf(cell);
      if (!ex) {
        return;
      }
      const st = exerciseState(cell);
      switch (act) {
        case 'check':
          void checkExercise(panel, cell, ex);
          return;
        case 'hint':
          st.hints = Math.min(st.hints + 1, ex.hints.length);
          break;
        case 'solution':
          st.showSolution = true;
          break;
        case 'copy-solution':
          Clipboard.copyToSystem(ex.solution);
          Notification.info('Solution copied', { autoClose: 2000 });
          return;
        case 'reset':
          void resetExercise(panel, cell, ex);
          return;
      }
      renderExercises(panel);
    }

    /** Run the learner's code the usual way, then the check, quietly, in the same kernel. */
    async function checkExercise(panel: NotebookPanel, cell: Cell, ex: IExercise): Promise<void> {
      const st = exerciseState(cell);
      if (st.checking) {
        return;
      }
      if (runs.get(cell)?.state === 'running') {
        st.feedback = feedback({ kind: 'busy' });
        renderExercises(panel);
        return;
      }
      const index = panel.content.widgets.indexOf(cell);
      if (index < 0) {
        return;
      }
      st.checking = true;
      st.feedback = null;
      renderExercises(panel);
      let outcome: CheckOutcome;
      try {
        panel.content.activeCellIndex = index;
        panel.content.deselectAll();
        const ran = await NotebookActions.run(panel.content, panel.sessionContext);
        const kernel = panel.sessionContext.session?.kernel;
        const language = kernel
          ? ((await kernel.info).language_info?.name ?? '').toLowerCase()
          : '';
        if (!kernel) {
          outcome = { kind: 'no-kernel' };
        } else if (language && !language.includes('python')) {
          outcome = { kind: 'not-python', language: language };
        } else if (!ran) {
          const stopped = runs.get(cell)?.state === 'stopped';
          outcome = stopped
            ? { kind: 'fail', ename: 'KeyboardInterrupt', evalue: '' }
            : { kind: 'code-error' };
        } else {
          const reply = await kernel.requestExecute({
            code: wrapCheck(ex.check),
            silent: true,
            store_history: false,
            allow_stdin: false
          }).done;
          const content = reply.content as { status: string; ename?: string; evalue?: string };
          outcome =
            content.status === 'ok'
              ? { kind: 'pass' }
              : content.status === 'error'
                ? { kind: 'fail', ename: content.ename ?? 'Error', evalue: content.evalue ?? '' }
                : { kind: 'fail', ename: 'KeyboardInterrupt', evalue: '' };
        }
      } catch (err) {
        console.error('koolGee: the exercise check could not run', err);
        outcome = { kind: 'fail', ename: 'Error', evalue: String((err as Error)?.message ?? err) };
      } finally {
        st.checking = false;
      }
      if (cell.isDisposed) {
        return;
      }
      const fb = feedback(outcome);
      st.feedback = fb;
      if (fb.counts) {
        st.tries++;
      }
      const key = exerciseKeyOf.get(cell);
      if (fb.solved && key) {
        solved = setSolved(solved, panel.context.path, key, true);
        saveSolved();
      }
      renderExercises(panel);
    }

    async function resetExercise(panel: NotebookPanel, cell: Cell, ex: IExercise): Promise<void> {
      const starter = ex.starter;
      if (starter === null) {
        return;
      }
      const source = cell.model.sharedModel.getSource();
      if (source !== starter) {
        const sure = await confirmPopup({
          title: 'Start this exercise over?',
          body: 'Your code in this cell is replaced by the starting code, and the exercise is no longer marked solved.',
          accept: 'Start over',
          danger: true
        });
        if (!sure || cell.isDisposed) {
          return;
        }
      }
      cell.model.sharedModel.setSource(starter);
      if (cell instanceof CodeCell) {
        cell.model.outputs.clear();
        cell.model.executionCount = null;
      }
      runs.delete(cell);
      renderRunBar(cell);
      exerciseStates.delete(cell);
      const key = exerciseKeyOf.get(cell);
      if (key) {
        solved = setSolved(solved, panel.context.path, key, false);
        saveSolved();
      }
      renderExercises(panel);
    }

    // A renamed notebook keeps its solved exercises.
    tracker.widgetAdded.connect((_, panel) => {
      let path = panel.context.path;
      panel.context.pathChanged.connect((_, next) => {
        const moved = moveSolved(solved, path, next);
        path = next;
        if (moved !== solved) {
          solved = moved;
          saveSolved();
        }
      });
    });

    // ----- Lesson steps and the player bar -----
    // A lesson's steps are its cells that have narration, in order. The session
    // remembers which step the listener is on; the bar shows it and moves it.

    function steps(panel: NotebookPanel): Cell[] {
      return panel.content.widgets.filter(cell => !!getMeta(cell));
    }

    /** Make a step the active cell and bring its top to the top of the view. */
    function reveal(panel: NotebookPanel, cell: Cell): void {
      const index = panel.content.widgets.indexOf(cell);
      if (index < 0) {
        return;
      }
      panel.content.activeCellIndex = index;
      // 'start', not 'center': a long cell would otherwise open on its middle.
      panel.content.scrollToItem(index, 'start').catch(() => {
        /* the notebook was closed while scrolling */
      });
    }

    /** Play one step from its start; `continuous` carries on to the ones after it. */
    function startStep(
      panel: NotebookPanel,
      cell: Cell,
      continuous: boolean,
      scroll = true
    ): void {
      const mine = ++seq;
      session = { panel, cell, continuous, ended: false, advancing: false };
      if (scroll) {
        reveal(panel, cell);
      }
      void player
        .play(cell, () => resolveSource(panel, cell))
        .then(completed => {
          const s = session;
          if (mine !== seq || !s) {
            return;
          }
          if (!completed) {
            // It could not be played; the bar goes back to its Play button.
            render();
            return;
          }
          s.ended = true;
          const list = steps(panel);
          const next = list[list.indexOf(cell) + 1];
          if (!s.continuous || !next) {
            s.continuous = false;
            render();
            return;
          }
          // A short breath between steps.
          s.advancing = true;
          render();
          window.setTimeout(() => {
            if (mine === seq && !panel.isDisposed && !next.isDisposed) {
              startStep(panel, next, true);
            }
          }, 500);
        });
    }

    /** Stop narration and put the bar away. */
    function closeSession(): void {
      seq++;
      session = null;
      player.stop();
      render();
    }

    /** Point the session at another step, playing it if narration was playing. */
    function goToStep(s: ISession, target: Cell): void {
      const wasPlaying =
        s.advancing || (player.current === s.cell && player.playing);
      if (wasPlaying) {
        startStep(s.panel, target, true);
        return;
      }
      seq++;
      session = { ...s, cell: target, ended: false, advancing: false };
      player.stop();
      reveal(s.panel, target);
      render();
    }

    const barActions = {
      toggle: (): void => {
        const s = session;
        if (!s) {
          return;
        }
        if (s.advancing) {
          // Paused in the gap between two steps: Play then starts the next one.
          seq++;
          s.advancing = false;
          render();
        } else if (player.current === s.cell) {
          if (player.playing) {
            player.pause();
          } else {
            // The bar plays the lesson onwards, however this step was started.
            s.continuous = true;
            player.resume();
          }
        } else {
          const list = steps(s.panel);
          const target = s.ended
            ? list[list.indexOf(s.cell) + 1] ?? list[0]
            : s.cell;
          if (target) {
            startStep(s.panel, target, true);
          }
        }
      },
      previous: (): void => {
        const s = session;
        if (!s) {
          return;
        }
        const list = steps(s.panel);
        const heard =
          s.ended || (player.current === s.cell && player.heardSome);
        const target = list[previousStep(list.indexOf(s.cell), heard)];
        if (target) {
          goToStep(s, target);
        }
      },
      next: (): void => {
        const s = session;
        if (!s) {
          return;
        }
        const list = steps(s.panel);
        const target = list[list.indexOf(s.cell) + 1];
        if (target) {
          goToStep(s, target);
        }
      },
      reveal: (): void => {
        if (session) {
          reveal(session.panel, session.cell);
        }
      },
      speed: (): void => {
        const rate = nextSpeed(player.rate);
        player.rate = rate;
        // Remembered for next time, like any other setting.
        courseSettings?.set('voiceRate', rate).catch(() => {
          /* the speed still applies until the page is reloaded */
        });
        render();
      },
      close: closeSession
    };

    function barView(s: ISession): IPlayerBarView {
      const list = steps(s.panel);
      const index = list.indexOf(s.cell);
      const loaded = player.current === s.cell;
      const heard = loaded ? player.progress : { fraction: s.ended ? 1 : 0 };
      const playing = s.advancing || (loaded && player.playing);
      let playLabel = 'Play';
      if (playing) {
        playLabel = 'Pause';
      } else if (s.ended && !loaded) {
        playLabel =
          index < list.length - 1 ? 'Play the next part' : 'Play the lesson again';
      }
      return {
        playing,
        playLabel,
        step: stepLabel(index, list.length),
        title: stepTitle(s.cell.model.type, s.cell.model.sharedModel.getSource()),
        fraction: lessonFraction(index, list.length, heard.fraction),
        time:
          heard.duration !== undefined
            ? `${formatClock(heard.elapsed ?? 0)} / ${formatClock(heard.duration)}`
            : '',
        speed: speedLabel(player.rate),
        hasPrevious: index > 0 || s.ended || (loaded && player.heardSome),
        hasNext: index < list.length - 1
      };
    }

    /** Show, update or hide the bar under one notebook. */
    function renderBar(panel: NotebookPanel): void {
      const s = session?.panel === panel ? session : null;
      if (panel.isDisposed) {
        return;
      }
      let entry = bars.get(panel);
      if (!s || !showPlayerBar) {
        entry?.widget.hide();
        return;
      }
      if (!entry) {
        const bar = new PlayerBar(barActions);
        const widget = new Widget({ node: bar.node });
        // Docked under the notebook, at its own height.
        (panel.layout as BoxLayout).addWidget(widget);
        BoxLayout.setStretch(widget, 0);
        entry = { bar, widget };
        bars.set(panel, entry);
      }
      entry.bar.update(barView(s));
      entry.widget.show();
    }

    /** Bring every bar, toolbar button and cell marker in line with the session. */
    function render(): void {
      if (session && !steps(session.panel).includes(session.cell)) {
        // The step lost its narration or was deleted.
        session = null;
      }
      tracker.forEach(panel => {
        const s = session?.panel === panel ? session : null;
        const button = lessonButtons.get(panel);
        if (button && !panel.isDisposed) {
          button.label(!!s && s.continuous && !s.ended);
          // A notebook with nothing to narrate gets no narration controls.
          button.widget.setHidden(steps(panel).length === 0);
        }
        renderBar(panel);
      });
      const mark = session?.cell ?? null;
      if (currentMark !== mark) {
        if (currentMark && !currentMark.isDisposed) {
          currentMark.node.classList.remove('jp-course-current');
        }
        mark?.node.classList.add('jp-course-current');
        currentMark = mark;
      }
    }

    // ----- Lesson progress strip -----
    // Only on notebooks whose own metadata says "course": { "lesson": true }.
    // Narration has nothing to do with it: a lesson without any still gets it,
    // and a notebook with narration but no marker does not.

    interface IStrip {
      strip: LessonProgress;
      widget: Widget;
      frame: number;
      /** The lesson's parts; null once the notebook's content has changed. */
      sections: ISection[] | null;
    }
    const strips = new Map<NotebookPanel, IStrip>();
    /** Open notebooks whose strip the reader closed. Reopening brings it back. */
    const hiddenStrips = new WeakSet<NotebookPanel>();

    function hideProgress(panel: NotebookPanel): void {
      hiddenStrips.add(panel);
      renderProgress(panel);
    }

    function isLessonPanel(panel: NotebookPanel): boolean {
      return isLesson(panel.content.model?.getMetadata(META_KEY));
    }

    /** Show, update or remove the strip on one notebook. */
    function renderProgress(panel: NotebookPanel): void {
      if (panel.isDisposed) {
        return;
      }
      let entry = strips.get(panel);
      if (!showLessonProgress || hiddenStrips.has(panel) || !isLessonPanel(panel)) {
        if (entry) {
          cancelAnimationFrame(entry.frame);
          entry.widget.dispose();
          strips.delete(panel);
        }
        return;
      }
      if (!entry) {
        const strip = new LessonProgress(() => hideProgress(panel));
        const widget = new Widget({ node: strip.node });
        panel.contentHeader.addWidget(widget);
        entry = { strip, widget, frame: 0, sections: null };
        strips.set(panel, entry);
      }
      const outer = panel.content.outerNode;
      // Hidden (a background tab) or not laid out yet: nothing to measure, and a
      // reading now would say "100%". The resize observer calls again once it is.
      const measurable =
        panel.isVisible &&
        outer.clientHeight > 0 &&
        panel.content.viewportNode.offsetHeight > 0;
      if (!measurable && entry.strip.drawn) {
        return;
      }
      const sections = (entry.sections ??= lessonSections(
        panel.content.widgets.map(cell => ({
          type: cell.model.type,
          source: cell.model.sharedModel.getSource()
        }))
      ));
      const fraction = measurable
        ? scrollFraction(outer.scrollTop, outer.scrollHeight, outer.clientHeight)
        : 0;
      // At the very end the last part is in view even if an earlier one is at the top.
      const at = !measurable
        ? -1
        : fraction >= 0.999 && outer.scrollHeight > outer.clientHeight + 1
          ? sections.length - 1
          : sectionAt(sections, topCellIndex(panel));
      entry.strip.update({
        step: at >= 0 ? stepLabel(at, sections.length) : '',
        title:
          at >= 0
            ? sections[at].title
            : PathExt.basename(panel.context.path, '.ipynb'),
        fraction
      });
    }

    /** Redraw on the next frame, at most once per frame. */
    function scheduleProgress(panel: NotebookPanel, contentChanged = false): void {
      const entry = strips.get(panel);
      if (!entry) {
        renderProgress(panel);
        return;
      }
      if (contentChanged) {
        entry.sections = null;
      }
      if (!entry.frame) {
        entry.frame = requestAnimationFrame(() => {
          entry.frame = 0;
          renderProgress(panel);
        });
      }
    }

    /** Follow scrolling, growing outputs, edits and the lesson marker of one notebook. */
    function watchProgress(panel: NotebookPanel): void {
      const update = () => scheduleProgress(panel);
      // Any edit (a heading renamed, a cell added) can change the parts.
      const edited = () => scheduleProgress(panel, true);
      panel.content.outerNode.addEventListener('scroll', update, { passive: true });
      const resize = new ResizeObserver(update);
      resize.observe(panel.content.outerNode);
      resize.observe(panel.content.viewportNode);
      const watchModel = () => {
        panel.content.model?.contentChanged.connect(edited);
        edited();
      };
      panel.context.ready.then(watchModel);
      panel.content.modelChanged.connect(watchModel);
      panel.disposed.connect(() => {
        resize.disconnect();
        const entry = strips.get(panel);
        if (entry) {
          cancelAnimationFrame(entry.frame);
        }
        strips.delete(panel);
      });
    }

    // ----- Opening a notebook leaves it unchanged -----
    // When the kernel first connects, JupyterLab writes that kernel's name and
    // language into the notebook's metadata. If the lesson was saved with another
    // kernel's name (another Python here, or Pyodide in JupyterLite), that write
    // would mark a notebook the student has not touched as changed. Only that
    // first write is forgiven, and only on a notebook that was unchanged before
    // it: picking another kernel later is still a change to save.
    function keepCleanOnFirstKernel(panel: NotebookPanel): void {
      const pending = new Set(['kernelspec', 'language_info']);
      const watch = () => {
        const model = panel.content.model;
        if (!model) {
          return;
        }
        const onMeta = (_: unknown, change: { key: string }) => {
          if (!pending.delete(change.key)) {
            return;
          }
          if (pending.size === 0) {
            model.metadataChanged.disconnect(onMeta);
          }
          // The signal fires before the change marks the notebook as changed.
          if (!model.dirty) {
            queueMicrotask(() => {
              if (!model.isDisposed) {
                model.dirty = false;
              }
            });
          }
        };
        model.metadataChanged.connect(onMeta);
        // Long enough for a slow kernel to start; after that, writes are real changes.
        window.setTimeout(() => model.metadataChanged.disconnect(onMeta), 120_000);
      };
      panel.context.ready.then(watch);
    }

    /**
     * The "Play lesson" button in the notebook toolbar. It is hidden until the
     * notebook turns out to have narration, so a notebook without any (a
     * student's own, say) never shows it.
     *
     * JupyterLab builds the toolbar from the settings and asks for the button
     * again each time those settings change, so a panel keeps one button.
     */
    function lessonButton(panel: NotebookPanel): Widget {
      const existing = lessonButtons.get(panel);
      if (existing) {
        return existing.widget;
      }
      const node = document.createElement('button');
      node.className = 'jp-course-lesson-btn';
      node.type = 'button';
      let running: boolean | null = null;
      const label = (now: boolean) => {
        if (now === running) {
          return;
        }
        running = now;
        node.innerHTML =
          (now ? ICON_STOP : ICON_PLAY) +
          `<span>${now ? 'Stop lesson' : 'Play lesson'}</span>`;
        node.title = now
          ? 'Stop narrating the lesson'
          : 'Narrate every cell in order';
      };
      label(false);
      const widget = new Widget({ node });
      widget.hide();
      lessonButtons.set(panel, { widget, label });

      node.addEventListener('click', () => {
        if (running) {
          closeSession();
          return;
        }
        const first = steps(panel)[0];
        if (first) {
          startStep(panel, first, true);
        }
      });

      return widget;
    }

    // The button's place, right after the cell type list, is its rank in
    // schema/plugin.json, so it keeps that place when the toolbar is rebuilt
    // after buttons are turned on or off in the settings.
    toolbarRegistry?.addFactory<NotebookPanel>(
      'Notebook',
      LESSON_BUTTON,
      lessonButton
    );

    tracker.widgetAdded.connect((_, panel) => {
      if (!toolbarRegistry) {
        panel.toolbar.insertAfter(
          'cellType',
          LESSON_BUTTON,
          lessonButton(panel)
        );
      }
      watchKernel(panel);
      watchProgress(panel);
      keepCleanOnFirstKernel(panel);
      const refresh = () =>
        setTimeout(() => {
          decorate(panel);
          // Adding or removing cells renumbers the steps.
          render();
        }, 0);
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
        if (session?.panel === panel) {
          closeSession();
        } else if (current && panel.content.widgets.includes(current)) {
          player.stop();
        }
        bars.delete(panel);
        lessonButtons.delete(panel);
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
        const path = await askTextPopup({
          title: 'Attach audio to this cell',
          label: 'Audio file path (relative to this notebook, e.g. audio/intro.mp3) or a URL',
          text: activeMeta().audio ?? '',
          placeholder: 'audio/intro.mp3'
        });
        if (path?.trim()) {
          const meta = { ...activeMeta(), audio: path.trim() };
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
        const text = await askTextPopup({
          title: 'Read-aloud narration',
          label: "Text to read aloud. Leave empty to read the cell's own text.",
          text: typeof current === 'string' ? current : ''
        });
        if (text !== null) {
          const meta: ICourseMeta = { ...activeMeta() };
          delete meta.audio;
          meta.narration = text.trim() || true;
          cell.model.setMetadata(META_KEY, meta);
        }
      }
    });

    /**
     * The notebook a command is about: the one right-clicked when it comes from
     * the context menu (in a split view that need not be the current one),
     * otherwise the current notebook.
     */
    const targetNotebook = (): NotebookPanel | null => {
      const node = app.contextMenuHitTest(n =>
        n.classList.contains('jp-NotebookPanel')
      );
      const hit = node ? tracker.find(panel => panel.node === node) : undefined;
      return hit ?? tracker.currentWidget;
    };

    app.commands.addCommand('course-kit:toggle-lesson', {
      label: 'Lesson: Mark This Notebook as a Lesson',
      caption: 'Show the lesson progress strip on this notebook, for everyone who opens it',
      isEnabled: () => !!targetNotebook()?.content.model,
      isToggled: () => {
        const panel = targetNotebook();
        return !!panel && isLessonPanel(panel);
      },
      execute: () => {
        const model = targetNotebook()?.content.model;
        if (!model) {
          return;
        }
        const meta = {
          ...((model.getMetadata(META_KEY) as Record<string, unknown>) || {})
        };
        if (isLesson(meta)) {
          delete meta.lesson;
        } else {
          meta.lesson = true;
        }
        if (Object.keys(meta).length) {
          model.setMetadata(META_KEY, meta);
        } else {
          model.deleteMetadata(META_KEY);
        }
      }
    });

    // ----- Exercise authoring (right-click a code cell) -----
    const targetCell = (): Cell | null => {
      const node = app.contextMenuHitTest(n => n.classList.contains('jp-Cell'));
      const panel = targetNotebook();
      const hit = node ? panel?.content.widgets.find(c => c.node === node) : undefined;
      return hit ?? tracker.activeCell;
    };

    app.commands.addCommand('course-kit:exercise-edit', {
      label: () =>
        targetCell() && exerciseOf(targetCell()!)
          ? 'Exercise: Edit…'
          : 'Exercise: Make This Cell an Exercise…',
      caption: 'A "Try it" task with hints, a check written in Python and a solution',
      isVisible: () => targetCell()?.model.type === 'code',
      execute: async () => {
        const cell = targetCell();
        if (!cell || cell.model.type !== 'code') {
          return;
        }
        const current = exerciseOf(cell);
        const form = new ExerciseForm(current, cell.model.sharedModel.getSource());
        const result = await showPopup({
          title: current ? 'Edit exercise' : 'Make this cell an exercise',
          body: form,
          buttons: [Dialog.cancelButton(), Dialog.okButton({ label: 'Save' })],
          focusNodeSelector: 'textarea',
          size: 'medium'
        });
        if (!result.button.accept || !result.value || cell.isDisposed) {
          return;
        }
        const meta = {
          ...((cell.model.getMetadata(META_KEY) as Record<string, unknown>) || {}),
          exercise: writeExercise(result.value)
        };
        cell.model.setMetadata(META_KEY, meta);
      }
    });

    app.commands.addCommand('course-kit:exercise-remove', {
      label: 'Exercise: Remove',
      caption: 'Make this a plain code cell again; its code stays',
      isVisible: () => {
        const cell = targetCell();
        return !!cell && !!exerciseOf(cell);
      },
      execute: () => {
        const cell = targetCell();
        if (!cell) {
          return;
        }
        const meta = { ...((cell.model.getMetadata(META_KEY) as Record<string, unknown>) || {}) };
        delete meta.exercise;
        if (Object.keys(meta).length) {
          cell.model.setMetadata(META_KEY, meta);
        } else {
          cell.model.deleteMetadata(META_KEY);
        }
      }
    });

    app.commands.addCommand('course-kit:show-progress', {
      label: 'Lesson: Show Progress Strip',
      caption: 'Bring back the lesson progress strip you closed on this notebook',
      isVisible: () => {
        const panel = targetNotebook();
        return !!panel && hiddenStrips.has(panel) && isLessonPanel(panel);
      },
      execute: () => {
        const panel = targetNotebook();
        if (panel) {
          hiddenStrips.delete(panel);
          renderProgress(panel);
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
 * Branding: replaces the top-left logo, the browser tab title and the tab icon.
 *
 * Turned on only when the page config sets one of these (a distribution ships them in
 * etc/jupyter/labconfig/page_config.json; JupyterLite reads them from jupyter-lite.json):
 *   "courseKitBrandName": "koolGee"
 *   "courseKitLogo": "data:image/svg+xml,..."   (any image URL)
 *   "courseKitFavicon": "data:image/svg+xml,..."      (the tab icon)
 *   "courseKitFaviconBusy": "data:image/svg+xml,..."  (the tab icon while code runs;
 *                                                     the one above when left out)
 * With none set, the stock look is left alone.
 */
const branding: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:branding',
  description: 'Replaces the logo, tab title and tab icon with your own brand.',
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    const name = PageConfig.getOption('courseKitBrandName');
    const logo = PageConfig.getOption('courseKitLogo');
    const favicon = PageConfig.getOption('courseKitFavicon');
    if (!name && !logo && !favicon) {
      return;
    }

    // Tab icon: the page has one link for idle and one for busy, and JupyterLab
    // switches between them. Only the images change, so the switching still works.
    if (favicon) {
      const busy = PageConfig.getOption('courseKitFaviconBusy') || favicon;
      document
        .querySelectorAll<HTMLLinkElement>('link.favicon')
        .forEach(link => {
          // The stock type says .ico; the browser reads the real one from the image.
          link.removeAttribute('type');
          link.href = link.classList.contains('busy') ? busy : favicon;
        });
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
const ICON_BOOK =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5Zm0 0v13"/></svg>';
const ICON_LEAF =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20 4c-9 0-15 4-15 11 0 1.6.4 3 1.1 4.1C8 14.5 11 11.5 15 9.5c-3.4 2.5-6 5.6-7.6 9.8C8.6 20 10 20.5 11.5 20.5 18 20.5 20 13 20 4Z"/></svg>';
const ICON_CARET =
  '<svg class="ck-theme-caret" viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/></svg>';
const THEME_ICONS: Record<ThemeIcon, string> = {
  sun: ICON_SUN,
  moon: ICON_MOON,
  book: ICON_BOOK,
  leaf: ICON_LEAF
};

/**
 * Themes: "Course Kit Light", "Course Kit Dark", and two reading variants of
 * Light: "Course Kit Sepia" (warm paper) and "Course Kit Sage" (soft green).
 *
 * Each one loads the matching stock JupyterLab theme and then marks the page with
 * `data-ck-theme="light|dark"`; Sepia and Sage also set `data-ck-variant`. The
 * rules in style/theme.css and style/chrome.css are scoped to that attribute, so
 * they restyle JupyterLab only while a Course Kit theme is active. Picking a
 * stock theme in Settings → Theme brings the stock look back. New JupyterLab
 * variables keep their stock values until overridden here.
 */
const themes: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:themes',
  description: 'Adds the Course Kit light, dark, sepia and sage themes.',
  autoStart: true,
  requires: [IThemeManager],
  activate: (_app: JupyterFrontEnd, manager: IThemeManager) => {
    const brand = PageConfig.getOption('courseKitBrandName') || 'Course Kit';
    const root = document.documentElement;
    const register = (
      name: string,
      mode: 'light' | 'dark',
      label: string,
      variant: string | null = null
    ): void => {
      manager.register({
        name,
        displayName: `${brand} ${label}`,
        isLight: mode === 'light',
        themeScrollbars: mode === 'dark',
        load: async () => {
          await manager.loadCSS(
            `@jupyterlab/theme-${mode}-extension/index.css`
          );
          root.dataset.ckTheme = mode;
          if (variant) {
            root.dataset.ckVariant = variant;
          } else {
            delete root.dataset.ckVariant;
          }
        },
        unload: async () => {
          delete root.dataset.ckTheme;
          delete root.dataset.ckVariant;
        }
      });
    };
    for (const t of COURSE_THEMES) {
      register(t.name, t.mode, t.label, t.variant);
    }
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

/**
 * A theme button in the top bar. It shows the current theme's icon and opens a
 * dropdown of the Course Kit themes only (Light, Sepia, Sage, Dark); the stock
 * JupyterLab themes stay in Settings → Theme.
 */
const themeToggle: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:theme-toggle',
  description: 'Top-bar dropdown to pick a Course Kit theme.',
  autoStart: true,
  requires: [IThemeManager],
  activate: (app: JupyterFrontEnd, themes: IThemeManager) => {
    const brand = PageConfig.getOption('courseKitBrandName') || 'Course Kit';
    const CMD = 'course-kit:set-theme';
    const themeOf = (args: { theme?: unknown }) =>
      findCourseTheme(typeof args.theme === 'string' ? args.theme : null);

    app.commands.addCommand(CMD, {
      label: args => themeOf(args)?.label ?? '',
      caption: args => `${brand} ${themeOf(args)?.label ?? ''}`,
      className: args => `ck-theme-item ck-theme-item-${themeOf(args)?.icon}`,
      isToggled: args => themes.theme === args.theme,
      isVisible: args => !!themeOf(args),
      execute: async args => {
        const theme = themeOf(args);
        if (!theme) {
          return;
        }
        // With "Synchronize with system" on, JupyterLab ignores the chosen theme
        // and follows the OS, so a manual pick must turn that mode off first.
        const ADAPTIVE = 'apputils:adaptive-theme';
        if (
          app.commands.hasCommand(ADAPTIVE) &&
          app.commands.isToggled(ADAPTIVE)
        ) {
          await app.commands.execute(ADAPTIVE);
        }
        await themes.setTheme(theme.name);
      }
    });

    const menu = new Menu({ commands: app.commands });
    menu.addClass('ck-theme-menu');
    for (const t of COURSE_THEMES) {
      menu.addItem({ command: CMD, args: { theme: t.name } });
    }

    const host = new Widget();
    host.id = 'ck-theme-toggle';
    host.addClass('ck-theme-toggle');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    host.node.appendChild(btn);

    menu.aboutToClose.connect(() => {
      btn.setAttribute('aria-expanded', 'false');
      host.removeClass('ck-mod-open');
    });

    // Lumino closes the menu as soon as the pointer goes down outside it (its
    // listener sits on document, in the capture phase), so by the time a click on
    // the button arrives the menu is already shut. A capture listener on window
    // runs before Lumino's: note there whether the menu was open, so the click
    // that closes it does not open it again.
    let openOnPress = false;
    window.addEventListener(
      'pointerdown',
      event => {
        if (btn.contains(event.target as Node)) {
          openOnPress = menu.isAttached;
        }
      },
      true
    );

    btn.addEventListener('click', () => {
      const wasOpen = openOnPress || menu.isAttached;
      openOnPress = false;
      if (wasOpen) {
        menu.close();
        return;
      }
      const current = COURSE_THEMES.findIndex(t => t.name === themes.theme);
      const rect = btn.getBoundingClientRect();
      menu.open(rect.right, rect.bottom + 4, { horizontalAlignment: 'right' });
      menu.activeIndex = Math.max(current, 0);
      btn.setAttribute('aria-expanded', 'true');
      host.addClass('ck-mod-open');
    });

    const render = () => {
      const isLight = !themes.theme || themes.isLight(themes.theme);
      btn.innerHTML =
        THEME_ICONS[themeButtonIcon(themes.theme, isLight)] + ICON_CARET;
      const label = findCourseTheme(themes.theme)?.label;
      btn.title = label ? `Theme: ${label}` : 'Choose a theme';
      btn.setAttribute('aria-label', 'Choose a theme');
      app.commands.notifyCommandChanged(CMD);
    };
    themes.themeChanged.connect(render);
    render();

    app.shell.add(host, 'top', { rank: 900 });
  }
};

/**
 * "Show Markdown Preview" on a markdown file's tab and on the file in the file
 * browser, as well as in the editor, where it replaces JupyterLab's own entry.
 * The preview opens as a tab next to the current one rather than splitting the
 * screen.
 */
const markdownPreview: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:markdown-preview',
  description: 'Show Markdown Preview from tabs and the file browser, opened as a tab.',
  autoStart: true,
  optional: [IDefaultFileBrowser],
  activate: (app: JupyterFrontEnd, browser: IDefaultFileBrowser | null) => {
    const CMD = 'course-kit:markdown-preview';

    /** A markdown file to preview, and the tab to open the preview beside. */
    interface ITarget {
      path: string;
      ref?: string;
    }

    const pathOf = (widget: Widget | null | undefined): string | null => {
      const path = (widget as { context?: { path?: unknown } } | null)?.context
        ?.path;
      return typeof path === 'string' ? path : null;
    };

    const isPreview = (widget: Widget | null | undefined) =>
      !!widget &&
      (widget.hasClass('jp-MarkdownViewer') ||
        !!widget.node.querySelector('.jp-MarkdownViewer'));

    const mainWidgetWithin = (node: HTMLElement): Widget | null => {
      for (const widget of app.shell.widgets('main')) {
        if (widget.node.contains(node)) {
          return widget;
        }
      }
      return null;
    };

    const fromWidget = (widget: Widget | null | undefined): ITarget | null => {
      if (!widget || isPreview(widget)) {
        return null;
      }
      const path = pathOf(widget);
      return isMarkdownPath(path) ? { path: path!, ref: widget.id } : null;
    };

    /**
     * The markdown file the command is about: the right-clicked file in the
     * file browser, the right-clicked tab, the right-clicked editor, or else
     * the current tab.
     */
    const target = (): ITarget | null => {
      const item = app.contextMenuHitTest(n =>
        n.classList.contains('jp-DirListing-item')
      );
      if (item) {
        // A right-click on a file that is part of a wider selection keeps the
        // selection, so pick the clicked file out of it by name.
        const name = item
          .querySelector('.jp-DirListing-itemText')
          ?.textContent?.trim();
        for (const model of browser?.selectedItems() ?? []) {
          if (
            model.type === 'file' &&
            model.name === name &&
            isMarkdownPath(model.path)
          ) {
            return { path: model.path };
          }
        }
        return null;
      }
      const tab = app.contextMenuHitTest(
        n => n.classList.contains('lm-TabBar-tab') && !!n.dataset.id
      );
      if (tab) {
        for (const widget of app.shell.widgets('main')) {
          if (widget.id === tab.dataset.id) {
            return fromWidget(widget);
          }
        }
        return null;
      }
      const editor = app.contextMenuHitTest(n =>
        n.classList.contains('jp-FileEditor')
      );
      return fromWidget(
        editor ? mainWidgetWithin(editor) : app.shell.currentWidget
      );
    };

    /** Open the preview as a tab beside `ref` (or the current tab). */
    const openPreview = (t: ITarget) =>
      app.commands.execute('markdownviewer:open', {
        path: t.path,
        options: t.ref ? { mode: 'tab-after', ref: t.ref } : { mode: 'tab-after' }
      });

    app.commands.addCommand(CMD, {
      label: 'Show Markdown Preview',
      caption: 'Open a rendered preview of this markdown file in a new tab',
      icon: markdownIcon,
      isVisible: () => !!target(),
      execute: async () => {
        const t = target();
        if (t) {
          await openPreview(t);
        }
      }
    });

    // JupyterLab's own "Show Markdown Preview" (in the command palette and any
    // shortcut bound to it) opens the preview split to the right. Once every
    // plugin has registered its commands, point it at the tab behaviour too.
    void app.restored.then(() => {
      redirectCommand(app.commands, 'fileeditor:markdown-preview', () => {
        const t = fromWidget(app.shell.currentWidget);
        return t ? openPreview(t) : undefined;
      });
    });
  }
};

// ----- The course: the Lessons panel and the course home -----

/** Notebooks larger than this are not opened while looking for lessons. */
const MAX_SCAN_BYTES = 5 * 1024 * 1024;
/** At most this many notebooks are opened while looking for lessons. */
const MAX_SCAN_NOTEBOOKS = 60;
/** How deep below the served folder to look: its folders and their folders. */
const MAX_SCAN_DEPTH = 2;
const MANIFEST = 'course.json';
const LESSONS_PANEL_ID = 'kg-lessons';
/** The search lists at most this many files, this deep below the served folder. */
const MAX_SEARCH_FILES = 2000;
const MAX_SEARCH_DEPTH = 4;
const HOME_CLASS = 'kg-home';

const lessonsIcon = new LabIcon({
  name: 'koolgee:lessons',
  // Drawn like the other sidebar icons (see `outline` and the icons plugin).
  svgstr: outline(
    '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>'
  )
});

/** The served folder, so two courses on one machine keep separate progress. */
function courseKey(): string {
  return PageConfig.getOption('serverRoot') || PageConfig.getBaseUrl();
}

/** What is stored under `key`: null when nothing is, undefined when it can't be read. */
function loadJSON(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? 'null');
  } catch {
    return undefined;
  }
}

/** The stock menu bar, whose menus the ☰ menu and Simple mode work from. */
function mainMenuBar(app: JupyterFrontEnd): MenuBar | undefined {
  for (const w of app.shell.widgets('menu')) {
    if (w instanceof MenuBar) {
      return w;
    }
  }
  return undefined;
}

/**
 * Simple / Full mode (see mode.ts). The choice sits on the body as
 * `data-kg-mode`, which style/commandbar.css reads, and is kept in this
 * browser. "Simple Mode" is in the ☰ menu, in View, and in the search.
 */
const simpleMode: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:simple-mode',
  description: 'Simple mode: fewer menus and panels for learners; Full brings back stock JupyterLab.',
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    let mode = readMode(safeGetItem(MODE_KEY));
    /**
     * The right sidebar's tab bar. CSS hides its tabs, but Lumino lays the bar
     * out itself, so an empty bar would still take its width: hide the widget.
     * Reached through LabShell's private handler; elsewhere this does nothing.
     */
    const rightBar = (): Widget | undefined =>
      (app.shell as unknown as { _rightHandler?: { sideBar?: Widget } })._rightHandler?.sideBar;
    const fitRightBar = () => {
      const bar = rightBar();
      if (!bar) {
        return;
      }
      const ids = [...app.shell.widgets('right')].map(w => w.id);
      if (!ids.length) {
        return; // JupyterLab already hides an empty bar.
      }
      // A hidden panel opened on purpose (from View or the search) keeps the
      // bar, and its own tab (see commandbar.css), so it can be closed again.
      bar.setHidden(
        mode === 'simple' &&
          ids.every(id => SIMPLE_HIDDEN_PANELS.includes(id)) &&
          !hiddenPanelOpen()
      );
    };
    const hiddenPanelOpen = () =>
      [...app.shell.widgets('right')].some(
        w => w.isVisible && SIMPLE_HIDDEN_PANELS.includes(w.id)
      );
    /** Close a Simple-hidden panel left open from Full mode or a saved layout. */
    const closeHiddenPanel = () => {
      if (mode === 'simple' && hiddenPanelOpen()) {
        (app.shell as unknown as { collapseRight?: () => void }).collapseRight?.();
      }
    };
    const apply = () => {
      document.body.dataset.kgMode = mode;
      closeHiddenPanel();
      fitRightBar();
      app.commands.notifyCommandChanged(CMD_SIMPLE_MODE);
    };

    app.commands.addCommand(CMD_SIMPLE_MODE, {
      label: 'Simple Mode',
      caption: 'Simple shows what a learner needs; turn it off for the full JupyterLab',
      isToggled: () => mode === 'simple',
      execute: () => {
        mode = mode === 'simple' ? 'full' : 'simple';
        try {
          window.localStorage.setItem(MODE_KEY, mode);
        } catch {
          // Blocked storage: the choice lasts for this visit.
        }
        apply();
      }
    });
    apply();

    // JupyterLab shows the bar again whenever a panel comes or goes.
    (app.shell as unknown as { layoutModified?: ISignal<unknown, void> }).layoutModified?.connect(
      () => fitRightBar()
    );

    // In Full mode the ☰ menu is hidden, so the way back is in View.
    void app.restored.then(() => {
      // The saved layout is restored after this plugin starts and may reopen one.
      closeHiddenPanel();
      fitRightBar();
      const view = mainMenuBar(app)?.menus.find(m => m.id === 'jp-mainmenu-view');
      if (view) {
        view.addItem({ type: 'separator' });
        view.addItem({ command: CMD_SIMPLE_MODE });
        view.addItem({ command: CMD_SIDEBAR_LABELS });
      }
    });
  }
};

/**
 * What the desktop window can do (see desktopapp.ts), in the File menu, which
 * both modes and the search show. Hidden in a web browser.
 */
const desktopApp: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:desktop-app',
  description: "The koolGee desktop window's commands: open another folder, open in a web browser.",
  autoStart: true,
  activate: (app: JupyterFrontEnd) => {
    const hasUnsaved = () => !!document.querySelector('.jp-mod-dirty');
    const run = async (action: DesktopAction): Promise<void> => {
      if (
        action === 'choose_folder' &&
        hasUnsaved() &&
        !(await confirmPopup({
          title: 'Unsaved changes',
          body: 'Some files have unsaved changes, which opening another folder would lose.',
          accept: 'Open another folder',
          danger: true
        }))
      ) {
        return;
      }
      const answer = await desktopAction(action)?.();
      if (action === 'about') {
        await messagePopup('About koolGee', aboutText(answer));
      }
    };
    // The desktop window calls this when it is asked to close with unsaved
    // work. True means the page asks; otherwise the window asks by itself, as it
    // has done by `deadline` (ms since 1970) if this page was too busy to answer.
    let asking = false;
    (
      window as { koolgeeConfirmClose?: (deadline: number) => boolean }
    ).koolgeeConfirmClose = deadline => {
      const close = desktopAction('close_window');
      if (!close || Date.now() > deadline) {
        return false;
      }
      if (!asking) {
        asking = true;
        void confirmPopup({
          title: 'Unsaved changes',
          body: 'Some files have unsaved changes, which closing koolGee would lose.',
          accept: 'Close anyway',
          danger: true,
          urgent: true
        })
          .then(sure => (sure ? close() : undefined))
          .finally(() => (asking = false));
      }
      return true;
    };
    for (const { id, action, label, caption } of DESKTOP_COMMANDS) {
      app.commands.addCommand(id, {
        label,
        caption,
        isVisible: () => !!desktopAction(action),
        execute: () => run(action)
      });
    }
    void app.restored.then(() => {
      const file = mainMenuBar(app)?.menus.find(m => m.id === 'jp-mainmenu-file');
      if (file) {
        file.addItem({ type: 'separator' });
        for (const { id } of DESKTOP_COMMANDS) {
          file.addItem({ command: id });
        }
      }
    });
  }
};

function safeGetItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The course around the lessons: a Lessons panel in the left sidebar, and a
 * course home drawn at the top of the launcher, with where to carry on.
 * Progress is how far down each lesson the learner has scrolled, kept in this
 * browser's local storage.
 */
const courseNav: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:course-nav',
  description: 'The Lessons panel and the course home at the top of the launcher.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [ILayoutRestorer, IStatusBar],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    restorer: ILayoutRestorer | null,
    statusBar: IStatusBar | null
  ) => {
    /** Set once the command bar is built; see "The plain status bar" below. */
    let plainStatus: IPlainStatus | null = null;
    const contents = app.serviceManager.contents;
    const progressKey = `koolgee:progress:${courseKey()}`;
    const shownKey = `koolgee:lessons-shown:${courseKey()}`;

    let lessons: ILessonInfo[] = [];
    let manifestTitle: string | undefined;
    let fromManifest = false;
    /** course.json's entries by path, for its title and minutes overrides. */
    let manifestEntries = new Map<string, IManifestLesson>();
    /** What is wrong with course.json, shown to the author in the Lessons panel. */
    let courseProblems: string[] = [];
    let loading = true;
    let progress = readStore(loadJSON(progressKey));
    let current: string | undefined;

    /**
     * Store the lessons in `paths` as this tab has them, on top of the latest
     * stored copy: another tab may have saved progress in other lessons since.
     */
    const saveProgress = (...paths: string[]) => {
      const raw = loadJSON(progressKey);
      // Storage that can't be read keeps this tab's own copy.
      let stored = raw === undefined ? progress : readStore(raw);
      for (const path of paths) {
        stored = applyChange(stored, path, progress[path]);
      }
      progress = stored;
      try {
        window.localStorage.setItem(progressKey, JSON.stringify(progress));
      } catch {
        // Storage full or blocked: progress lasts for this visit only.
      }
    };
    // Progress saved in another tab shows here too.
    window.addEventListener('storage', ev => {
      if (ev.key === progressKey) {
        progress = readStore(loadJSON(progressKey));
        redraw();
      }
    });

    // ----- Drawing -----
    const panel = new Widget();
    panel.id = LESSONS_PANEL_ID;
    panel.addClass('kg-lessons-panel');
    panel.title.icon = lessonsIcon;
    panel.title.caption = 'Lessons';
    panel.node.setAttribute('role', 'region');
    panel.node.setAttribute('aria-label', 'Lessons');
    const homes = new Set<HTMLElement>();

    const view = (): ICourseView => ({
      title: courseTitle(manifestTitle, PageConfig.getOption('serverRoot')),
      lessons,
      progress,
      summary: summarize(lessons, progress),
      current,
      loading,
      problems: courseProblems
    });

    const actions: ICourseActions = {
      open: (path, resume) => void openLesson(path, resume),
      setDone: (path, done) => {
        progress = setDone(progress, path, done, Date.now());
        saveProgress(path);
        redraw();
      },
      refresh: () => void discover(),
      home: () => void app.commands.execute(CMD_HOME)
    };

    let frame = 0;
    function redraw(): void {
      if (frame) {
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        const v = view();
        renderPanel(panel.node, v, actions);
        homes.forEach(host => {
          if (!host.isConnected) {
            return;
          }
          renderHome(host, v, actions, new Date());
          const launcher = host.closest('.lm-Widget.jp-MainAreaWidget, .lm-Widget.jp-Launcher');
          if (launcher) {
            launcher.classList.toggle('kg-has-home', v.lessons.length > 0);
          }
        });
        relabelLaunchers();
        updateCrumbs();
        drawLessonEnds();
      });
    }

    // ----- "Mark lesson complete" at the end of every lesson -----
    const lessonEnds = new Map<NotebookPanel, HTMLElement>();
    /**
     * Put the card at the end of each open lesson (just before the notebook's
     * "click to add a cell" footer) and draw it from the current progress;
     * take it off notebooks that are no longer lessons.
     */
    function drawLessonEnds(): void {
      tracker.forEach(nb => {
        if (nb.isDisposed || !nb.context.isReady) {
          return;
        }
        const path = nb.context.path;
        let host = lessonEnds.get(nb);
        if (!lessons.some(l => l.path === path)) {
          host?.remove();
          lessonEnds.delete(nb);
          return;
        }
        if (!host) {
          host = document.createElement('div');
          host.className = 'kg-lesson-end';
          host.setAttribute('role', 'region');
          host.setAttribute('aria-label', 'End of lesson');
          lessonEnds.set(nb, host);
          nb.disposed.connect(() => lessonEnds.delete(nb));
        }
        const outer = nb.content.outerNode;
        const footer = outer.querySelector(':scope > .jp-Notebook-footer');
        if (host.parentElement !== outer) {
          outer.insertBefore(host, footer);
        }
        if (host.dataset.path !== path) {
          // Renamed: the buttons must act on the new path.
          host.dataset.path = path;
          delete host.dataset.key;
        }
        renderLessonEnd(host, lessonEnd(lessons, progress, path), {
          setDone: done => actions.setDone(path, done),
          open: next => actions.open(next, false),
          home: () => actions.home()
        });
      });
    }
    tracker.widgetAdded.connect((_, nb) => {
      void nb.context.ready.then(() => nb.revealed).then(() => drawLessonEnds());
      // A rename can make a notebook a lesson, or stop it being one.
      nb.context.pathChanged.connect(() => redraw());
    });

    // ----- Finding the lessons -----
    let generation = 0;

    async function readLesson(path: string, force: boolean): Promise<ILessonInfo | null> {
      const model = await contents.get(path, { content: true, type: 'notebook' });
      return lessonFromNotebook(path, model.content, force);
    }

    async function scan(): Promise<ILessonInfo[]> {
      const notebooks: string[] = [];
      let dirs: Array<{ path: string; depth: number }> = [{ path: '', depth: 0 }];
      while (dirs.length && notebooks.length < MAX_SCAN_NOTEBOOKS) {
        const next: Array<{ path: string; depth: number }> = [];
        for (const dir of dirs) {
          let listing;
          try {
            listing = await contents.get(dir.path, { content: true });
          } catch {
            continue;
          }
          const items = (listing.content ?? []) as Array<{
            name: string;
            path: string;
            type: string;
            size?: number;
          }>;
          for (const item of items) {
            if (item.type === 'directory') {
              if (dir.depth < MAX_SCAN_DEPTH && searchFolder(item.name)) {
                next.push({ path: item.path, depth: dir.depth + 1 });
              }
            } else if (
              item.type === 'notebook' &&
              !item.name.startsWith('.') &&
              (item.size ?? 0) <= MAX_SCAN_BYTES &&
              notebooks.length < MAX_SCAN_NOTEBOOKS
            ) {
              notebooks.push(item.path);
            }
          }
        }
        dirs = next;
      }
      const found: ILessonInfo[] = [];
      // A few at a time, so a large folder does not flood the server.
      for (let i = 0; i < notebooks.length; i += 6) {
        const batch = await Promise.all(
          notebooks.slice(i, i + 6).map(p => readLesson(p, false).catch(() => null))
        );
        batch.forEach(l => l && found.push(l));
      }
      return found.sort((a, b) => naturalCompare(a.path, b.path));
    }

    /**
     * Read course.json, if there is one. `course` is null when there is none or
     * it cannot be used (then lessons are found by their marker instead);
     * `problems` says what is wrong with it either way.
     */
    async function fromCourseFile(): Promise<{
      course: { title?: string; lessons: ILessonInfo[]; entries: IManifestLesson[] } | null;
      problems: string[];
    }> {
      let text: string;
      try {
        // Look before reading, so a folder without one logs no "not found".
        const root = await contents.get('', { content: true });
        const names = ((root.content ?? []) as Array<{ name: string }>).map(i => i.name);
        if (!names.includes(MANIFEST)) {
          return { course: null, problems: [] };
        }
        const file = await contents.get(MANIFEST, { content: true, type: 'file', format: 'text' });
        text = String(file.content);
      } catch {
        return { course: null, problems: [] };
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        return { course: null, problems: [`It is not valid JSON (${why}).`] };
      }
      const problems = manifestProblems(json);
      const manifest = parseManifest(json);
      if (!manifest) {
        return { course: null, problems };
      }
      const listed = await Promise.all(
        manifest.lessons.map(async entry => {
          if (!entry.path.endsWith('.ipynb')) {
            return null; // manifestProblems already says so
          }
          const read = await readLesson(entry.path, true).catch(() => null);
          if (!read) {
            const at = manifestEntryNumber(json, entry.path);
            problems.push(`Entry ${at} in "lessons" ("${entry.path}") was not found: is the path right?`);
            return null;
          }
          return withManifest(read, entry);
        })
      );
      // Learners see only the lessons that open; the author sees why the rest do not.
      const found = listed.filter((l): l is ILessonInfo => !!l);
      // Whole-file problems first, then each entry's, in the file's order.
      const lessonNo = (p: string) => Number(/^Entry (\d+)/.exec(p)?.[1] ?? 0);
      problems.sort((a, b) => lessonNo(a) - lessonNo(b));
      return {
        course: { title: manifest.title, lessons: found, entries: manifest.lessons },
        problems
      };
    }

    async function discover(): Promise<void> {
      const mine = ++generation;
      const { course, problems } = await fromCourseFile();
      const found = course ? course.lessons : await scan();
      if (mine !== generation) {
        return;
      }
      courseProblems = problems;
      fromManifest = !!course;
      manifestTitle = course?.title;
      manifestEntries = new Map((course?.entries ?? []).map(e => [e.path, e]));
      lessons = found;
      const first = loading;
      loading = false;
      redraw();
      // The first time a course with lessons is opened, show its Lessons panel.
      if (first && lessons.length && !window.localStorage.getItem(shownKey)) {
        try {
          window.localStorage.setItem(shownKey, '1');
        } catch {
          // ignore
        }
        await app.restored;
        app.shell.activateById(LESSONS_PANEL_ID);
      }
    }

    /** A notebook was saved: it may have become, stopped being or changed as a lesson. */
    async function recheck(path: string): Promise<void> {
      if (fromManifest && !lessons.some(l => l.path === path)) {
        return;
      }
      const mine = generation;
      const read = await readLesson(path, fromManifest).catch(() => null);
      if (mine !== generation) {
        return;
      }
      // Keep course.json's own title and minutes for the lessons it lists.
      const info = read && withManifest(read, manifestEntries.get(path));
      const rest = lessons.filter(l => l.path !== path);
      if (info) {
        rest.push(info);
      }
      lessons = fromManifest
        ? lessons.map(l => (l.path === path && info ? info : l))
        : rest.sort((a, b) => naturalCompare(a.path, b.path));
      redraw();
    }

    let rescan = 0;
    contents.fileChanged.connect((_, change) => {
      const paths = [change.oldValue?.path, change.newValue?.path].filter(
        (p): p is string => !!p
      );
      const touchesCourse = paths.some(p => p === MANIFEST || p.endsWith('.ipynb'));
      // A renamed or moved lesson, or folder of lessons, keeps its progress.
      if (change.type === 'rename' && change.oldValue?.path && change.newValue?.path) {
        const from = change.oldValue.path;
        const to = change.newValue.path;
        const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);
        const old = Object.keys(progress).filter(p => under(p, from));
        const moved = movePaths(progress, from, to);
        if (moved !== progress) {
          progress = moved;
          const now = Object.keys(progress).filter(p => under(p, to));
          saveProgress(...old, ...now);
          redraw();
        }
      }
      const isFolder = change.newValue?.type === 'directory' || change.oldValue?.type === 'directory';
      if (!touchesCourse && !isFolder) {
        return;
      }
      if (change.type === 'save' && change.newValue?.path?.endsWith('.ipynb')) {
        void recheck(change.newValue.path);
        return;
      }
      // New, renamed, deleted or a changed course.json: look again, once things settle.
      window.clearTimeout(rescan);
      rescan = window.setTimeout(() => void discover(), 800);
    });

    // ----- Opening a lesson -----
    async function openLesson(path: string, resume: boolean): Promise<void> {
      const already = tracker.find(p => p.context.path === path);
      const widget = await app.commands.execute('docmanager:open', { path });
      const cell = progress[path]?.cell ?? 0;
      if (already || !resume || !cell || !(widget instanceof NotebookPanel)) {
        return;
      }
      await widget.context.ready;
      await widget.revealed;
      const target = widget.content.widgets[cell];
      if (target) {
        widget.content.activeCellIndex = cell;
        await widget.content.scrollToCell(target, 'start');
      }
    }

    // ----- Following the learner through a lesson -----
    /**
     * Note where the learner is in a lesson. Only scrolling moves the place
     * Resume goes back to: a lesson reopened after a reload starts at the top,
     * and that must not overwrite where they had got to.
     */
    function record(nb: NotebookPanel, scrolled: boolean): void {
      if (nb.isDisposed || !nb.isVisible) {
        return;
      }
      const path = nb.context.path;
      if (!lessons.some(l => l.path === path)) {
        return;
      }
      const outer = nb.content.outerNode;
      if (outer.clientHeight <= 0 || nb.content.viewportNode.offsetHeight <= 0) {
        return;
      }
      const fraction = scrollFraction(outer.scrollTop, outer.scrollHeight, outer.clientHeight);
      const before = progress[path];
      const cell = scrolled || !before ? topCellIndex(nb) : before.cell;
      progress = recordVisit(progress, path, fraction, cell, Date.now());
      const after: ILessonProgress = progress[path];
      saveProgress(path);
      // Only redraw when something the views show has changed.
      if (
        !before ||
        before.done !== after.done ||
        Math.round(before.fraction * 100) !== Math.round(after.fraction * 100)
      ) {
        redraw();
      }
    }

    tracker.widgetAdded.connect((_, nb) => {
      let timer = 0;
      let scrolled = false;
      const later = (fromScroll: boolean) => {
        scrolled ||= fromScroll;
        if (!timer) {
          timer = window.setTimeout(() => {
            timer = 0;
            record(nb, scrolled);
            scrolled = false;
          }, 400);
        }
      };
      nb.content.outerNode.addEventListener('scroll', () => later(true), { passive: true });
      void nb.context.ready.then(() => nb.revealed).then(() => later(false));
      nb.disposed.connect(() => window.clearTimeout(timer));
    });

    const followCurrent = () => {
      const w = app.shell.currentWidget;
      const next = w instanceof NotebookPanel ? w.context.path : undefined;
      if (next !== current) {
        current = next;
        redraw();
      }
      if (w instanceof NotebookPanel) {
        window.setTimeout(() => record(w, false), 400);
      }
    };
    app.shell.currentChanged?.connect(followCurrent);

    // ----- The course home, at the top of every launcher -----
    function relabelLaunchers(): void {
      for (const w of app.shell.widgets('main')) {
        if (w.node.querySelector(`:scope > .jp-Launcher .${HOME_CLASS}`)) {
          const label = lessons.length ? 'Home' : 'Launcher';
          if (w.title.label !== label && /^(Home|Launcher)$/.test(w.title.label)) {
            w.title.label = label;
          }
        }
      }
    }

    function addHome(content: HTMLElement): void {
      if (content.querySelector(`:scope > .${HOME_CLASS}`)) {
        return;
      }
      const host = document.createElement('div');
      host.className = HOME_CLASS;
      host.hidden = true;
      content.prepend(host);
      homes.add(host);
      renderHome(host, view(), actions, new Date());
      redraw();
    }

    function findLaunchers(): void {
      for (const host of [...homes]) {
        if (!host.isConnected) {
          homes.delete(host);
        }
      }
      for (const w of app.shell.widgets('main')) {
        // Only the launcher's own subtree, not a whole notebook's.
        const content = w.node.querySelector<HTMLElement>(
          ':scope > .jp-Launcher .jp-Launcher-content, :scope.jp-Launcher .jp-Launcher-content'
        );
        if (content) {
          addHome(content);
        }
      }
    }
    // The launcher draws itself with React, a moment after it is added, and may
    // draw again later (a new kernel, say); look again whenever the main area
    // or a launcher's content changes.
    let looking = 0;
    const watcher = new MutationObserver(() => {
      looking ||= requestAnimationFrame(() => {
        looking = 0;
        findLaunchers();
      });
    });
    void app.restored.then(() => {
      const main = document.getElementById('jp-main-dock-panel') ?? document.body;
      watcher.observe(main, { childList: true, subtree: true });
      findLaunchers();
    });

    // ----- Commands and the sidebar -----
    app.commands.addCommand(CMD_HOME, {
      label: 'Course Home',
      caption: 'Open the course home with your lessons and where you left off',
      execute: async () => {
        for (const w of app.shell.widgets('main')) {
          if (w.node.querySelector(':scope > .jp-Launcher, :scope.jp-Launcher')) {
            app.shell.activateById(w.id);
            return;
          }
        }
        await app.commands.execute('launcher:create');
      }
    });

    const hitLesson = (): HTMLElement | null =>
      app.contextMenuHitTest(n => !!(n as HTMLElement).dataset?.kgLesson) as HTMLElement | null;

    app.commands.addCommand(CMD_LESSON_DONE, {
      label: 'Lesson: Mark as Done',
      caption: 'Mark this lesson as done, or unmark it to start it over',
      isToggled: () => hitLesson()?.dataset.kgDone === 'true',
      isVisible: () => !!hitLesson(),
      execute: () => {
        const node = hitLesson();
        const path = node?.dataset.kgLesson;
        if (path) {
          actions.setDone(path, node?.dataset.kgDone !== 'true');
        }
      }
    });

    app.commands.addCommand(CMD_SHOW_LESSONS, {
      label: 'Show Lessons',
      caption: 'Open the Lessons panel',
      execute: () => app.shell.activateById(LESSONS_PANEL_ID)
    });

    // ----- The command bar along the top -----
    const bar = new Widget();
    bar.id = 'kg-command-bar';
    bar.addClass('kg-command-bar');
    bar.node.setAttribute('role', 'toolbar');
    bar.node.setAttribute('aria-label', 'Course');

    const burger = new MenuSvg({ commands: app.commands });
    burger.addClass('kg-burger-menu');
    // As with the theme button: Lumino shuts the menu on pointer-down, before
    // the click, so remember whether the press began with it open.
    let burgerOpenOnPress = false;
    window.addEventListener(
      'pointerdown',
      ev => {
        const button = bar.node.querySelector('.kg-cb-menu');
        if (button?.contains(ev.target as Node)) {
          burgerOpenOnPress = burger.isAttached;
        }
      },
      true
    );
    burger.aboutToClose.connect(() => {
      bar.node.querySelector('.kg-cb-menu')?.setAttribute('aria-expanded', 'false');
    });

    const openBurger = (anchor: HTMLElement) => {
      const wasOpen = burgerOpenOnPress || burger.isAttached;
      burgerOpenOnPress = false;
      if (wasOpen) {
        burger.close();
        return;
      }
      // Built on each open: other extensions may add menus after this one starts.
      burger.clearItems();
      burger.addItem({ command: CMD_HOME });
      burger.addItem({ command: CMD_SHOW_LESSONS });
      burger.addItem({ command: CMD_SEARCH });
      burger.addItem({ command: CMD_OPEN_FOLDER });
      burger.addItem({ type: 'separator' });
      const mode = readMode(document.body.dataset.kgMode);
      for (const menu of mainMenuBar(app)?.menus ?? []) {
        if (showMenu(menu.id, mode)) {
          burger.addItem({ type: 'submenu', submenu: menu });
        }
      }
      burger.addItem({ type: 'separator' });
      burger.addItem({ command: CMD_SIMPLE_MODE });
      const rect = anchor.getBoundingClientRect();
      burger.open(rect.left, rect.bottom + 4);
      anchor.setAttribute('aria-expanded', 'true');
    };

    const setCrumbs = buildCommandBar(bar.node, {
      openMenu: openBurger,
      home: () => actions.home(),
      search: () => void app.commands.execute(CMD_SEARCH),
      askGee: () => {
        if (app.commands.hasCommand(CMD_ASK_GEE)) {
          void app.commands.execute(CMD_ASK_GEE);
        }
      }
    });

    function updateCrumbs(): void {
      // Right after a reload nothing has focus yet: the visible tab stands in.
      const w = frontWidget(app);
      const isHome = !!w?.node.querySelector(':scope > .jp-Launcher, :scope.jp-Launcher');
      const path = w instanceof NotebookPanel ? w.context.path : undefined;
      const index = path ? lessons.findIndex(l => l.path === path) : -1;
      plainStatus?.refresh();
      setCrumbs(
        crumbs(
          view().title,
          index >= 0 ? lessons[index].title : undefined,
          index,
          lessons.length,
          w?.title.label || undefined,
          isHome
        )
      );
    }
    app.shell.add(bar, 'top', { rank: 150 });

    // ----- The plain status bar: "Saved 10 s ago · Lesson 1 of 8 · …" -----
    plainStatus = statusBar
      ? addPlainStatus(app, tracker, statusBar, path => {
          const i = lessons.findIndex(l => l.path === path);
          return i >= 0 ? `Lesson ${i + 1} of ${lessons.length}` : undefined;
        })
      : null;
    app.shell.currentChanged?.connect(updateCrumbs);
    // The tabs from last time come back after the lessons may have been drawn.
    void app.restored.then(updateCrumbs);

    // ----- Search: lessons, files and commands -----
    /** Every file in the course, read the first time the search opens. */
    let files: string[] | null = null;
    /** True once a change has made `files` out of date. */
    let stale = false;
    let listing: Promise<void> | null = null;
    /** Bumped on each change, so an older listing never overwrites a newer one. */
    let listGeneration = 0;
    async function listFiles(): Promise<string[]> {
      const found: string[] = [];
      let dirs: Array<{ path: string; depth: number }> = [{ path: '', depth: 0 }];
      while (dirs.length && found.length < MAX_SEARCH_FILES) {
        const next: Array<{ path: string; depth: number }> = [];
        for (const dir of dirs) {
          let list;
          try {
            list = await contents.get(dir.path, { content: true });
          } catch {
            continue;
          }
          for (const item of (list.content ?? []) as Array<{ name: string; path: string; type: string }>) {
            if (item.name.startsWith('.')) {
              continue;
            }
            if (item.type === 'directory') {
              if (dir.depth < MAX_SEARCH_DEPTH && searchFolder(item.name)) {
                next.push({ path: item.path, depth: dir.depth + 1 });
              }
            } else if (found.length < MAX_SEARCH_FILES) {
              found.push(item.path);
            }
          }
        }
        dirs = next;
      }
      return found.sort(naturalCompare);
    }
    /** List the files if there is no up-to-date list yet or on its way. */
    function ensureFiles(): void {
      if ((files && !stale) || listing) {
        return;
      }
      stale = false;
      const mine = ++listGeneration;
      listing = listFiles()
        .then(found => {
          if (mine === listGeneration) {
            files = found;
            searchBox.refresh();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (mine === listGeneration) {
            listing = null;
          }
        });
    }
    contents.fileChanged.connect((_, change) => {
      // Saving a file the list already has changes nothing here (autosave).
      const saved = change.newValue?.path;
      if (change.type === 'save' && saved && files?.includes(saved)) {
        return;
      }
      // Keep the old list until the new one is in, so open results don't empty.
      stale = true;
      listGeneration++;
      listing = null;
      if (searchBox.isOpen) {
        ensureFiles();
      }
    });

    function searchItems(): ISearchItem[] {
      const items: ISearchItem[] = lessons.map((l, i) => ({
        kind: 'lesson',
        id: l.path,
        label: l.title,
        detail: lessonNumber(i, lessons.length),
        alt: splitPath(l.path).name
      }));
      const lessonPaths = new Set(lessons.map(l => l.path));
      for (const path of files ?? []) {
        if (!lessonPaths.has(path)) {
          const { name, folder } = splitPath(path);
          items.push({ kind: 'file', id: path, label: name, detail: folder || undefined });
        }
      }
      // Commands as the menus offer them: a curated set, with the menu path.
      const seen = new Set<string>();
      const add = (id: string, args: ReadonlyJSONObject, detail: string | undefined) => {
        if (id === CMD_SEARCH) {
          return;
        }
        let label = '';
        try {
          if (!app.commands.isVisible(id, args) || !app.commands.isEnabled(id, args)) {
            return;
          }
          label = app.commands.label(id, args);
        } catch {
          return;
        }
        label = label.replace(/…$|\.\.\.$/, '').trim();
        const key = `${label}\n${detail ?? ''}`;
        if (label && !seen.has(key)) {
          seen.add(key);
          items.push({ kind: 'command', id, label, detail, args });
        }
      };
      add(CMD_HOME, {}, undefined);
      add(CMD_SHOW_LESSONS, {}, undefined);
      add(CMD_SIMPLE_MODE, {}, undefined);
      add(CMD_SLIDES, {}, undefined);
      const walk = (menu: Menu, trail: string[], depth: number) => {
        for (const item of menu.items) {
          if (item.type === 'command') {
            add(item.command, item.args, trail.join(' › '));
          } else if (item.type === 'submenu' && item.submenu && depth < 3) {
            walk(item.submenu, [...trail, item.submenu.title.label.replace(/_/g, '')], depth + 1);
          }
        }
      };
      const mode = readMode(document.body.dataset.kgMode);
      for (const menu of mainMenuBar(app)?.menus ?? []) {
        if (showMenu(menu.id, mode)) {
          walk(menu, [menu.title.label.replace(/_/g, '')], 0);
        }
      }
      return items;
    }

    const searchBox = new SearchBox(searchItems, hit => {
      if (hit.kind === 'lesson') {
        actions.open(hit.id, lessonStatus(progress[hit.id]) === 'started');
      } else if (hit.kind === 'file') {
        void app.commands.execute('docmanager:open', { path: hit.id });
      } else {
        void app.commands.execute(hit.id, (hit.args ?? {}) as ReadonlyJSONObject);
      }
    });

    app.commands.addCommand(CMD_SEARCH, {
      label: 'Search Lessons, Files and Commands…',
      caption: 'Find a lesson, a file or a command',
      execute: () => {
        searchBox.open();
        ensureFiles();
      }
    });
    app.commands.addKeyBinding({ command: CMD_SEARCH, keys: ['Accel K'], selector: 'body' });

    app.shell.add(panel, 'left', { rank: 50 });
    restorer?.add(panel, LESSONS_PANEL_ID);
    renderPanel(panel.node, view(), actions);
    void app.restored.then(() => discover());
  }
};

/**
 * In koolGee, says once per new version that a newer koolGee is out, and how to get it
 * (the installer's download page, or the pip / uv command). The koolgee server extension
 * answers `koolgee/update`; where there is none (JupyterLite, plain JupyterLab) nothing shows.
 * Turned off by the "Check for koolGee updates" setting.
 */
const updateNoticePlugin: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-course-kit:update-notice',
  description: 'Tells the user when a newer koolGee is available.',
  autoStart: true,
  optional: [ISettingRegistry],
  activate: (app: JupyterFrontEnd, registry: ISettingRegistry | null) => {
    const check = async (): Promise<void> => {
      if (registry) {
        try {
          const settings = await registry.load(PLUGIN_ID);
          if (settings.composite.checkForUpdates === false) {
            return;
          }
        } catch {
          // No settings: check anyway.
        }
      }
      const status = await fetchUpdateStatus(app.serviceManager.serverSettings);
      if (!status) {
        return;
      }
      let last: string | null = null;
      try {
        last = window.localStorage.getItem(LAST_ANNOUNCED_KEY);
      } catch {
        // Storage blocked: announce anyway.
      }
      if (!shouldAnnounce(status, last)) {
        return;
      }
      const brand = PageConfig.getOption('courseKitBrandName') || 'koolGee';
      const notice = updateNotice(status, brand);
      const action = notice.action;
      Notification.info(notice.message, {
        autoClose: false,
        actions: action
          ? [
              {
                label: action.label,
                callback: () => {
                  if (action.kind === 'open') {
                    window.open(action.value, '_blank', 'noopener');
                  } else {
                    void navigator.clipboard
                      ?.writeText(action.value)
                      .then(() => Notification.success('Copied', { autoClose: 2000 }));
                  }
                }
              }
            ]
          : []
      });
      try {
        window.localStorage.setItem(LAST_ANNOUNCED_KEY, status.latest ?? '');
      } catch {
        // Storage blocked: it may show again next time.
      }
    };
    void app.restored.then(check);
  }
};

export default [
  plugin,
  branding,
  themes,
  icons,
  themeToggle,
  markdownPreview,
  simpleMode,
  desktopApp,
  courseNav,
  notebookToolbar,
  slideMode,
  sidebarLabels,
  askGee,
  updateNoticePlugin
];
