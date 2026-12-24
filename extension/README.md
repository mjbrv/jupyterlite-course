# jupyterlab-course-kit

The JupyterLab / JupyterLite extension behind [koolGee](https://pypi.org/project/koolgee/), which
turns JupyterLab into a place to take a course. `pip install koolgee` installs it, with koolGee's
settings; install it on its own to add it to any JupyterLab 4.

Around the course:

- **Course home** at the top of the launcher: a card to continue where you left off, and a card per
  lesson with its progress. Lessons come from a `course.json` (see
  [Listing the lessons](https://github.com/mjbrv/koolgee#listing-the-lessons-coursejson) and
  [its schema](https://github.com/mjbrv/koolgee/blob/main/docs/course.schema.json)) or from notebooks marked as lessons
- **Lessons panel** in the left side bar, listing the course's lessons and how far you are in each
- **Mark lesson complete** card at the end of every lesson: reaching the end shows how far you read,
  but a lesson counts as done only when you press the button (or right-click it in the Lessons panel →
  **Lesson: Mark as Done**). Once done, the card offers the next lesson not done yet, or the course
  home when every lesson is, and a **Mark as not done** link
- **Labelled side bar** in Simple mode: each icon on the left carries its name (Lessons, Files,
  Running, Contents…). The chevron at the bottom folds it back to icons; View → **Sidebar Labels** does
  the same. The choice is kept in the browser
- **Command bar** across the top: the menu, a course and lesson breadcrumb, and **Ctrl K** search over
  lessons, files and commands
- **Simple / Full mode**: Simple hides the tools a learner does not need; Full brings back all of
  JupyterLab
- **Friendlier notebook toolbar** in Simple mode: labelled **Run all** (it becomes **Stop** while code
  runs) and **Restart** buttons, the rest in a **⋯** menu, and a kernel pill ("Python ready",
  "Running…", "Disconnected – reconnect") in place of the kernel name and circle
- **Plain status bar** in Simple mode: "Saved 10 s ago · Lesson 1 of 8 · 3 of 8 cells run" in place
  of the stock numbers and icons
- **Reading themes**: Light, Sepia, Sage and Dark (see [Themes](#themes))
- **Markdown preview** as its own tab, from the right-click menu of markdown files and tabs
- **Update notice** once per new koolGee version, when run inside koolGee

In notebooks:

- **Slides for a notebook**: `lab.slides.html` next to `lab.ipynb`, or in the same place under the
  course's `slides` folder, adds a **Notebook | Slides** switch to its toolbar (Alt+S, or
  Ctrl+Option+S on a Mac) that shows the slides full window or in the tab, and goes back to the
  notebook as it was
- **Friendlier errors**: an error output gets a plain-language explanation with the line it happened
  on, and the full traceback folded under it; outputs get a Copy button
- **▶ play button on each cell** that has narration attached
- **Play lesson** button in the notebook toolbar that narrates every cell in order. It only shows on
  notebooks that have narration, so a notebook without any carries no narration controls
- **Narration player bar** docked under the lesson while narration is in use: previous, play / pause,
  next, which part you are on (`3 of 14` and its heading), progress through the lesson, and a speed
  button. Pressing the part's name scrolls to it
- **Lesson progress strip** along the top of notebooks marked as lessons, whether or not narration is
  used: the part you are reading (`4 of 8` and its `#` or `##` heading) and how far down the lesson you
  are. A notebook is a lesson only when its own metadata says so, `"course": {"lesson": true}`;
  right-click a notebook → **Lesson: Mark This Notebook as a Lesson** to add or remove the marker.
  Its **×** hides it on that open notebook; it comes back when the notebook is reopened, or from
  right-click → **Lesson: Show Progress Strip**
- **Opening a notebook leaves it unchanged**, even when it was saved with another kernel's name (another
  Python, or Pyodide in JupyterLite): the kernel details JupyterLab writes on first connecting are not
  counted as an edit. Choosing another kernel later still is
- **Run button beside every code cell**, left of the editor, with a plain status under it (`Running…`,
  `Ran in 0.3 s`, `Error`, `Stopped`, or `Skipped` for a cell Run all never reached because one above
  it failed); while a cell runs, the same button stops it. A markdown cell being
  edited gets a **Render** button there instead, which goes away once the cell is rendered. The cell's
  narration button sits under these. The buttons show on the cell under the pointer and on the selected
  cell (and while the cell runs or is narrated), and stay at the top of the part of a tall cell that is in
  view; the cell's number (`[1]:`) always shows, at the bottom of that part
- **Course theme** CSS classes (`course-hero`, `course-card`, `course-tip`, `course-note`,
  `course-warning`, `course-grid`, `course-objectives`, `course-badge`) usable in Markdown and `%%html` cells

## Attaching narration to a cell

Right-click a cell and choose **Narration: Attach Audio File…** or **Narration: Read Aloud Text…**,
or edit the cell metadata directly (Property Inspector → Cell metadata):

```json
{ "course": { "audio": "audio/intro.mp3" } }          // an audio file next to the notebook, or a URL
{ "course": { "narration": "Text to read aloud." } }  // the browser's voice reads this text
{ "course": { "narration": true } }                   // the browser's voice reads the cell's own text
```

Supported audio: mp3, wav, ogg, m4a, aac, webm, flac.

## Themes

The extension adds four themes, shown in Settings → Theme under your brand name
(for example **koolGee Light**, **koolGee Sepia**, **koolGee Sage** and
**koolGee Dark**). Sepia (warm paper) and Sage (soft green) are reading variants of Light.
The theme button in the top bar shows the current theme's icon and opens a dropdown of these
four only. They restyle JupyterLab's colours, fonts, corners, tabs and side bars; picking a stock
JupyterLab theme in Settings → Theme brings the stock look back.

- `style/theme.css` holds the colours and fonts. To rebrand, change the `--jp-brand-color*`
  values in its light, dark, sepia and sage blocks.
- `style/chrome.css` holds the frame (tabs, side bars, panels). It names JupyterLab's own
  classes, so look the app over after a JupyterLab upgrade.
- `style/popup.css` holds the look of every pop-up window, JupyterLab's own dialogs included and under
  any theme. To add a pop-up, use the functions in `src/popup.ts` rather than JupyterLab's `showDialog`.
- Settings store the themes as `Course Kit Light`, `Course Kit Sepia`, `Course Kit Sage` and
  `Course Kit Dark`. The koolGee
  distribution makes them the default in `config/settings/overrides.json`.

The notebook and side bar icons are replaced as well, and when a logo is configured the loading
screen shows it instead of the Jupyter planet. The browser tab icon is replaced when `courseKitFavicon` is
set in the page config (`courseKitFaviconBusy` is the version shown while code runs).

## Settings

Settings → Settings Editor → Course Kit: narration speed and language (e.g. `en-US`, `fr-FR`),
and whether to show the narration player bar, the lesson progress strip and the Run button on code cells. The speed applies to
audio files and read-aloud text alike; the bar's speed button changes the same setting.

## Build

```bash
pip install "jupyterlab>=4,<5" build
jlpm install
jlpm build
pip install .          # installs into JupyterLab, and into JupyterLite builds
```
