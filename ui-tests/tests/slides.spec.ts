import { expect, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';

async function open(page: Page, notebook: string): Promise<void> {
  await page.goto(`/lab/tree/${notebook}?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator('.jp-Notebook .jp-Cell').first()).toBeVisible();
}

const slidesButton = (page: Page) => page.locator('.kg-to-slides');
const stage = (page: Page) => page.locator('.kg-stage');
const slide = (page: Page, name: string) =>
  page.frameLocator('.kg-stage iframe').getByRole('heading', { name });

test('goes from the slides into the notebook and keeps its place', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await expect(page.locator('.kg-kernel-pill')).toHaveAttribute('data-kind', 'ready');
  await page.locator('.jp-CodeCell .cm-content').first().click();
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('.jp-CodeCell .jp-InputPrompt').first()).toHaveText('[1]:');
  const scroller = page.locator('.jp-WindowedPanel-outer');
  await scroller.evaluate(node => (node.scrollTop = 400));

  await slidesButton(page).click();
  await expect(slide(page, 'First slide')).toBeVisible();
  await expect(slide(page, 'Second slide')).toBeHidden();
  await expect(page.frameLocator('.kg-stage iframe').getByText('Speaker notes')).toBeHidden();
  const box = await stage(page).boundingBox();
  expect(box).toEqual({ x: 0, y: 0, width: 1280, height: 800 });

  await page.keyboard.press('ArrowRight');
  await expect(slide(page, 'Second slide')).toBeVisible();
  await expect(slide(page, 'First slide')).toBeHidden();
  await page.keyboard.press('ArrowLeft');
  await expect(slide(page, 'First slide')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(stage(page)).toHaveCount(0);

  expect(await scroller.evaluate(node => node.scrollTop)).toBe(400);
  await page.locator('.jp-CodeCell .cm-content').last().click();
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('.jp-OutputArea-output').last()).toHaveText(/42/);
});

test('opens and closes with Alt+S and closes with Esc', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await expect(slidesButton(page)).toBeVisible();
  for (const key of ['Alt+s', 'Escape']) {
    await page.keyboard.press('Alt+s');
    await expect(slide(page, 'First slide')).toBeVisible();
    await page.keyboard.press(key);
    await expect(stage(page)).toHaveCount(0);
  }
  // Also from inside a cell, and without typing into it.
  await page.locator('.jp-CodeCell .cm-content').first().click();
  await page.keyboard.press('Alt+s');
  await expect(slide(page, 'First slide')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.jp-CodeCell .cm-content').first()).toHaveText('kept = 41');
});

test('shows the control bar on movement and can stay in the tab', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await slidesButton(page).click();
  await expect(slide(page, 'First slide')).toBeVisible();
  await expect(stage(page)).toHaveClass(/kg-idle/);
  await page.mouse.move(500, 300);
  await page.mouse.move(560, 340);
  await expect(stage(page)).not.toHaveClass(/kg-idle/);
  await expect(page.locator('.kg-stage-position')).toHaveText('1 / 2');
  await expect(stage(page)).toHaveClass(/kg-idle/);

  await page.mouse.move(600, 360);
  await page.getByRole('button', { name: 'Show in tab' }).click();
  const notebook = await page.locator('.jp-Notebook').first().evaluate(node => {
    const r = node.closest('.jp-NotebookPanel-notebook')!.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  expect(await stage(page).boundingBox()).toEqual(notebook);
  await expect(slidesButton(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.kg-to-notebook').click();
  await expect(stage(page)).toHaveCount(0);
});

test('keeps the deck away from koolGee', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await slidesButton(page).click();
  await expect(page.frameLocator('.kg-stage iframe').locator('body')).toHaveAttribute(
    'data-reached',
    'nothing'
  );
});

test('offers slides only when there are some, also ones added later', async ({ page }) => {
  await open(page, 'plain.ipynb');
  await expect(page.locator('.kg-view-switch')).toBeAttached();
  await expect(slidesButton(page)).toBeHidden();
  const url = `/api/contents/plain.slides.html?token=${TOKEN}`;
  const put = await page.request.put(url, {
    data: { type: 'file', format: 'text', content: '<section class="slide"><h1>New</h1></section>' }
  });
  expect(put.ok()).toBe(true);
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(slidesButton(page)).toBeVisible();
    await slidesButton(page).click();
    await expect(slide(page, 'New')).toBeVisible();
  } finally {
    await page.request.delete(url);
  }
});

test('hides the bar again after a click on it, and keeps the keys', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await slidesButton(page).click();
  await expect(slide(page, 'First slide')).toBeVisible();
  await page.mouse.move(500, 300);
  await page.mouse.move(560, 340);
  await page.getByRole('button', { name: 'Next slide' }).click();
  await expect(slide(page, 'Second slide')).toBeVisible();
  await page.mouse.move(300, 200);
  await page.mouse.move(320, 220);
  await expect(stage(page)).toHaveClass(/kg-idle/);

  // With the keyboard: going back to the first slide turns Previous off.
  await page.getByRole('button', { name: 'Previous slide' }).focus();
  await page.keyboard.press('Enter');
  await expect(slide(page, 'First slide')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(slide(page, 'Second slide')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(stage(page)).toHaveCount(0);
});

test('keeps a way back when the page in the frame does not answer', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await slidesButton(page).click();
  await expect(slide(page, 'First slide')).toBeVisible();
  await page
    .frameLocator('.kg-stage iframe')
    .locator('body')
    .evaluate(() => {
      location.href = 'data:text/html,<h1>Elsewhere</h1>';
    });
  await expect(slide(page, 'Elsewhere')).toBeVisible();
  await expect(stage(page)).not.toHaveClass(/kg-idle/);
  await page.waitForTimeout(2500); // longer than the bar's idle time
  await expect(stage(page)).not.toHaveClass(/kg-idle/);
  await page.getByRole('button', { name: 'Back to the notebook' }).click();
  await expect(stage(page)).toHaveCount(0);
});

test('keeps the place when the cell being edited is out of view', async ({ page }) => {
  await open(page, 'deck.ipynb');
  await expect(slidesButton(page)).toBeVisible();
  await page.locator('.jp-CodeCell .cm-content').first().click();
  const scroller = page.locator('.jp-WindowedPanel-outer');
  await scroller.evaluate(node => (node.scrollTop = 700));
  await page.keyboard.press('Alt+s');
  await expect(slide(page, 'First slide')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(stage(page)).toHaveCount(0);
  await page.waitForTimeout(500); // JupyterLab scrolls to a cell a moment later
  expect(await scroller.evaluate(node => node.scrollTop)).toBe(700);
});

test('leaves the focus with another notebook beside the slides', async ({ page }) => {
  await open(page, 'plain.ipynb');
  await page.evaluate(async () => {
    const app = (window as any).jupyterapp;
    const first = app.shell.currentWidget ?? [...app.shell.widgets('main')][0];
    await app.commands.execute('docmanager:open', {
      path: 'deck.ipynb',
      options: { mode: 'split-right', ref: first.id }
    });
  });
  const deck = page.locator('.jp-NotebookPanel').filter({ hasText: 'kept' });
  await deck.locator('.kg-to-slides').click();
  await expect(slide(page, 'First slide')).toBeVisible();
  await page.mouse.move(500, 300);
  await page.mouse.move(560, 340);
  await page.getByRole('button', { name: 'Show in tab' }).click();

  const plain = page.locator('.jp-NotebookPanel').filter({ hasNotText: 'kept' });
  await plain.locator('.jp-CodeCell .cm-content').first().click();
  await expect(stage(page)).toHaveCount(0);
  await expect(plain.locator('.jp-CodeCell .cm-content').first()).toBeFocused();
  // Alt+S is for the notebook in front, and this one has no slides.
  await page.keyboard.press('Alt+s');
  await page.waitForTimeout(500);
  await expect(stage(page)).toHaveCount(0);
});

test("finds slides in the course's slides folder", async ({ page }) => {
  await open(page, 'course/module_01/lab.ipynb');
  await slidesButton(page).click();
  await expect(slide(page, 'From the slides folder')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(stage(page)).toHaveCount(0);
});

test('shows the switch for slides uploaded into koolGee', async ({ page }) => {
  await open(page, 'plain.ipynb');
  await expect(page.locator('.kg-view-switch')).toBeAttached();
  await expect(slidesButton(page)).toBeHidden();
  try {
    await page.evaluate(() =>
      (window as any).jupyterapp.serviceManager.contents.save('plain.slides.html', {
        type: 'file',
        format: 'text',
        content: '<section class="slide"><h1>New</h1></section>'
      })
    );
    await expect(slidesButton(page)).toBeVisible();
  } finally {
    await page.request.delete(`/api/contents/plain.slides.html?token=${TOKEN}`);
  }
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });
  test('shows the control bar on a tap', async ({ page }) => {
    await open(page, 'deck.ipynb');
    await slidesButton(page).click();
    await expect(slide(page, 'First slide')).toBeVisible();
    await page.touchscreen.tap(400, 300);
    await expect(stage(page)).not.toHaveClass(/kg-idle/);
    await page.getByRole('button', { name: 'Back to the notebook' }).tap();
    await expect(stage(page)).toHaveCount(0);
  });
});
