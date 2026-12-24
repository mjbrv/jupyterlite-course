import { expect, Page, test } from '@playwright/test';

import { TOKEN } from '../settings.mjs';
import { showFileBrowser } from './helpers';

/**
 * Ask Gee, with the Gee service played by the test: the page's calls to
 * koolGee's own `koolgee/gee/…` addresses are answered here, so no AI and no
 * account are needed.
 */

const allowance = {
  week: { used_usd: 0.01, limit_usd: 1, fraction: 0.01, resets_at: '2030-01-07T00:00:00Z' },
  month: { used_usd: 0.01, limit_usd: 3, fraction: 0.0033, resets_at: '2030-02-01T00:00:00Z' }
};

const signedIn = {
  configured: true,
  signedIn: true,
  user: { email: 'ada@example.test', name: 'Ada', plan: 'free', plan_label: 'Free' },
  allowance,
  models: [{ key: 'mock', label: 'Mock', provider: 'mock' }],
  default_model: 'mock'
};

const usage = { input_tokens: 10, output_tokens: 5, cost_usd: 0.0001 };

function stream(events: object[]): string {
  return events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
}

/** Gee's two turns: propose an edit to the cell asked about, then say it is done. */
async function playGee(page: Page, status: object): Promise<{ bodies: any[] }> {
  const seen = { bodies: [] as any[] };
  await page.route('**/koolgee/gee/status*', route => route.fulfill({ json: status }));
  await page.route('**/koolgee/gee/chat*', async route => {
    const body = route.request().postDataJSON();
    seen.bodies.push(body);
    const last = body.messages[body.messages.length - 1];
    const answered = last.content.some((block: any) => block.type === 'tool_result');
    const message = answered
      ? { role: 'assistant', content: [{ type: 'text', text: 'All done.' }] }
      : {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Here is a change.' },
            {
              type: 'tool_use',
              id: 'call-1',
              name: 'edit_cell',
              input: { cell_id: 'sum', new_source: '2 + 2', summary: 'Adds bigger numbers' }
            }
          ]
        };
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: stream([
        { type: 'text', text: (message.content[0] as any).text },
        { type: 'message', message, stop: answered ? 'end' : 'tool_use', usage, allowance }
      ])
    });
  });
  return seen;
}

async function open(page: Page, notebook: string): Promise<void> {
  await page.goto(`/lab/tree/${notebook}?reset&token=${TOKEN}`);
  await expect(page.locator('#jupyterlab-splash')).toHaveCount(0, { timeout: 60_000 });
  await showFileBrowser(page);
  await expect(page.locator('.jp-Notebook .jp-Cell').first()).toBeVisible();
}

test('Ask Gee stays out of the way where it is not set up', async ({ page }) => {
  await open(page, 'plain.ipynb');
  await expect(page.locator('body')).toHaveAttribute('data-kg-gee', 'off');
  await expect(page.locator('.kg-cb-gee')).toBeHidden();
});

test('asks for a sign-in before the chat', async ({ page }) => {
  await playGee(page, { configured: true, signedIn: false });
  await open(page, 'plain.ipynb');
  await page.locator('.kg-cb-gee').click();
  const panel = page.locator('#kg-gee');
  await expect(panel.locator('input[type="email"]')).toBeVisible();
  await expect(panel.locator('input[type="password"]')).toBeVisible();
  await expect(panel.locator('.kg-gee-input')).toHaveCount(0);
});

test('a question about a cell shows the change in red and green, and Accept applies it', async ({
  page
}) => {
  const seen = await playGee(page, signedIn);
  await open(page, 'plain.ipynb');

  const code = page.locator('.jp-Notebook .jp-CodeCell').first();
  await code.click();
  await page.evaluate(() =>
    (window as any).jupyterapp.commands.execute('course-kit:gee-ask-cell')
  );
  const panel = page.locator('#kg-gee');
  await panel.locator('.kg-gee-input').fill('make the numbers bigger');
  await panel.locator('.kg-gee-input').press('Enter');

  // The question carries the cell it was asked from.
  await expect.poll(() => seen.bodies.length).toBeGreaterThan(0);
  const question = JSON.stringify(seen.bodies[0].messages[0]);
  expect(question).toContain('attached_cell');
  expect(question).toContain('1 + 1');

  // The proposal: removed line in red, added line in green, in the chat and on the cell.
  const card = panel.locator('.kg-gee-proposal');
  await expect(card.locator('.kg-diff-del')).toContainText('1 + 1');
  await expect(card.locator('.kg-diff-add')).toContainText('2 + 2');
  await expect(page.locator('.jp-Notebook .kg-gee-proposal .kg-diff-add')).toContainText('2 + 2');
  // Nothing changes before the learner agrees.
  await expect(code.locator('.cm-content')).toHaveText('1 + 1');

  await card.locator('.kg-gee-accept').click();
  await expect(code.locator('.cm-content')).toHaveText('2 + 2');
  await expect(panel).toContainText('All done.');
  await expect(page.locator('.jp-Notebook .kg-gee-proposal')).toHaveCount(0);
});

