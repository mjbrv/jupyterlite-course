import { expect, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';

/** Open Course Lab, optionally on a notebook, with a clean layout. */
async function open(page: Page, notebook = ''): Promise<void> {
  const path = notebook ? `/lab/tree/${notebook}` : '/lab';
  await page.goto(`${path}?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  await expect(page.locator('.jp-DirListing-item').first()).toBeVisible();
}

const cells = (page: Page) => page.locator('.jp-Notebook .jp-Cell');

test('shows the brand instead of JupyterLab', async ({ page }) => {
  await open(page);
  await expect(page.locator('#jp-MainLogo img.ck-brand-logo')).toHaveAttribute(
    'alt',
    'Course Lab'
  );
  await expect(page).toHaveTitle(/Course Lab/);
  await expect(page).not.toHaveTitle(/JupyterLab/);
});

test('switches between the light and dark themes', async ({ page }) => {
  await open(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-ck-theme', 'light');
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(html).toHaveAttribute('data-ck-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(html).toHaveAttribute('data-ck-theme', 'light');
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

test('opens a lesson without marking it as changed', async ({ page }) => {
  await open(page, 'lesson-01-html-and-css.ipynb');
  // JupyterLab rewrites the notebook's kernel details once the kernel is up, so
  // check after that: a lesson saved from another Python must not show the dot.
  await expect(page.locator('.jp-Toolbar-kernelName')).toHaveText(
    'Python 3 (ipykernel)',
    { timeout: 60_000 }
  );
  await page.waitForTimeout(1000);
  const tab = page.locator('.lm-TabBar-tab', {
    hasText: 'lesson-01-html-and-css.ipynb'
  });
  await expect(tab).toHaveClass(/lm-mod-current/);
  await expect(tab).not.toHaveClass(/jp-mod-dirty/);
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

  await bar.locator('.jp-course-run').click();
  await expect(cell.locator('.jp-OutputArea-output')).toHaveText(/answer 42/, {
    timeout: 60_000
  });
  await expect(bar).toHaveAttribute('data-state', 'done');
  await expect(bar.locator('.jp-course-run-status')).toHaveText(
    /^Ran in [\d.]+ s$/
  );
});
