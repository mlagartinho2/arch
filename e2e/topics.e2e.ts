import { expect, test, toast, typeAtEnd } from './fixtures';

test.describe('topics', () => {
  test('portfolio: My topics by default, all topics on demand; the nav lists my topics', async ({ page }) => {
    await page.locator('[data-nav="topics"]').click();
    await expect(page).toHaveURL(/#\/topics$/);
    await expect(page.locator('#portfolio .topic-card')).toHaveCount(3);
    await expect(page.locator('#portfolio .topic-card[data-topic="architecture"]')).toContainText('Mine');
    await page.locator('[data-filter="all"]').click();
    await expect(page.locator('#portfolio .topic-card')).toHaveCount(10);
    await expect(page.locator('.topic-card[data-topic="vulnerabilities"]')).toContainText('1 of 4 teams fixed');
    await expect(page.locator('[data-nav="topic-rest"]')).toBeVisible();

    await page.locator('.topic-card[data-topic="java"]').click();
    await expect(page.locator('#topic-page')).toHaveAttribute('data-topic', 'java');
    await expect(page.locator('#topic-page .team-row[data-team="Cards"] .cell')).toHaveText('2 late');
    await expect(page.locator('#topic-page .campaign-row')).toContainText(['Migrate services to Java 21', 'Upgrade jackson-databind']);
  });

  test('matrix: a late cell lists what the team owes; Remind mentions the contact', async ({ page, demo }) => {
    await page.goto('/#/matrix');
    await page.locator('tr[data-team="Cards"] td[data-topic="java"] .cell').click();
    await expect(page.locator('#cell-detail')).toContainText('Cards × Java');
    await expect(page.locator('#cell-detail .row')).toHaveCount(2);
    await page.locator('#nudge-cell').click();
    await expect(toast(page).first()).toHaveText('Reminded 2 issues');
    const java = (await demo.issueByTitle('Cards: Migrate services to Java 21'))!;
    expect((await demo.notes(java.iid)).some((n) => !n.system && n.body.startsWith('@anna.keller Friendly reminder'))).toBe(true);
    expect((await demo.issue(java.iid)).due_date).toBe('2026-11-22'); // a reminder doesn't move the deadline
  });

  test('campaign: mark a team not affected, another fixed', async ({ page, demo }) => {
    const camp = (await demo.issueByTitle('Upgrade jackson-databind to the patched release'))!;
    await page.goto(`/#/topics/vulnerabilities/campaign/${camp.iid}`);
    await expect(page.locator('#camp-summary')).toContainText('1 of 4 teams fixed');

    await page.locator('tr[data-team="Onboarding"] [data-act="not-affected"]').click();
    await expect(page.locator('#answer-save')).toBeDisabled(); // a reason is required
    await page.locator('#answer-text').fill('no Jackson in our services');
    await page.locator('#answer-save').click();
    await expect(toast(page).first()).toHaveText('Onboarding: not affected');
    await expect(page.locator('tr[data-team="Onboarding"]')).toHaveAttribute('data-state', 'not-affected');

    await page.locator('tr[data-team="Cards"] [data-act="fixed"]').click();
    await page.locator('#answer-text').fill('!42');
    await page.locator('#answer-save').click();
    await expect(page.locator('tr[data-team="Cards"]')).toHaveAttribute('data-state', 'fixed');
    await expect(page.locator('#camp-summary')).toContainText('2 of 3 teams fixed');

    const onb = (await demo.issueByTitle('Onboarding: Upgrade jackson-databind to the patched release'))!;
    expect(onb.state).toBe('closed');
    expect(onb.description).toContain('<!-- fu:outcome=not-affected -->');
  });

  test('new campaign: one issue per chosen team, assigned to its contact, with its components', async ({ page, demo }) => {
    await page.goto('/#/topics/vulnerabilities');
    await page.locator('#new-campaign').click();
    await expect(page.locator('#camp-create')).toBeDisabled();
    await page.locator('#camp-title').fill('Replace Node 18 base images');
    // The lead domain's tag is not a link here: clicking it keeps the form and what was typed.
    await page.locator('.topic-pick .topic-tag.lead').click();
    await expect(page.locator('#camp-title')).toHaveValue('Replace Node 18 base images');
    // The people list shows names; the lead field shows the chosen person's name next to the username.
    await expect(page.locator('#users option[value="daniel.frei"]')).toHaveAttribute('label', 'Daniel Frei');
    // It holds every project member, not only people already on issues.
    await expect(page.locator('#users option')).toHaveCount(9);
    await expect(page.locator('#users option[value="elena.meier"]')).toHaveAttribute('label', 'Elena Meier'); // a member on no issue
    await expect(page.locator('.lead-pick .who')).toContainText('Daniel Frei');
    await page.locator('.topic-pick .chip', { hasText: 'Frontends (React)' }).click();
    await page.locator('.team-pick-row[data-team="Lending"] input[type="checkbox"]').uncheck();
    await typeAtEnd(page, 'camp-editor', 'Move to Node 22');
    await expect(page.locator('#will-create li')).toHaveCount(5);
    await page.locator('#camp-create').click();

    await expect(page.locator('#campaign-page')).toBeVisible();
    await expect(page.locator('#campaign-page .topic-hero h2')).toContainText('Replace Node 18 base images');
    await expect(page.locator('.camp-table tbody tr')).toHaveCount(4);
    const parent = (await demo.issueByTitle('Replace Node 18 base images'))!;
    expect(parent.labels).toEqual(['fu::campaign', 'topic::vulnerabilities', 'topic:react', 'severity::high']);
    expect(parent.assignees[0].username).toBe('daniel.frei');
    const cards = (await demo.issueByTitle('Cards: Replace Node 18 base images'))!;
    expect(cards.assignees[0].username).toBe('anna.keller');
    expect(cards.description).toContain('- [ ] cards-api');
    expect(cards.description).toContain('Move to Node 22');
    expect(await demo.issueByTitle('Lending: Replace Node 18 base images')).toBeUndefined();
  });

  test('item: change its topics', async ({ page, demo }) => {
    await page.goto('/#/item/8');
    await expect(page.locator('#it-topics .topic-tag')).toHaveText(['Architecture · lead']);
    await page.locator('#it-topics-edit').click();
    await page.locator('#it-lead-topic').selectOption('java');
    await page.locator('.topics-box .chip', { hasText: 'Architecture' }).click();
    await page.locator('#it-topics-save').click();
    await expect(toast(page).first()).toHaveText('Domains saved');
    await expect(page.locator('#it-topics .topic-tag')).toHaveText(['Java · lead', 'Architecture']);
    expect((await demo.issue(8)).labels).toEqual(['fu::action', 'topic::java', 'topic:architecture']);
  });
});
