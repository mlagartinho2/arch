import { expect, test } from './fixtures';

// The request page (v0.25): a team's requester asks for capacity, Arch answers on Requests, the team reads the answer.
test.describe('request page', () => {
  test('a team sends a request, Arch accepts it, the team sees the answer', async ({ page, demo }) => {
    // Someone who uses Arch's demo in this browser is signed in already; sign out and try it as a team member.
    await page.goto('/request.html');
    await expect(page.locator('.topbar')).toContainText('Signed in as Marco');
    await page.locator('#rq-signout').click();
    await expect(page.locator('#rq-signin')).toBeVisible();
    await page.locator('#rq-demo').click();
    await expect(page.locator('.topbar')).toContainText('Signed in as Elena Meier');

    await expect(page.locator('#rq-team')).toHaveText('Cards'); // topics.yml: she asks for Cards only, no choice
    await expect(page.locator('#rq-send')).toBeDisabled();
    await expect(page.locator('#rq-missing')).toContainText('what you need');
    await page.locator('#rq-title').fill('Review of the feature store design');
    await page.locator('#rq-days').fill('6');
    await page.locator('#rq-domains [data-domain="ai"]').click();
    await page.locator('#rq-quarter [data-inc="27Q2"]').click();
    await page.locator('#rq-priority').getByRole('button', { name: 'Blocking' }).click();
    await page.locator('#rq-needed').fill('2027-05-31');
    // One or more expertise; no one in particular (v0.25.3).
    await page.locator('#rq-domains [data-domain="vulnerabilities"]').click();
    await expect(page.locator('#rq-users')).toHaveCount(0);
    // Details: rich text by default on this page.
    await page.locator('#rq-rich .ProseMirror').click();
    await page.keyboard.type('We need a review before the build starts.');
    await expect(page.locator('#rq-preview')).toContainText('Who:** AI, Vulnerabilities');
    await expect(page.locator('#rq-preview')).toContainText('Quarter:** 27Q2');
    await page.locator('#rq-send').click();

    await expect(page).toHaveURL(/request\.html#\/mine$/);
    expect((await demo.issueByTitle('Review of the feature store design'))?.description).toContain('We need a review before the build starts.');
    const mine = page.locator('.rq-card[data-request="Review of the feature store design"]');
    await expect(mine).toHaveAttribute('data-state', 'waiting');
    await expect(mine).toContainText('needed by 2027-05-31');
    await expect(mine).toContainText('AI, Vulnerabilities');
    await expect(page.locator('.rq-card[data-request="Kafka topic naming review"]')).toHaveAttribute('data-state', 'declined');
    await expect(page.locator('.rq-card[data-request="Kafka topic naming review"] .rq-reply')).toContainText('event naming standard');

    // In Arch, the request waits on Requests with its load impact; accept it.
    await page.goto('/#/requests');
    const row = page.locator('#early-requests .req-row[data-issue="Review of the feature store design"]');
    await expect(row).toContainText('Priya Nair'); // the experts of the chosen domains are booked
    await expect(row).toContainText('Daniel Frei');
    await expect(row).toContainText('Blocking');
    await expect(page.locator('#request-page-link')).toHaveAttribute('href', /request\.html$/);
    await row.locator('[data-answer="accepted"]').click();
    await page.locator('#answer-send').click();
    await expect(row).toHaveCount(0);

    await page.goto('/request.html#/mine');
    await expect(page.locator('.topbar')).toContainText('Signed in as Elena Meier');
    await expect(mine).toHaveAttribute('data-state', 'accepted');
    await expect(mine.locator('.rq-reply')).toContainText('@priya.nair and @daniel.frei can support you in 27Q2');
  });

  test("someone who isn't a requester is told whom to ask", async ({ page, demo }) => {
    // Marco is in the capacity block (the architecture team): he may ask for any team.
    await page.goto('/request.html');
    await expect(page.locator('.topbar')).toContainText('Signed in as Marco');
    await expect(page.locator('select#rq-team option')).toHaveCount(6); // "Pick your team" and the five teams
    // Someone topics.yml doesn't name as a requester gets the list of requesters instead of the form.
    await demo.db('(db) => { db.users.push({ id: 99, username: "max.muster", name: "Max Muster" }); }');
    await page.evaluate(() => {
      localStorage.setItem('arch.request.v1', JSON.stringify({ kind: 'demo', as: 'max.muster' }));
      localStorage.setItem('arch.demo-db.v11', JSON.stringify((window as unknown as { __archDemo: { db: unknown } }).__archDemo.db));
    });
    await page.reload();
    await expect(page.locator('#rq-not-requester')).toContainText('Cards: @anna.keller, @elena.meier');
    await expect(page.locator('#rq-form')).toHaveCount(0);
  });
});
