import { expect, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';

test('keeps the folder icon visible on a selected row', async ({ page }) => {
  await page.goto(`/lab?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  const folder = page.locator('.jp-DirListing-item', { hasText: 'audio' });
  await folder.click();
  await expect(folder).toHaveClass(/jp-mod-selected/);
  await expect(
    folder.locator('.jp-DirListing-itemIcon .jp-icon-selectable')
  ).toHaveCSS('stroke', 'rgb(255, 255, 255)');
});
