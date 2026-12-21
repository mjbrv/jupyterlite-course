import { expect, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';

/**
 * player.ipynb has three narrated steps (a 3-second recording, then two
 * 60-second ones) with an un-narrated code cell between the last two.
 */
async function openLesson(page: Page): Promise<void> {
  await page.goto(`/lab/tree/player.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  await expect(page.locator('.jp-course-play').first()).toBeVisible();
}

const cells = (page: Page) => page.locator('.jp-Notebook .jp-Cell');

test('shows the player bar and moves between steps', async ({ page }) => {
  await openLesson(page);
  const bar = page.locator('.jp-course-player');
  const step = bar.locator('.jp-course-player-step');
  const title = bar.locator('.jp-course-player-title');
  const toggle = bar.locator('.jp-course-player-toggle');
  const next = bar.locator('.jp-course-player-next');
  const speed = bar.locator('.jp-course-player-speed');
  // Nothing to control until narration is used.
  await expect(bar).toBeHidden();

  // A cell's own button plays that cell and brings up the bar.
  await cells(page).nth(1).hover();
  await cells(page).nth(1).locator('.jp-course-play').click();
  await expect(bar).toBeVisible();
  await expect(step).toHaveText('2 of 3');
  await expect(title).toHaveText('Second step');
  await expect(toggle).toHaveAttribute('aria-label', 'Pause');
  await expect(cells(page).nth(1)).toHaveClass(/jp-course-playing/);
  await expect(bar.locator('.jp-course-player-time')).toHaveText(
    /^0:\d\d \/ 1:00$/
  );

  // Pause keeps the place.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-label', 'Play');
  await expect(page.locator('.jp-course-playing')).toHaveCount(0);
  await expect(cells(page).nth(1)).toHaveClass(/jp-course-current/);

  // Next skips the cell without narration, and stays paused.
  await next.click();
  await expect(step).toHaveText('3 of 3');
  await expect(title).toHaveText('Some closing words without a heading.');
  await expect(next).toBeDisabled();
  await expect(page.locator('.jp-course-playing')).toHaveCount(0);

  await toggle.click();
  await expect(cells(page).nth(3)).toHaveClass(/jp-course-playing/);

  // Previous while playing plays the step before.
  await bar.locator('.jp-course-player-prev').click();
  await expect(step).toHaveText('2 of 3');
  await expect(cells(page).nth(1)).toHaveClass(/jp-course-playing/);

  // The speed button steps through the speeds and comes back round.
  await expect(speed).toHaveText('1×');
  await speed.click();
  await expect(speed).toHaveText('1.25×');
  for (let i = 0; i < 4; i++) {
    await speed.click();
  }
  await expect(speed).toHaveText('1×');

  await bar.locator('.jp-course-player-close').click();
  await expect(bar).toBeHidden();
  await expect(page.locator('.jp-course-playing')).toHaveCount(0);
});

test('plays the lesson through from one step to the next', async ({ page }) => {
  await openLesson(page);
  const bar = page.locator('.jp-course-player');
  const step = bar.locator('.jp-course-player-step');
  const lesson = page.locator('.jp-course-lesson-btn');

  await lesson.click();
  await expect(lesson).toHaveText('Stop lesson');
  await expect(step).toHaveText('1 of 3');
  await expect(bar.locator('.jp-course-player-title')).toHaveText('Welcome');

  // The first recording is 3 seconds long; the second step follows by itself.
  await expect(step).toHaveText('2 of 3');
  await expect(cells(page).nth(1)).toHaveClass(/jp-course-playing/);
  await expect(cells(page).first()).not.toHaveClass(/jp-course-playing/);
  await expect(lesson).toHaveText('Stop lesson');

  await lesson.click();
  await expect(bar).toBeHidden();
  await expect(lesson).toHaveText('Play lesson');
  await expect(page.locator('.jp-course-playing')).toHaveCount(0);
});

test('shows no narration controls on a notebook without narration', async ({
  page
}) => {
  await page.goto(`/lab/tree/plain.ipynb?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, {
    timeout: 60_000
  });
  // The Run button shows the notebook is ready and still gets the rest.
  await expect(cells(page).nth(1).locator('.jp-course-run')).toBeVisible();
  await expect(page.locator('.jp-course-lesson-btn')).toBeHidden();
  await expect(page.locator('.jp-course-play')).toHaveCount(0);
  await expect(page.locator('.jp-course-player')).toBeHidden();
  // No lesson marker in its metadata, so no lesson progress strip either.
  await expect(page.locator('.jp-course-progress')).toHaveCount(0);
});

test('shows lesson progress on a notebook marked as a lesson', async ({
  page
}) => {
  await openLesson(page);
  const strip = page.locator('.jp-course-progress');
  // There before any narration is played.
  await expect(strip).toBeVisible();
  await expect(page.locator('.jp-course-player')).toBeHidden();
  await expect(strip.locator('.jp-course-progress-step')).toHaveText('1 of 2');
  await expect(strip.locator('.jp-course-progress-title')).toHaveText('Welcome');
  await expect(strip.locator('[role=progressbar]')).toHaveAttribute(
    'aria-valuenow',
    /^\d+$/
  );

  // Renaming the heading shows straight away, without scrolling.
  await cells(page).nth(0).dblclick();
  await cells(page).nth(0).locator('.cm-content').press('Control+a');
  await page.keyboard.type('# Hello there');
  await expect(strip.locator('.jp-course-progress-title')).toHaveText(
    'Hello there'
  );
  await page.keyboard.press('Escape');

  // Taking the marker away removes the strip; putting it back brings it back.
  const toggleMarker = async () => {
    await cells(page).nth(1).click({ button: 'right' });
    await page
      .locator('.lm-Menu-item', { hasText: 'Mark This Notebook as a Lesson' })
      .click();
  };
  await toggleMarker();
  await expect(strip).toHaveCount(0);
  await toggleMarker();
  await expect(strip).toBeVisible();
});

test('keeps the heading collapse caret clear of the narration button', async ({
  page
}) => {
  await openLesson(page);
  const cell = cells(page).first();
  await cell.hover();
  const caret = cell.locator('.jp-collapseHeadingButton');
  await expect(caret).toBeVisible();
  const play = await cell.locator('.jp-course-play').boundingBox();
  const box = await caret.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(play!.y + play!.height);
});

test('closes the lesson progress strip and brings it back', async ({ page }) => {
  await openLesson(page);
  const strip = page.locator('.jp-course-progress');
  await expect(strip).toBeVisible();

  await strip.locator('.jp-course-progress-close').click();
  await expect(strip).toHaveCount(0);

  await cells(page).nth(1).click({ button: 'right' });
  await page
    .locator('.lm-Menu-item', { hasText: 'Lesson: Show Progress Strip' })
    .click();
  await expect(strip).toBeVisible();
});
