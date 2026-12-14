import { expect, test, typeAtEnd } from './fixtures';

// The request page (v0.25): a team asks for capacity, Arch answers on Requests, the team reads the answer.
test.describe('request page', () => {
  test('a team sends a request, Arch accepts it, the team sees the answer', async ({ page }) => {
    // Someone who uses Arch's demo in this browser is signed in already; sign out and try it as a team member.
    await page.goto('/request.html');
    await expect(page.locator('.topbar')).toContainText('Signed in as Marco');
    await page.locator('#rq-signout').click();
    await expect(page.locator('#rq-signin')).toBeVisible();
    await page.locator('#rq-demo').click();
    await expect(page.locator('.topbar')).toContainText('Signed in as Sofia Ricci');

    await expect(page.locator('#rq-team')).toHaveValue('Data'); // she is a contact of Data in topics.yml
    await expect(page.locator('#rq-send')).toBeDisabled();
    await expect(page.locator('#rq-missing')).toContainText('what you need');
    await page.locator('#rq-title').fill('Review of the feature store design');
    await page.locator('#rq-days').fill('6');
    await page.locator('#rq-domains [data-domain="ai"]').click();
    await page.locator('#rq-quarter [data-inc="27Q2"]').click();
    await page.locator('#rq-priority').getByRole('button', { name: 'Blocking' }).click();
    await page.locator('#rq-needed').fill('2027-05-31');
    await typeAtEnd(page, 'rq-details', 'We need a review before the build starts.');
    await expect(page.locator('#rq-preview')).toContainText('Who:** AI');
    await expect(page.locator('#rq-preview')).toContainText('Quarter:** 27Q2');
    await page.locator('#rq-send').click();

    await expect(page).toHaveURL(/request\.html#\/mine$/);
    const mine = page.locator('.rq-card[data-request="Review of the feature store design"]');
    await expect(mine).toHaveAttribute('data-state', 'waiting');
    await expect(mine).toContainText('needed by 2027-05-31');
    await page.locator('#rq-filter').selectOption('Data');
    await expect(page.locator('.rq-card[data-request="Kafka topic naming review"]')).toHaveAttribute('data-state', 'declined');
    await expect(page.locator('.rq-card[data-request="Kafka topic naming review"] .rq-reply')).toContainText('event naming standard');

    // In Arch, the request waits on Requests with its load impact; accept it.
    await page.goto('/#/requests');
    const row = page.locator('#early-requests .req-row[data-issue="Review of the feature store design"]');
    await expect(row).toContainText('Priya Nair');
    await expect(row).toContainText('Blocking');
    await expect(page.locator('#request-page-link')).toHaveAttribute('href', /request\.html$/);
    await row.locator('[data-answer="accepted"]').click();
    await page.locator('#answer-send').click();
    await expect(row).toHaveCount(0);

    await page.goto('/request.html#/mine');
    await expect(page.locator('.topbar')).toContainText('Signed in as Sofia Ricci');
    await expect(mine).toHaveAttribute('data-state', 'accepted');
    await expect(mine.locator('.rq-reply')).toContainText('@priya.nair can support you in 27Q2');
  });
});
