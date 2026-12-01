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
  await expect(page.locator('.states')).toContainText('Matches loaded version');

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

test('a question with no public sentence lists the pages that were read, and only those', async ({ page }) => {
  await page.goto('./');
  await page.locator('.questions').getByRole('button', { name: /control its own encryption keys/ }).click();
  await expect(page.locator('.answer .status')).toHaveText('Not found in reviewed sources');
  await expect(page.locator('.empty-sheet')).toContainText('www.atlassian.com/legal/security-measures');
  await expect(page.locator('.empty-sheet')).toContainText('www.atlassian.com/trust/security/security-testing');
  await expect(page.locator('.empty-sheet')).toContainText('Only these pages were read. Another page of the vendor may answer it.');
  await expect(page.locator('.empty-sheet .margin-note')).toContainText('Absence from these pages is not a no');
  await expect(page.getByRole('button', { name: 'Write the answer' })).toBeVisible();
});

test('a two-part question answered by half a sentence is scope unclear, not a yes', async ({ page }) => {
  await page.goto('./');
  await page.locator('.questions').getByRole('button', { name: /backups taken/ }).click();
  await expect(page.locator('.answer .status')).toHaveText('Scope unclear');
  await expect(page.locator('.answer .proposed')).toContainText('No answer proposed');
  await expect(page.getByRole('button', { name: 'Accept answer' })).toHaveCount(0);
  await expect(page.locator('.margin-note')).toContainText('How long backups are kept');
});

test('first screen: the proposed answer and its highlighted sentence are both in view, with the note facing the sentence', async ({ page }) => {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto('./');
    await expect(page.locator('.q-of')).toHaveText('Question 1 of 10, Atlassian');
    const yes = (await page.locator('.proposed .yes').boundingBox())!;
    const mark = (await page.locator('.cited mark').last().boundingBox())!;
    expect(yes.y + yes.height, `answer in view at ${width}`).toBeLessThanOrEqual(height);
    expect(mark.y + mark.height, `sentence in view at ${width}`).toBeLessThanOrEqual(height);
    const note = (await page.locator('.cited-row .margin-note').boundingBox())!;
    const cited = (await page.locator('.cited').boundingBox())!;
    if (width >= 1440) {
      expect(note.x, 'note in the margin, right of the sentence').toBeGreaterThan(cited.x + cited.width);
      expect(Math.abs(note.y - cited.y), 'note level with the sentence').toBeLessThan(40);
    } else {
      expect(note.y, 'note right under the sentence').toBeGreaterThan(cited.y);
    }
    await expect(page.locator('.margin-note').first()).toContainText('the clause above speaks of networks in general');
  }
});

test('the status marks have a legend next to the question list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  const legend = page.locator('.legend');
  for (const label of ['Public statement found', 'Scope unclear', 'Not found in reviewed sources', 'Conflicting']) {
    await expect(legend).toContainText(label);
  }
});

test('the source-change simulation opens from the first screen', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /Simulate a source change/ }).click();
  await expect(page.getByRole('button', { name: /Larkfield Docs/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { level: 2, name: 'Is customer data encrypted in transit?' })).toBeVisible();
  await expect(page.locator('#sim')).toBeFocused();
  await expect(page.locator('#sim')).toContainText('Accept this answer first');
  await expect(page.getByRole('button', { name: /Load source version v2/ })).toBeInViewport();
});

test('phone width: no sideways scroll, questions step in order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 2, name: 'Is customer data encrypted in transit?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous question' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next question' }).click();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText(/current independent audit report/);
  await expect(page.locator('.qnav select')).toHaveValue('q-audit');
  await page.getByRole('button', { name: 'Previous question' }).click();
  await page.getByRole('button', { name: 'Previous question' }).click();
  await expect(page.getByRole('button', { name: 'Previous question' })).toBeDisabled();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});

// Browser storage of the static page. Skipped against the Docker setup, where decisions live in MySQL.
test.describe('static page storage', () => {
  test.skip(API, 'static build only');
  const KEY = 'public-source-review.v1';

  for (const stored of ['null', '{}', '[]', '"text"', 'not json', '{"decisions":5,"answers":null}',
    '{"decisions":[],"answers":{"atl-transit":{"decisionId":99,"version":1,"reviewState":"REVIEWED","evidenceState":"CURRENT"}},"loaded":{"lark-security":["v9"]}}']) {
    test(`a stored value of ${stored} does not stop the page`, async ({ page }) => {
      await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, stored]);
      await page.goto('./');
      await expect(page.getByRole('heading', { level: 2, name: 'Is customer data encrypted in transit?' })).toBeVisible();
      await expect(page.locator('.states')).toContainText('Not reviewed');
      await page.getByRole('button', { name: 'Accept answer' }).click();
      await expect(page.locator('.stamp')).toContainText('Answer reviewed');
    });
  }

  test('a write the browser refuses is said on screen, not passed off as saved', async ({ page }) => {
    await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }; });
    await page.goto('./');
    await page.getByRole('button', { name: 'Accept answer' }).click();
    await expect(page.locator('.stamp')).toContainText('Answer reviewed');
    await expect(page.locator('.notice')).toContainText('this browser refused to save it, so it will be gone after a reload');
  });

  test('two tabs: a decision made in one is not lost when the other decides', async ({ context }) => {
    const one = await context.newPage();
    const two = await context.newPage();
    await one.goto('./');
    await two.goto('./');
    await one.getByRole('button', { name: 'Accept answer' }).click();
    await expect(one.locator('.stamp')).toContainText('Answer reviewed');
    // The second tab was opened before that decision and decides on another question.
    await two.locator('.questions').getByRole('button', { name: /encrypted at rest/ }).click();
    await two.getByRole('button', { name: 'Accept answer' }).click();
    await expect(two.locator('.stamp')).toContainText('Answer reviewed');
    await one.reload();
    await expect(one.locator('.questions .rv-done')).toHaveCount(2);
    await expect(one.locator('.stamp')).toContainText('Answer reviewed');
    // The other tab shows the first tab's decision too.
    await two.locator('.questions').getByRole('button', { name: /encrypted in transit/ }).click();
    await expect(two.locator('.stamp')).toContainText('Answer reviewed');
  });
});
