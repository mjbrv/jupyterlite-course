# jupyterlab-course-kit

A JupyterLab / JupyterLite extension for course notebooks:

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
  `Ran in 0.3 s`, `Error`, `Stopped`); while a cell runs, the same button stops it. A markdown cell being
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
(for example **Course Lab Light**, **Course Lab Sepia**, **Course Lab Sage** and
**Course Lab Dark**). Sepia (warm paper) and Sage (soft green) are reading variants of Light.
The theme button in the top bar shows the current theme's icon and opens a dropdown of these
four only. They restyle JupyterLab's colours, fonts, corners, tabs and side bars; picking a stock
JupyterLab theme in Settings → Theme brings the stock look back.

- `style/theme.css` holds the colours and fonts. To rebrand, change the `--jp-brand-color*`
  values in its light, dark, sepia and sage blocks.
- `style/chrome.css` holds the frame (tabs, side bars, panels). It names JupyterLab's own
  classes, so look the app over after a JupyterLab upgrade.
- Settings store the themes as `Course Kit Light`, `Course Kit Sepia`, `Course Kit Sage` and
  `Course Kit Dark`. The Course Lab
  distribution makes them the default in `config/settings/overrides.json`.

The notebook and side bar icons are replaced as well, and when a logo is configured the loading
screen shows it instead of the Jupyter planet.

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
