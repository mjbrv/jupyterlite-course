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

test('marks a lesson complete from the button at its end, not by scrolling', async ({ page }) => {
  await open(page);
  await page.locator('.kg-lesson-button', { hasText: LESSON }).click();
  const notebook = page.locator('.jp-NotebookPanel:not(.lm-mod-hidden)');
  const end = notebook.locator('.kg-lesson-end');
  await end.scrollIntoViewIfNeeded();
  await expect(end).toContainText('You reached the end of this lesson.');
  // Reaching the end alone does not count as done.
  const row = page.locator('.kg-lesson-button', { hasText: LESSON });
  await page.waitForTimeout(800);
  await expect(row).not.toContainText('Done');

  await end.getByRole('button', { name: 'Mark lesson complete' }).click();
  await expect(end).toContainText('Lesson complete');
  await expect(row).toContainText('Done');

  // And back again.
  await end.getByRole('button', { name: 'Mark as not done' }).click();
  await expect(end.getByRole('button', { name: 'Mark lesson complete' })).toBeVisible();
  await expect(row).not.toContainText('Done');
  // Undoing keeps how far the learner read.
  await expect(row).toContainText('% read');
});

test('labels the sidebar icons and folds them away', async ({ page }) => {
  await open(page);
  const bar = page.locator('.jp-SideBar.jp-mod-left');
  await expect(bar.locator('.lm-TabBar-tab[data-id="filebrowser"]')).toHaveAttribute(
    'data-kg-label',
    'Files'
  );
  const wide = (await bar.boundingBox())!.width;
  expect(wide).toBeGreaterThan(90);

  await bar.locator('.kg-sidebar-fold').click();
  await expect(page.locator('body')).toHaveAttribute('data-kg-sidebar-labels', 'off');
  await expect.poll(async () => (await bar.boundingBox())!.width).toBeLessThan(40);

  // Folded stays folded after a reload.
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-kg-sidebar-labels', 'off');
  await bar.locator('.kg-sidebar-fold').click();
  await expect.poll(async () => (await bar.boundingBox())!.width).toBeGreaterThan(90);
});

test('marks a lesson complete from the keyboard', async ({ page }) => {
  await open(page);
  await page.locator('.kg-lesson-button', { hasText: LESSON }).click();
  const notebook = page.locator('.jp-NotebookPanel:not(.lm-mod-hidden)');
  const end = notebook.locator('.kg-lesson-end');
  await end.scrollIntoViewIfNeeded();
  await end.getByRole('button', { name: 'Mark lesson complete' }).focus();
  await page.keyboard.press('Enter');
  await expect(end).toContainText('Lesson complete');
  await end.getByRole('button', { name: 'Mark as not done' }).focus();
  await page.keyboard.press(' ');
  await expect(end.getByRole('button', { name: 'Mark lesson complete' })).toBeVisible();
});

test('says what is wrong with course.json and lists only the lessons that open', async ({
  page
}) => {
  await open(page);
  const url = `/api/contents/course.json?token=${TOKEN}`;
  const course = {
    title: 'Web Basics',
    lesson: [],
    lessons: ['lesson-01-html-and-css.ipynb', 'missing.ipynb', 'notes.md']
  };
  const put = await page.request.put(url, {
    data: { type: 'file', format: 'text', content: JSON.stringify(course) }
  });
  expect(put.ok()).toBe(true);
  try {
    await page.getByRole('button', { name: 'Look for lessons again' }).click();
    const panel = page.getByRole('region', { name: 'Lessons' });
    await expect(panel.locator('.kg-panel-title')).toHaveText('Web Basics');
    const note = panel.locator('.kg-course-problems');
    await expect(note).toContainText('course.json needs a fix');
    await expect(note.locator('li')).toHaveText([
      'Unknown field "lesson": use "title" and "lessons".',
      'Entry 2 in "lessons" ("missing.ipynb") was not found: is the path right?',
      'Entry 3 in "lessons" ("notes.md") is not a notebook: its path should end in .ipynb.'
    ]);
    await expect(panel.locator('.kg-lesson-button')).toHaveCount(1);
  } finally {
    await page.request.delete(url);
  }
});
