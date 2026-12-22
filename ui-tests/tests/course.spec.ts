import { expect, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';

/** The test folder's lessons: the notebooks marked with "course": {"lesson": true}. */
const LESSON = 'Styling the Web with HTML & CSS';

async function open(page: Page): Promise<void> {
  await page.goto(`/lab?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
}

test('lists the lessons in their own panel on the first visit', async ({ page }) => {
  await open(page);
  const panel = page.getByRole('region', { name: 'Lessons' });
  await expect(panel).toBeVisible();
  const lessons = panel.locator('.kg-lesson-button');
  await expect(lessons.filter({ hasText: LESSON })).toHaveCount(1);
  // Unmarked notebooks are not lessons.
  await expect(lessons.filter({ hasText: 'plain' })).toHaveCount(0);
  await expect(lessons.first()).toContainText('Not started');
});

test('opens a lesson from the course home and offers to resume it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Open the course home' }).click();
  const home = page.locator('.kg-home');
  await expect(home).toBeVisible();
  await expect(home.locator('.kg-hero')).toContainText('Up next');
  await expect(page.locator('.lm-TabBar-tab', { hasText: 'Home' })).toBeVisible();
  // The stock launcher is still there underneath.
  await expect(page.locator('.jp-LauncherCard').first()).toBeVisible();

  await home.locator('.kg-card', { hasText: LESSON }).click();
  const notebook = page.locator('.jp-NotebookPanel:not(.lm-mod-hidden)');
  await expect(notebook.locator('.jp-Cell').first()).toBeVisible();
  await notebook.locator('.jp-WindowedPanel-outer').evaluate(n => n.scrollBy(0, 600));

  const row = page.locator('.kg-lesson-button', { hasText: LESSON });
  await expect(row).toContainText('% read');
  await page.getByRole('button', { name: 'Open the course home' }).click();
  await expect(home.locator('.kg-hero')).toContainText('Continue where you left off');
  await expect(home.locator('.kg-hero-button')).toHaveText('Resume');
});

test('marks a lesson done from its right-click menu', async ({ page }) => {
  await open(page);
  const row = page.locator('.kg-lesson-button', { hasText: LESSON });
  await row.click({ button: 'right' });
  await page.locator('.lm-Menu-item', { hasText: 'Lesson: Mark as Done' }).click();
  await expect(row).toContainText('Done');
  await expect(page.locator('.kg-panel-sub')).toContainText('1 done');
});
