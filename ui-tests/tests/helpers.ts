import { expect, Page } from '@playwright/test';

/**
 * The first visit to a folder with lessons opens the Lessons panel. Tests that
 * work with files wait for that, then bring the file browser back. Which tab
 * is selected decides it, not whether the listing is drawn yet: clicking the
 * tab of the panel already open would fold the sidebar away.
 */
export async function showFileBrowser(page: Page): Promise<void> {
  await expect(page.locator('.kg-lesson-button').first()).toBeAttached();
  const tab = page.locator('.jp-SideBar .lm-TabBar-tab[data-id="filebrowser"]');
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
  }
  await expect(page.locator('.jp-DirListing-item').first()).toBeVisible();
}
