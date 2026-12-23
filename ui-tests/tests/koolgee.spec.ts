import { expect, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';
import { showFileBrowser } from './helpers';

/** Open koolGee, optionally on a notebook, with a clean layout. */
async function open(page: Page, notebook = ''): Promise<void> {
  const path = notebook ? `/lab/tree/${notebook}` : '/lab';
  await page.goto(`${path}?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  await showFileBrowser(page);
}

const cells = (page: Page) => page.locator('.jp-Notebook .jp-Cell');

test('shows the brand instead of JupyterLab', async ({ page }) => {
  await open(page);
  await expect(page.locator('#jp-MainLogo img.ck-brand-logo')).toHaveAttribute(
    'alt',
    'koolGee'
  );
  await expect(page).toHaveTitle(/koolGee/);
  await expect(page).not.toHaveTitle(/JupyterLab/);
});

test('shows the brand in the browser tab, idle and busy', async ({ page }) => {
  await open(page);
  const shown = page.locator('link[rel="icon"]');
  await expect(shown).toHaveCount(1);
  await expect(shown).toHaveClass(/idle/);
  await expect(shown).toHaveAttribute('href', /^data:image\/svg\+xml,.*koolGee%3C/);

  const setBusy = () =>
    page.evaluate(() => {
      (window as any).ckBusy = (window as any).jupyterapp.status.setBusy();
    });
  await setBusy();
  await expect(shown).toHaveClass(/busy/);
  await expect(shown).toHaveAttribute('href', /^data:image\/svg\+xml,.*is%20busy%3C/);

  await page.evaluate(() => (window as any).ckBusy.dispose());
  await expect(shown).toHaveClass(/idle/);
});

test('picks a Course Kit theme from the top-bar dropdown', async ({ page }) => {
  await open(page);
  const html = page.locator('html');
  const button = page.getByRole('button', { name: 'Choose a theme' });
  const menu = page.locator('.ck-theme-menu');
  const pick = async (label: string) => {
    await button.click();
    await menu
      .getByRole('menuitemcheckbox', { name: label, exact: true })
      .click();
  };

  await expect(html).toHaveAttribute('data-ck-theme', 'light');
  await button.click();
  // Only the Course Kit themes, never the stock JupyterLab ones.
  await expect(menu.getByRole('menuitemcheckbox')).toHaveText([
    'Light',
    'Sepia',
    'Sage',
    'Dark'
  ]);
  // A second click on the button closes the menu instead of reopening it.
  await button.click();
  await expect(menu).toBeHidden();
  await button.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await pick('Sepia');
  await expect(html).toHaveAttribute('data-ck-theme', 'light');
  await expect(html).toHaveAttribute('data-ck-variant', 'sepia');
  await pick('Dark');
  await expect(html).toHaveAttribute('data-ck-theme', 'dark');
  await expect(html).not.toHaveAttribute('data-ck-variant', /.*/);
  await pick('Light');
  await expect(html).toHaveAttribute('data-ck-theme', 'light');
  await expect(html).not.toHaveAttribute('data-ck-variant', /.*/);
});

test('lists .env but not .git in the file browser', async ({ page }) => {
  await open(page);
  const files = page.locator('.jp-DirListing-itemName');
  await expect(files.getByText('.env', { exact: true })).toBeVisible();
  await expect(files.getByText('.git', { exact: true })).toHaveCount(0);
});

test('opens the first lesson with its narration controls', async ({ page }) => {
  await open(page, 'lesson-01-html-and-css.ipynb');
  await expect(page.locator('.course-hero').first()).toBeVisible();
  await expect(page.locator('.jp-course-play').first()).toBeVisible();
  await expect(page.locator('.jp-course-lesson-btn')).toHaveText('Play lesson');
});

/**
 * Open a notebook, let its kernel connect, and check for a few seconds that its
 * tab never shows the unsaved-changes dot. JupyterLab writes the kernel's name
 * and language into the notebook once the kernel is up, so the check runs after
 * that and keeps watching instead of looking once.
 */
async function expectOpensUnchanged(page: Page, notebook: string): Promise<void> {
  await open(page, notebook);
  await expect(page.locator('.jp-Toolbar-kernelName')).toHaveText(
    'Python 3 (ipykernel)',
    { timeout: 60_000 }
  );
  await expect(
    page.locator('.kg-kernel-pill[data-kind="ready"]')
  ).toBeVisible({ timeout: 60_000 });
  const tab = page.locator('.lm-TabBar-tab', { hasText: notebook });
  await expect(tab).toHaveClass(/lm-mod-current/);
  for (let i = 0; i < 12; i++) {
    await expect(tab).not.toHaveClass(/jp-mod-dirty/, { timeout: 1 });
    await page.waitForTimeout(250);
  }
}

test('opens a lesson without marking it as changed', async ({ page }) => {
  await expectOpensUnchanged(page, 'lesson-01-html-and-css.ipynb');
});

test('opens a notebook saved with another kernel name unchanged', async ({
  page
}) => {
  // Like a lesson saved from another Python, or opened in JupyterLite.
  await expectOpensUnchanged(page, 'other-kernel.ipynb');
});

test('still marks a notebook as changed after an edit', async ({ page }) => {
  await open(page, 'other-kernel.ipynb');
  await expect(page.locator('.jp-Toolbar-kernelName')).toHaveText(
    'Python 3 (ipykernel)',
    { timeout: 60_000 }
  );
  const tab = page.locator('.lm-TabBar-tab', { hasText: 'other-kernel.ipynb' });
  await cells(page).nth(1).locator('.cm-content').click();
  await page.keyboard.type('# edited');
  await expect(tab).toHaveClass(/jp-mod-dirty/);
});

test('plays and stops a cell narration', async ({ page }) => {
  await open(page, 'smoke.ipynb');
  const cell = cells(page).first();
  const play = cell.locator('.jp-course-play');
  // Record real playback: the button alone would light up before the file loads.
  await page.evaluate(() => {
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const started = original.call(this);
      void started.then(() => {
        document.body.dataset.audioStarted = 'true';
      });
      return started;
    };
  });

  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect(cell).toHaveClass(/jp-course-playing/);
  await expect(page.locator('body')).toHaveAttribute(
    'data-audio-started',
    'true'
  );
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  // Cells without narration get no button.
  await expect(cells(page).nth(1).locator('.jp-course-play')).toHaveCount(0);
});

test('runs a cell, saves, and keeps the output after reopening', async ({
  page
}) => {
  await open(page, 'smoke.ipynb');
  const output = cells(page).nth(1).locator('.jp-OutputArea-output');
  await expect(output).toHaveCount(0);

  await cells(page).nth(1).locator('.cm-content').click();
  await page.keyboard.press('Control+Enter');
  await expect(output).toHaveText(/answer 42/, { timeout: 60_000 });

  const saved = page.waitForResponse(
    r => r.request().method() === 'PUT' && r.url().includes('smoke.ipynb')
  );
  await page.keyboard.press('Control+s');
  expect((await saved).ok()).toBe(true);

  await open(page, 'smoke.ipynb');
  await expect(output).toHaveText(/answer 42/);
});

test('runs a code cell from its Run button and reports the result', async ({
  page
}) => {
  await open(page, 'smoke.ipynb');
  // Only code cells get the button.
  await expect(cells(page).first().locator('.jp-course-run')).toHaveCount(0);

  const cell = cells(page).nth(1);
  const bar = cell.locator('.jp-course-runbar');
  await expect(bar.locator('.jp-course-run')).toHaveText('Run');
  await expect(bar.locator('.jp-course-run-status')).toHaveText('');

  // The button shows once the pointer is on its cell.
  await cell.hover();
  await bar.locator('.jp-course-run').click();
  await expect(cell.locator('.jp-OutputArea-output')).toHaveText(/answer 42/, {
    timeout: 60_000
  });
  await expect(bar).toHaveAttribute('data-state', 'done');
  await expect(bar.locator('.jp-course-run-status')).toHaveText(
    /^Ran in [\d.]+ s$/
  );
});

test('puts the Run button beside the cell, left of the editor', async ({
  page
}) => {
  await open(page, 'smoke.ipynb');
  const cell = cells(page).nth(1);
  const run = await cell.locator('.jp-course-run').boundingBox();
  const editor = await cell.locator('.jp-InputArea-editor').boundingBox();
  expect(run!.x + run!.width).toBeLessThanOrEqual(editor!.x);
  // Level with the editor, not above it.
  expect(run!.y).toBeGreaterThanOrEqual(editor!.y - 4);
});

test('shows the buttons of a cell only under the pointer or when it is selected', async ({
  page
}) => {
  await open(page, 'smoke.ipynb');
  const narrated = cells(page).first();
  const code = cells(page).nth(1);
  const play = narrated.locator('.jp-course-side');
  const run = code.locator('.jp-course-side');

  // The first cell is the selected one when a notebook opens.
  await expect(narrated).toHaveClass(/jp-mod-active/);
  await expect(play).toHaveCSS('opacity', '1');
  await expect(run).toHaveCSS('opacity', '0');
  // The cell's number (empty until the cell has run) is there all along.
  await expect(code.locator('.jp-InputPrompt')).toHaveText(/^\[[ \d]\]:$/);
  await expect(code.locator('.jp-InputPrompt')).toBeVisible();

  await code.hover();
  await expect(run).toHaveCSS('opacity', '1');

  // Selecting the code cell keeps its button after the pointer leaves, and
  // the cell that is no longer selected loses its own.
  await code.locator('.jp-InputPrompt').click();
  await page.mouse.move(0, 0);
  await expect(code).toHaveClass(/jp-mod-active/);
  await expect(run).toHaveCSS('opacity', '1');
  await expect(play).toHaveCSS('opacity', '0');
});

test('keeps the Run button at the top and the cell number at the bottom of a tall cell', async ({
  page
}) => {
  await open(page, 'tall.ipynb');
  const cell = cells(page).nth(1);
  const scroller = page.locator('.jp-Notebook .jp-WindowedPanel-outer');
  const run = cell.locator('.jp-course-run');
  const prompt = cell.locator('.jp-InputPrompt');
  const input = cell.locator('.jp-InputArea');
  await expect(run).toHaveText('Run');

  // The space left of the editor still belongs to the prompt, which is what
  // JupyterLab picks a cell up by to drag it.
  const gutter = await prompt.evaluate(node => {
    const box = node.getBoundingClientRect();
    const area = node.parentElement!.getBoundingClientRect();
    const at = document.elementFromPoint(
      box.left + box.width / 2,
      area.top + 150
    );
    return { isPrompt: at === node, above: box.top - (area.top + 150) };
  });
  expect(gutter.above).toBeGreaterThan(100);
  expect(gutter.isPrompt).toBe(true);

  // At the top of the notebook: the button is level with the cell's first
  // line, and the number is at the bottom of the window, not of the cell.
  const view = (await scroller.boundingBox())!;
  let top = (await input.boundingBox())!;
  expect(top.y + top.height).toBeGreaterThan(view.y + view.height);
  let runBox = (await run.boundingBox())!;
  let promptBox = (await prompt.boundingBox())!;
  expect(Math.abs(runBox.y - top.y)).toBeLessThanOrEqual(2);
  expect(
    Math.abs(promptBox.y + promptBox.height - (view.y + view.height))
  ).toBeLessThanOrEqual(2);

  // Scrolled into the middle of the cell: the button follows the top of the
  // window and the number stays at its bottom.
  await scroller.evaluate(node => {
    node.scrollTop += 400;
  });
  await expect
    .poll(async () => (await input.boundingBox())!.y)
    .toBeLessThan(view.y - 100);
  runBox = (await run.boundingBox())!;
  promptBox = (await prompt.boundingBox())!;
  expect(runBox.y).toBeGreaterThanOrEqual(view.y);
  expect(runBox.y).toBeLessThanOrEqual(view.y + 8);
  expect(
    Math.abs(promptBox.y + promptBox.height - (view.y + view.height))
  ).toBeLessThanOrEqual(2);

  // Scrolled to the end of the cell: the number rests at the cell's last line.
  await input.evaluate(node => node.scrollIntoView({ block: 'end' }));
  top = (await input.boundingBox())!;
  promptBox = (await prompt.boundingBox())!;
  expect(
    Math.abs(promptBox.y + promptBox.height - (top.y + top.height))
  ).toBeLessThanOrEqual(2);
});

test('keeps the Run button on a cell whose code is hidden', async ({ page }) => {
  await open(page, 'smoke.ipynb');
  const cell = cells(page).nth(1);
  // The bar at the cell's left edge folds its code away.
  await cell.locator('.jp-InputCollapser').click();
  await expect(cell.locator('.jp-InputPlaceholder')).toBeVisible();
  await expect(cell.locator('.jp-InputArea')).toHaveCount(0);
  const run = cell.locator('.jp-course-run');
  await expect(run).toHaveText('Run');
  await cell.hover();
  await run.click();
  await expect(cell.locator('.jp-OutputArea-output')).toHaveText(/answer 42/, {
    timeout: 60_000
  });
});

test('renders markdown from its Render button, which then goes away', async ({
  page
}) => {
  await open(page, 'smoke.ipynb');
  const cell = cells(page).first();
  const render = cell.locator('.jp-course-run');
  // A rendered cell has nothing to render.
  await expect(render).toHaveCount(0);

  await cell.dblclick();
  await expect(cell).not.toHaveClass(/jp-mod-rendered/);
  await expect(render).toHaveText('Render');

  await render.click();
  await expect(cell).toHaveClass(/jp-mod-rendered/);
  await expect(render).toHaveCount(0);
});
