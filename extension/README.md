# jupyterlab-course-kit

A JupyterLab / JupyterLite extension for course notebooks:

- **▶ play button on each cell** that has narration attached
- **Play lesson** button in the notebook toolbar that narrates every cell in order
- **Run button on every code cell**, with a plain status next to it (`Running…`, `Ran in 0.3 s`,
  `Error`, `Stopped`); while a cell runs, the same button stops it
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

The extension adds two themes, shown in Settings → Theme under your brand name
(for example **Course Lab Light** and **Course Lab Dark**). The sun / moon button in the top bar
switches between them. They restyle JupyterLab's colours, fonts, corners, tabs and side bars;
picking a stock JupyterLab theme in the same menu brings the stock look back.

- `style/theme.css` holds the colours and fonts. To rebrand, change the `--jp-brand-color*`
  values in its light and dark blocks.
- `style/chrome.css` holds the frame (tabs, side bars, panels). It names JupyterLab's own
  classes, so look the app over after a JupyterLab upgrade.
- Settings store the themes as `Course Kit Light` and `Course Kit Dark`. The Course Lab
  distribution makes them the default in `config/settings/overrides.json`.

The notebook and side bar icons are replaced as well, and when a logo is configured the loading
screen shows it instead of the Jupyter planet.

## Settings

Settings → Settings Editor → Course Kit: narration speed and language (e.g. `en-US`, `fr-FR`),
and whether code cells show the Run button.

## Build

```bash
pip install "jupyterlab>=4,<5" build
jlpm install
jlpm build
pip install .          # installs into JupyterLab, and into JupyterLite builds
```
