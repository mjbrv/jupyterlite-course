# jupyterlab-course-kit

A JupyterLab / JupyterLite extension for course notebooks:

- **▶ play button on each cell** that has narration attached
- **Play lesson** button in the notebook toolbar that narrates every cell in order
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

## Settings

Settings → Settings Editor → Course Kit: narration speed and language (e.g. `en-US`, `fr-FR`).

## Build

```bash
pip install "jupyterlab>=4,<5" build
jlpm install
jlpm build
pip install .          # installs into JupyterLab, and into JupyterLite builds
```
