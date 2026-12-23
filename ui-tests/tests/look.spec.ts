import { expect, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';
import { showFileBrowser } from './helpers';

test('keeps the folder icon visible on a selected row', async ({ page }) => {
  await page.goto(`/lab?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  await showFileBrowser(page);
  const folder = page.locator('.jp-DirListing-item', { hasText: 'audio' });
  await folder.click();
  await expect(folder).toHaveClass(/jp-mod-selected/);
  await expect(
    folder.locator('.jp-DirListing-itemIcon .jp-icon-selectable')
  ).toHaveCSS('stroke', 'rgb(255, 255, 255)');
});

test('keeps the notebook toolbar slim', async ({ page }) => {
  await page.goto(`/lab/tree/player.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  const toolbar = page.locator('.jp-NotebookPanel-toolbar');
  await expect(toolbar.locator('.jp-course-lesson-btn')).toBeVisible();
  const names = await toolbar.evaluate(node =>
    Array.from(node.children, item => (item as HTMLElement).dataset.jpItemName)
  );

  // Cut, Copy and Paste are left off; the rest is there.
  for (const name of ['cut', 'copy', 'paste']) {
    expect(names).not.toContain(name);
  }
  for (const name of [
    'save',
    'insert',
    'run',
    'interrupt',
    'restart',
    'restart-and-run',
    'cellType',
    'kernelName'
  ]) {
    expect(names).toContain(name);
  }
  // With fewer buttons before it, Play lesson still follows the cell type list.
  expect(names[names.indexOf('cellType') + 1]).toBe('course-play-lesson');
  expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(28);

  // What left the toolbar is still one right-click away.
  await page.locator('.jp-Notebook .jp-Cell').nth(2).click({ button: 'right' });
  await expect(
    page.locator('.lm-Menu-item', { hasText: 'Cut Cell' })
  ).toBeVisible();
});

test('shows a friendlier toolbar and plain status bar in Simple mode', async ({
  page
}) => {
  await page.goto(`/lab/tree/player.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  const toolbar = page.locator('.jp-NotebookPanel-toolbar');
  await expect(toolbar.locator('.kg-tb-runall')).toHaveText('Run all');
  await expect(toolbar.locator('.kg-tb-restart')).toHaveText('Restart');
  await expect(toolbar.locator('.kg-kernel-pill')).toHaveText('Python ready', {
    timeout: 60_000
  });
  // The stock buttons and kernel name are hidden, not gone.
  for (const name of ['save', 'run', 'interrupt', 'kernelName']) {
    await expect(
      toolbar.locator(`[data-jp-item-name="${name}"]`)
    ).toBeHidden();
  }

  // The rest is in the ⋯ menu.
  await toolbar.locator('.kg-tb-more').click();
  await expect(
    page.locator('.kg-tb-menu .lm-Menu-item', { hasText: 'Insert Cell Below' })
  ).toBeVisible();
  await page.keyboard.press('Escape');

  // Run all counts the code cells in the status bar.
  const status = page.locator('.kg-plain-status');
  await expect(status).toContainText(/0 of \d+ cells? run/);
  await toolbar.locator('.kg-tb-runall').click();
  await expect(status).toContainText(/(\d+) of \1 cells? run/, {
    timeout: 60_000
  });
  await expect(
    page.locator('.jp-StatusBar-Item[data-kg-status$=":kernel-status"]')
  ).toBeHidden();
});

test('brings the stock toolbar back in Full mode', async ({ page }) => {
  await page.goto(`/lab/tree/player.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  // Turn Simple mode off the way a learner would, from the ☰ menu.
  await page.locator('.kg-cb-menu').click();
  await page.locator('.lm-Menu-item', { hasText: 'Simple Mode' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-kg-mode', 'full');
  const toolbar = page.locator('.jp-NotebookPanel-toolbar');
  await expect(toolbar.locator('.jp-Toolbar-kernelName')).toBeVisible();
  await expect(toolbar.locator('.kg-tb-runall')).toBeHidden();
  await expect(toolbar.locator('.kg-kernel-pill')).toBeHidden();
  await expect(page.locator('.kg-plain-status')).toBeHidden();

  // And back on from the View menu, where it lives in Full mode.
  await page.locator('#jp-menu-panel .lm-MenuBar-itemLabel', { hasText: 'View' }).click();
  await page.locator('.lm-Menu-item', { hasText: 'Simple Mode' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-kg-mode', 'simple');
  await expect(toolbar.locator('.kg-tb-runall')).toBeVisible();
  await expect(toolbar.locator('.jp-Toolbar-kernelName')).toBeHidden();
});

test('keeps stock toolbar items hidden in the overflow popup', async ({
  page
}) => {
  // Narrow enough that the toolbar's last items move to its ⋯ popup.
  await page.setViewportSize({ width: 560, height: 800 });
  await page.goto(`/lab/tree/player.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  await expect(page.locator('.kg-kernel-pill')).toHaveText('Python ready', {
    timeout: 60_000
  });
  const opener = page.locator(
    '.jp-NotebookPanel-toolbar .jp-Toolbar-responsive-opener'
  );
  await expect(opener).toBeVisible();
  await opener.click();
  const popup = page.locator('.jp-Toolbar-responsive-popup');
  await expect(popup.locator('[data-jp-item-name="course-kernel-pill"]')).toBeVisible();
  for (const name of ['kernelName', 'executionProgress']) {
    await expect(popup.locator(`[data-jp-item-name="${name}"]`)).toBeHidden();
  }
});

test('marks the cells Run all skipped after an error, and does not count them', async ({
  page
}) => {
  await page.goto(`/lab/tree/stops.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  const toolbar = page.locator('.jp-NotebookPanel-toolbar');
  await expect(toolbar.locator('.kg-kernel-pill')).toHaveText('Python ready', {
    timeout: 60_000
  });
  await toolbar.locator('.kg-tb-runall').click();
  const bars = page.locator('.jp-Notebook .jp-Cell .jp-course-runbar');
  await expect(bars.nth(1)).toHaveAttribute('data-state', 'error', { timeout: 60_000 });
  await expect(bars.nth(2)).toHaveAttribute('data-state', 'skipped');
  await expect(bars.nth(2).locator('.jp-course-run-status')).toHaveText('Skipped');
  await expect(page.locator('.kg-plain-status')).toContainText('2 of 3 cells run');
});
