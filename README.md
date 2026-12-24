# My Course: JupyterLite site with narrated cells

A browser-only course site. Students open a link and get JupyterLab with Python running in the
browser (Pyodide). There's nothing to install and no server to run.

```
course-site/
├── content/                         ← your lessons (everything here appears in the file browser)
│   ├── lesson-01-html-and-css.ipynb
│   └── audio/welcome.mp3
├── extension/                       ← the Course Kit extension (▶ buttons + course theme)
├── distribution/                    ← "koolGee": desktop JupyterLab + Course Kit + branding
├── service/                         ← the Gee service: accounts, AI keys and usage limits for Ask Gee
├── ui-tests/                        ← browser tests for koolGee
├── jupyter_lite_config.json
├── overrides.json                   ← default settings of the web version
├── requirements.txt
├── scripts/                         ← shipping, the Windows installer build, install checks
└── .github/workflows/               ← checks for every pull request, publishing to GitHub Pages,
                                        and koolGee releases
```

## koolGee on your own computer

koolGee is the same course experience as a desktop app, with a real Python on the student's
computer instead of one in the browser. Install it any of these ways:

- **Windows:** download `koolGee-Setup-<version>.exe` from the
  [latest release](https://github.com/mjbrv/koolgee/releases/latest) and run it.
  koolGee then opens from the Start menu, in its own window.
- **pip:** `pip install koolgee`, then `koolgee`
- **uv:** `uv tool install koolgee`, or add `koolgee` to a course project and run `uv sync`

Details, including updates, are in [distribution/README.md](distribution/README.md); making a
release is in [docs/RELEASING.md](docs/RELEASING.md).

## Ask Gee, the AI helper

koolGee has a chat on the right, **Ask Gee**, that can see the open notebook. A learner can
ask about the notebook or about one cell (the **Gee** button on a cell, or **Ask Gee to help**
under an error), and Gee can explain code, edit a cell, add or delete cells, run a cell and
write a new notebook. Every change is shown first, added lines in green and removed lines in
red, and nothing changes until the learner presses **Accept**.

Learners sign in with an account. The AI keys (Claude, OpenAI, Gemini), the accounts and each
plan's weekly and monthly allowance live in the **Gee service**, which you host:
[service/README.md](service/README.md). Until koolGee is told where that service is
(`KOOLGEE_GEE_URL`, or `DEFAULT_SERVICE_URL` in `distribution/koolgee/gee.py`), Ask Gee stays
hidden. It is part of desktop koolGee only, not the JupyterLite site.

## Publish on GitHub Pages

1. Create a new GitHub repository and push this folder to its `main` branch.
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Each push builds and publishes the site, usually in about 3 minutes. It will be at
   `https://<your-user>.github.io/<repo>/`.

To link students straight to a lesson:
`https://<your-user>.github.io/<repo>/lab/index.html?path=lesson-01-html-and-css.ipynb`

## Build and preview on your own computer

You need Python 3.10+ and Node.js 20+.

```bash
pip install -r requirements.txt
cd extension && jlpm install && jlpm build && pip install . && cd ..
jupyter lite build
python -m http.server 8000 --directory _output
```

Then open <http://localhost:8000/lab/index.html?path=lesson-01-html-and-css.ipynb>.

The Course Kit also works in regular JupyterLab once `pip install ./extension` has run. Use
`jupyter lab content/` to write lessons with a normal Python kernel, then publish them with JupyterLite.

## Tests

Every pull request runs these, and the site is published only if they pass
(`.github/workflows/checks.yml`). To run them yourself, after the build steps above:

```bash
pip install "./distribution[desktop]" "pytest-jupyter[server]"
cd extension && jlpm test && cd ..       # text and title logic
python -m pytest distribution/tests      # launcher, desktop app, updates, file listing, shipped settings
cd service && pip install -e ".[test]" && python -m pytest && cd ..   # the Gee service
cd ui-tests && npm ci && npx playwright install chromium && npm test
```

The browser tests (`ui-tests/`) start the installed koolGee on a throwaway folder with its
own settings, so they never touch your lessons or preferences. They test what is *installed*:
after changing the extension, build and `pip install ./extension` again first. Set
`KOOLGEE_PYTHON` to use a Python other than the one on your PATH.

When you fix a bug, add a test that fails without the fix.

## Writing lessons

### Narration (the ▶ button)
Right-click any cell, then choose:
- **Narration: Attach Audio File…** and enter a path relative to the notebook, e.g. `audio/step1.mp3`.
  Put the file in `content/audio/`. mp3, wav, ogg, m4a, aac, webm and flac all work.
- **Narration: Read Aloud Text…** to have the browser's built-in voice read your text aloud.
  Leave the text empty to read the cell's own content.
- **Narration: Remove**

This is stored in the cell metadata, so you can also edit it directly:

```json
"course": { "audio": "audio/step1.mp3" }
"course": { "narration": "Text the browser reads aloud." }
"course": { "narration": true }
```

Blue buttons play recorded audio files. Teal buttons use read-aloud. You can change the voice speed and
language under **Settings → Settings Editor → Course Kit**. Read-aloud voices depend on the
student's browser and operating system, so record audio files if you need a consistent voice.

While narration is in use, a **player bar** sits under the lesson with previous, play / pause and
next, the part you are on, progress through the lesson and a speed button. A lesson's parts are its
cells that have narration, in order; the bar names each one after its heading (or its bold lead-in,
or its first words), so a clear heading on each narrated cell makes the bar easier to follow.

Notebooks marked as lessons also get a slim **progress strip** along the top, with or without
narration: the part you are reading (each `#` or `##` heading starts a part) and how far down the
lesson you are. Mark a notebook by right-clicking it → **Lesson: Mark This Notebook as a Lesson**,
which adds `"course": {"lesson": true}` to the notebook's metadata. Students' own notebooks have no
marker, so they never get the strip.

`content/audio/welcome.mp3` is only a placeholder chime. Replace it with your own recording.

### Listing the lessons: `course.json`

The Lessons panel, the course home and the breadcrumb need to know which notebooks are lessons and in
what order. There are two ways to tell them:

- **Mark each lesson** (right-click → **Lesson: Mark This Notebook as a Lesson**). Lessons are then
  listed in file-name order, so name them `lesson-01-…`, `lesson-02-…`. Notebooks up to two folders
  deep are found.
- **List them in a `course.json`** at the top of the folder (`content/` here). Use this when the order
  is not the file-name order, when lessons sit deeper in folders, or to set the course's name. A
  `course.json` wins over the markers: only the notebooks it lists are lessons, even unmarked ones.

```json
{
  "$schema": "https://raw.githubusercontent.com/mjbrv/koolgee/main/docs/course.schema.json",
  "title": "AI Engineering",
  "lessons": [
    "intro.ipynb",
    { "path": "rag/01-basics.ipynb", "title": "Retrieval basics", "minutes": 30 },
    "rag/02-evaluation.ipynb"
  ]
}
```

| Field | Required | What it does |
|---|---|---|
| `title` | no | The course's name. Defaults to the folder's name. |
| `lessons` | yes | The lessons, in order. Each is a notebook path from the top of the folder, or an object: |
| `lessons[].path` | yes | The notebook's path, ending in `.ipynb`. |
| `lessons[].title` | no | The title to show. Defaults to the notebook's `course.title` metadata, then its first heading, then its file name. |
| `lessons[].minutes` | no | About how long it takes. Defaults to the notebook's `course.minutes` metadata, then an `≈ 20 min` on its title card. |
| `$schema` | no | The line above. With it, VS Code, Cursor and other editors check the file and suggest fields as you type. |

Nothing else is allowed. The full rules are in [docs/course.schema.json](docs/course.schema.json).
If the file has a problem — not valid JSON, an unknown field, a path that is not a notebook, does
not exist or is listed twice — the Lessons panel says what is wrong under the course's name, naming
each entry by its place in `lessons`. When it cannot be read
at all, lessons are found by their markers instead. The panel looks again whenever `course.json` is
saved.

Learners' progress is kept by lesson path, and follows a lesson when it is renamed or moved inside
koolGee. Editing a path in `course.json` by hand starts that lesson's progress over.

### Slides for a notebook

Add a web page named after the notebook, and the notebook gets a
**Notebook | Slides** switch in its toolbar (also Alt+S, or Ctrl+Option+S on a Mac):

```
my-course/
  module_01/
    lab.ipynb
  slides/
    module_01/
      lab.slides.html
```

The `slides` folder sits at the top of the course and repeats its folders. The page can also sit
right beside the notebook; if there are both, the one beside it is used.


- Every element with `class="slide"` is one slide, shown at 16:9. Elements with `class="notes"`
  are hidden. A page without slides is shown whole.
- → and Space go on, ← goes back, Home and End jump, Esc returns to the notebook. Going on from
  the last slide returns to the notebook too, which suits a recording. The notebook keeps its
  kernel, outputs and place.
- Move the mouse or tap for a control bar; **Show in tab** there keeps the sidebar and toolbar in view.
- The file is read again each time the slides open. After adding one from another program, click
  back into koolGee and the switch appears.
- Slides run in a sandbox: scripts work, but they cannot reach koolGee, its files or the kernel.
  So put CSS and images inside the page (images as `data:` URIs) or link them from the web;
  relative links to files in the course do not load.
- If a link leads out of the slides, the control bar stays in view as the way back.
- Renaming or moving a notebook does not do the same to its slides.

### Styled content
These classes work in **Markdown cells** and in `%%html` cells:

| Class | What it looks like |
|---|---|
| `course-hero` | gradient title banner (use `course-badge` spans inside) |
| `course-card` | bordered card |
| `course-tip` / `course-note` / `course-warning` | teal / blue / amber call-out boxes |
| `course-grid` | responsive grid of cards |
| `course-objectives` | numbered learning objectives (`<ol class="course-objectives">`) |

To change colours and fonts for the whole course, edit `extension/style/index.css`, then rebuild.

Markdown cells remove `<style>` and `<script>` tags for safety, but inline `style="…"` and `class="…"`
work. For custom CSS, use a `%%html` cell (and scope rules under a class) or the lesson's
`show_html()` helper, which keeps CSS in a sandbox.

## Things to know about JupyterLite

- Student edits are saved **in their browser** only. To keep their work, they should use
  File → Download.
- The first launch downloads Python (a few MB), so it takes a few seconds.
- `%pip install <package>` works for pure-Python packages and for packages ported to Pyodide
  (numpy, pandas, matplotlib and others).
