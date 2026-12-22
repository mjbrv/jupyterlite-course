import { expect, Page } from '@playwright/test';

/**
 * The first visit to a folder with lessons opens the Lessons panel. Tests that
 * work with files wait for that, then bring the file browser back.
 */
export async function showFileBrowser(page: Page): Promise<void> {
  await expect(page.locator('.kg-lesson-button').first()).toBeAttached();
  const listing = page.locator('.jp-DirListing-item').first();
  if (!(await listing.isVisible())) {
    await page.getByRole('tab', { name: /File Browser/ }).click();
  }
  await expect(listing).toBeVisible();
}
