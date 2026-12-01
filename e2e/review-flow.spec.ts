import { test, expect, type Page } from '@playwright/test';

const API = process.env.E2E_MODE === 'api';

test.beforeEach(async ({ request }) => {
  if (!API) return; // static mode: each test starts with an empty browser profile
  const r = await request.post(`${process.env.E2E_REVIEW_API ?? 'http://127.0.0.1:8081'}/internal/demo-reset`, {
    headers: { 'X-Service-Token': process.env.SERVICE_TOKEN ?? 'local-demo-service-token' },
  });
  expect(r.ok()).toBeTruthy();
});

async function openLarkfield(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: /Larkfield Docs/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Is customer data encrypted in transit?' })).toBeVisible();
}

test('open, accept, reload, load a new source version, re-review with the earlier decision kept', async ({ page }) => {
  // 1. Open a proposal and its quoted sentence.
  await openLarkfield(page);
  await expect(page.locator('.answer .status')).toHaveText('Public statement found');
  await expect(page.locator('.sheet .cited')).toContainText('Data in transit between the Larkfield apps and our servers is protected with TLS 1.2 or higher.');
  await expect(page.locator('.sheet mark.scoped', { hasText: 'TLS 1.2 or higher' })).toBeVisible();

  // 2. Accept it.
  await page.getByRole('button', { name: 'Accept answer' }).click();
  await expect(page.locator('.stamp')).toContainText('Answer reviewed');
  await expect(page.locator('.states')).toContainText('Source current');

  // 3. Reload and find the decision again.
  await page.reload();
  await page.getByRole('button', { name: /Larkfield Docs/ }).click();
  await expect(page.locator('.stamp')).toContainText('Answer reviewed');
  await expect(page.locator('.stamp')).toContainText('on source v1');

  // A footer-only version: page hash changes, nothing to re-review.
  await page.getByRole('button', { name: /Load source version v2/ }).click();
  await expect(page.locator('.sim-note')).toContainText('The page hash changed. Every quoted passage is unchanged');
  await expect(page.locator('.stamp')).toContainText('Answer reviewed');
  await expect(page.locator('.sheet-foot')).toContainText('Same passage as in v1');

  // 4. Load the version where a qualifier was added next to the quoted sentence.
  await page.getByRole('button', { name: /Load source version v3/ }).click();
  await expect(page.locator('.sim-note')).toContainText('1 reviewed answer now needs re-review');

  // 5. Needs re-review, the earlier decision still readable.
  await expect(page.locator('.stamp')).toContainText('Needs re-review');
  await expect(page.locator('.states')).toContainText('Source changed');
  await expect(page.locator('.sheet .cited')).toContainText('legacy desktop sync clients');
  await expect(page.locator('.sheet-foot')).toContainText('Changed since v1');
  await expect(page.locator('.history')).toContainText('Accepted the proposal');
  await expect(page.locator('.history')).toContainText('standing on source v1');
  await expect(page.locator('.questions')).toContainText('re-review');

  // Reviewing again stands on v3.
  await page.getByRole('button', { name: 'Accept again' }).click();
  await expect(page.locator('.stamp')).toContainText('Answer reviewed');
  await expect(page.locator('.stamp')).toContainText('on source v3');
  await expect(page.locator('.history li')).toHaveCount(2);
});

test('a conflicting answer cannot be accepted; the analyst writes it, and it is marked as theirs', async ({ page }) => {
  await openLarkfield(page);
  await page.locator('.questions').getByRole('button', { name: /backups taken/ }).click();
  await expect(page.locator('.answer .status')).toHaveText('Conflicting');
  await expect(page.locator('.sheet')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Accept answer' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Write the answer' }).click();
  await page.getByRole('button', { name: 'Save answer' }).click();
  await expect(page.locator('.notice')).toContainText('Write the answer (1 to 2000 characters).');

  await page.getByLabel('Answer for this question').fill('Ninety days, per the signed terms. Asked the vendor to fix the security page.');
  await page.getByRole('button', { name: 'Save answer' }).click();
  await expect(page.locator('.analyst-answer')).toContainText('Ninety days, per the signed terms');
  await expect(page.locator('.analyst-answer')).toContainText('Not a public statement');
  await expect(page.locator('.states')).toContainText('Answer reviewed');
});

test('a scope word lights the same words in the quoted sentence', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 2, name: 'Is customer data encrypted in transit?' })).toBeVisible();
  const term = page.locator('.term', { hasText: 'across public networks' });
  await term.hover();
  await expect(page.locator('mark.lit')).toHaveText('across public networks');
  await page.mouse.move(0, 0);
  await expect(page.locator('mark.lit')).toHaveCount(0);
});

test('a question with no public sentence lists the pages that were read', async ({ page }) => {
  await page.goto('./');
  await page.locator('.questions').getByRole('button', { name: /control its own encryption keys/ }).click();
  await expect(page.locator('.answer .status')).toHaveText('Not found in reviewed sources');
  await expect(page.locator('.empty-sheet')).toContainText('www.atlassian.com/legal/security-measures');
  await expect(page.getByRole('button', { name: 'Write the answer' })).toBeVisible();
});

test('phone width: no sideways scroll, questions step in order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 2, name: 'Is customer data encrypted in transit?' })).toBeVisible();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText(/current independent audit report/);
  await expect(page.locator('.qnav select')).toHaveValue('q-audit');
  await page.getByRole('button', { name: 'Previous question' }).click();
  await page.getByRole('button', { name: 'Previous question' }).click();
  await expect(page.getByRole('button', { name: 'Previous question' })).toBeDisabled();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