test('Reject leaves the cell as it was', async ({ page }) => {
  await playGee(page, signedIn);
  await open(page, 'plain.ipynb');
  await page.locator('.kg-cb-gee').click();
  const panel = page.locator('#kg-gee');
  await panel.locator('.kg-gee-input').fill('make the numbers bigger');
  await panel.locator('.kg-gee-input').press('Enter');
  await panel.locator('.kg-gee-proposal .kg-gee-reject').click();
  await expect(panel).toContainText('All done.');
  await expect(page.locator('.jp-Notebook .jp-CodeCell .cm-content').first()).toHaveText('1 + 1');
});

test('Accept does not write over what was typed in the cell after the proposal', async ({ page }) => {
  await playGee(page, signedIn);
  await open(page, 'plain.ipynb');
  await page.locator('.kg-cb-gee').click();
  const panel = page.locator('#kg-gee');
  await panel.locator('.kg-gee-input').fill('make the numbers bigger');
  await panel.locator('.kg-gee-input').press('Enter');
  const card = panel.locator('.kg-gee-proposal');
  await expect(card.locator('.kg-diff-add')).toContainText('2 + 2');

  // The learner carries on typing in the cell before deciding.
  const code = page.locator('.jp-Notebook .jp-CodeCell').first();
  await code.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' + 5');
  await expect(code.locator('.cm-content')).toHaveText('1 + 1 + 5');

  await card.locator('.kg-gee-accept').click();
  await expect(panel).toContainText('so the edit was not applied');
  await expect(code.locator('.cm-content')).toHaveText('1 + 1 + 5');
});

test('New chat while a change waits for an answer starts a clean chat', async ({ page }) => {
  const seen = await playGee(page, signedIn);
  await open(page, 'plain.ipynb');
  await page.locator('.kg-cb-gee').click();
  const panel = page.locator('#kg-gee');
  await panel.locator('.kg-gee-input').fill('make the numbers bigger');
  await panel.locator('.kg-gee-input').press('Enter');
  await expect(panel.locator('.kg-gee-proposal')).toBeVisible();

  await panel.locator('button[aria-label="New chat"]').click();
  await expect(panel.locator('.kg-gee-proposal')).toHaveCount(0);
  await expect(page.locator('.jp-Notebook .kg-gee-proposal')).toHaveCount(0);

  await panel.locator('.kg-gee-input').fill('hello again');
  await panel.locator('.kg-gee-input').press('Enter');
  await expect.poll(() => seen.bodies.length).toBe(2);
  // Nothing of the old chat, the unanswered change included, is in the new one.
  const messages = seen.bodies[1].messages;
  expect(messages).toHaveLength(1);
  expect(messages[0].content.every((block: any) => block.type === 'text')).toBe(true);
  expect(JSON.stringify(messages)).not.toContain('make the numbers bigger');
});

test('the Gee button on a cell asks about that cell, not one right-clicked earlier', async ({ page }) => {
  await playGee(page, signedIn);
  await open(page, 'plain.ipynb');
  const cells = page.locator('.jp-Notebook .jp-Cell');
  // Right-click the first cell and close its menu without choosing anything.
  await cells.first().click({ button: 'right' });
  await page.keyboard.press('Escape');
  // Then work in the code cell and use its own Gee button.
  const code = page.locator('.jp-Notebook .jp-CodeCell').first();
  await code.click();
  const number = (await cells.evaluateAll((all, node) => all.indexOf(node as Element), await code.elementHandle())) + 1;
  expect(number).toBeGreaterThan(1);
  await page.evaluate(() =>
    (window as any).jupyterapp.commands.execute('course-kit:gee-ask-cell', { toolbar: true })
  );
  await expect(page.locator('#kg-gee .kg-gee-about .kg-gee-chip-cell')).toHaveText(`Cell ${number}`);
});
