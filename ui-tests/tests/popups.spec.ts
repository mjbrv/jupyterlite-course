import { expect, Locator, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';

/* Every pop-up window comes from extension/src/popup.ts and style/popup.css. */

async function open(page: Page, path = '/lab'): Promise<void> {
  await page.goto(`${path}?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, { timeout: 60_000 });
}

/** Opens the plain notebook and selects its first code cell. */
async function openCell(page: Page) {
  await open(page, '/lab/tree/plain.ipynb');
  const cell = page.locator('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-CodeCell').first();
  await cell.locator('.cm-content').click();
  return cell;
}

/** Starts a command without waiting for its pop-up to be answered. */
const run = (page: Page, id: string) =>
  page.evaluate(command => {
    void (window as any).jupyterapp.commands.execute(command);
  }, id);

const look = (page: Page, selector: string) =>
  page.locator(selector).evaluate(node => {
    const s = getComputedStyle(node);
    return [s.borderRadius, s.boxShadow, s.backgroundColor, s.borderTopColor];
  });

/** The button in the footer; the × in the corner is called Cancel too. */
const cancel = (popup: Locator) => popup.locator('.jp-Dialog-footer .jp-mod-reject');

const CARD = '.jp-Dialog-content';

test('asks for text and keeps the answer; closing keeps nothing', async ({ page }) => {
  await openCell(page);
  const audio = () =>
    page.evaluate(() => {
      const panel = (window as any).jupyterapp.shell.currentWidget;
      return panel.content.activeCell.model.getMetadata('course')?.audio;
    });
  const popup = page.getByRole('dialog', { name: 'Attach audio to this cell' });

  await run(page, 'course-kit:attach-audio');
  const field = popup.getByRole('textbox');
  await expect(field).toBeFocused();
  await field.fill('audio/no.mp3');
  await popup.locator('.jp-Dialog-close-button').click();
  await expect(popup).toHaveCount(0);
  expect(await audio()).toBeUndefined();

  await run(page, 'course-kit:attach-audio');
  await field.fill('audio/yes.mp3');
  await field.press('Enter');
  await expect(popup).toHaveCount(0);
  expect(await audio()).toBe('audio/yes.mp3');
});

test('the search box, a form and a JupyterLab dialog share one look', async ({ page }) => {
  await openCell(page);
  await run(page, 'course-kit:exercise-edit');
  await expect(page.getByRole('dialog', { name: 'Make this cell an exercise' })).toBeVisible();
  const form = await look(page, CARD);
  await page.keyboard.press('Escape');
  await expect(page.locator(CARD)).toHaveCount(0);

  await run(page, 'docmanager:rename');
  await expect(page.locator(CARD)).toBeVisible();
  expect(await look(page, CARD)).toEqual(form);
  // Search does not open over a dialog, which would keep the keyboard.
  await run(page, 'course-kit:search');
  await expect(page.locator('.kg-popup-card')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator(CARD)).toHaveCount(0);

  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search.locator('input')).toBeFocused();
  expect(await look(page, '.kg-popup-card')).toEqual(form);
  // Tab stays inside; Escape and a press outside both close it.
  await page.keyboard.press('Tab');
  await expect(search.locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(search).toBeVisible();
  await page.mouse.click(5, 400);
  await expect(search).toHaveCount(0);
  // The keys still work after a click on plain text inside.
  await page.keyboard.press('Control+k');
  await search.locator('.kg-search-group').first().click();
  await page.keyboard.press('Tab');
  await expect(search.locator('input')).toBeFocused();
  await search.locator('.kg-search-group').first().click();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
});

test("JupyterLab's text dialogs stay narrow; the same error shows once", async ({ page }) => {
  await page.route('**/api/contents/deck.slides.html*', route =>
    new URL(route.request().url()).searchParams.get('content') === '1'
      ? route.fulfill({ status: 500, json: { message: 'Broken slides. '.repeat(40) } })
      : route.continue()
  );
  await open(page, '/lab/tree/deck.ipynb');
  await expect(page.locator('[data-jp-item-name="course-slides"]')).toBeVisible();
  await run(page, 'course-kit:toggle-slides');
  const popup = page.locator('.jp-Dialog');
  await expect(popup).toContainText('Could not open the slides');
  await run(page, 'course-kit:toggle-slides');
  await page.waitForTimeout(500);
  await popup.locator('.jp-Dialog-footer button').click();
  // A second one would come up as the first goes.
  await page.waitForTimeout(500);
  await expect(popup).toHaveCount(0);

  await openCell(page);
  await page.evaluate(() => {
    const node = document.createElement('div');
    node.innerHTML =
      '<dialog class="jp-Dialog jp-ThemedContainer"><div class="jp-Dialog-content jp-Dialog-content-small">' +
      'long text '.repeat(100) + '</div></dialog>';
    document.body.append(node);
  });
  const width = await page.locator('.jp-Dialog-content-small').evaluate(n => n.getBoundingClientRect().width);
  expect(width).toBeLessThanOrEqual(500);
});

test('starting an exercise over asks first', async ({ page }) => {
  const cell = await openCell(page);
  const source = () =>
    page.evaluate(() =>
      (window as any).jupyterapp.shell.currentWidget.content.activeCell.model.sharedModel.getSource()
    );
  await page.evaluate(() => {
    const model = (window as any).jupyterapp.shell.currentWidget.content.activeCell.model;
    model.setMetadata('course', {
      exercise: { task: 'Add', hints: [], check: '', solution: '', starter: 'start = 1' }
    });
    model.sharedModel.setSource('mine = 2');
  });
  const reset = cell.getByRole('button', { name: /reset|start over/i });
  const popup = page.locator('.kg-popup');
  await reset.click();
  await expect(popup).toContainText('Start this exercise over?');
  await cancel(popup).click();
  await expect(popup).toHaveCount(0);
  expect(await source()).toBe('mine = 2');
  await reset.click();
  await popup.getByRole('button', { name: 'Start over' }).click();
  await expect(popup).toHaveCount(0);
  expect(await source()).toBe('start = 1');
});

test("the desktop window's questions are pop-ups in the page", async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = ((window as any).calls = []);
    const note = (name: string, answer?: unknown) => () => {
      calls.push(name);
      return Promise.resolve(answer);
    };
    (window as any).pywebview = {
      api: {
        about: note('about', { version: '9.9.9', folder: 'C:\\lessons' }),
        choose_folder: note('choose_folder'),
        close_window: note('close_window')
      }
    };
  });
  await openCell(page);
  const calls = () => page.evaluate(() => (window as any).calls);
  const askToClose = () => page.evaluate(() => (window as any).koolgeeConfirmClose(Date.now() + 3000));
  const popup = page.locator('.kg-popup');

  await run(page, 'course-kit:desktop-about');
  await expect(popup).toContainText('Version 9.9.9');
  await expect(popup).toContainText('Folder: C:\\lessons');
  await popup.getByRole('button', { name: 'Close' }).click();
  await expect(popup).toHaveCount(0);

  await page.keyboard.type('x = 1');
  await expect(page.locator('.jp-mod-dirty').first()).toBeAttached();
  await run(page, 'course-kit:desktop-open-folder');
  await expect(popup).toContainText('Unsaved changes');

  // A page that answers too late leaves the question to the window.
  expect(await page.evaluate(() => (window as any).koolgeeConfirmClose(Date.now() - 1))).toBe(false);
  await expect(popup).toHaveCount(1);

  // Closing the window shows over a pop-up that is already open, and only once.
  expect(await askToClose()).toBe(true);
  expect(await askToClose()).toBe(true);
  await expect(popup).toHaveCount(2);
  await cancel(popup.last()).click();
  await expect(popup).toHaveCount(1);
  await cancel(popup).click();
  await expect(popup).toHaveCount(0);
  expect(await calls()).toEqual(['about']);

  expect(await askToClose()).toBe(true);
  await popup.getByRole('button', { name: 'Close anyway' }).click();
  await expect.poll(calls).toEqual(['about', 'close_window']);
});
