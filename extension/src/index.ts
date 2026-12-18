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
 */
import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { InputDialog, IThemeManager, Notification } from '@jupyterlab/apputils';
import { Cell } from '@jupyterlab/cells';
import { PageConfig, PathExt } from '@jupyterlab/coreutils';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { Widget } from '@lumino/widgets';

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

/** Turn markdown / HTML / code into something sensible to read aloud. */
function toSpeakableText(src: string): string {
  return src
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^%%?\w+.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, '')
    .replace(/[#*_`>|~]+/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Chrome stops long utterances after ~15s, so speak in sentence-sized pieces. */
function splitIntoChunks(text: string, max = 180): string[] {
  const sentences = text.split(/(?<=[.!?;:])\s+/);
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    if ((current + ' ' + s).trim().length > max && current) {
      chunks.push(current.trim());
      current = s;
    } else {
      current = (current + ' ' + s).trim();
    }
  }
  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks;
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
        }
        updateButton(panel, cell);
      }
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

    // JupyterLab titles look like "JupyterLab", "JupyterLab (workspace)" or
    // "<document> - JupyterLab". Only that app-name segment is replaced, so a
    // document called "JupyterLab-tips.ipynb" keeps its name.
    const APP_NAME = /(^| - )JupyterLab(?= \(|$)/;
    const applyTitle = (): void => {
      if (!name) {
        return;
      }
      const next = document.title.replace(
        APP_NAME,
        (_match, prefix: string) => prefix + name
      );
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

const LIGHT_THEME = 'JupyterLab Light';
const DARK_THEME = 'JupyterLab Dark';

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
      const target = isDark() ? LIGHT_THEME : DARK_THEME;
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

export default [plugin, branding, themeToggle];
