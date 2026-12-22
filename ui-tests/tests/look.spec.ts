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
