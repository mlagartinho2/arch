import { expect, test, toast } from './fixtures';

test.describe('component updates', () => {
  test('the version grid reads every team component; selected ones start an update campaign', async ({ page, demo }) => {
    await page.goto('/#/topics/updates');
    await expect(page.locator('.comp-grid tbody tr')).toHaveCount(12);
    await expect(page.locator('tr[data-component="ledger"]')).toContainText('9.0.85');
    await expect(page.locator('tr[data-component="ledger"] .st-chip')).toHaveText('Below baseline');
    await expect(page.locator('tr[data-component="cards-statements"] .vs-allowed')).toContainText('17 until 2027-03-31');

    await page.locator('#f-tech').selectOption('spring-boot');
    await page.locator('#f-status').selectOption('below');
    await expect(page.locator('.comp-grid tbody tr')).toHaveCount(4);
    for (const box of await page.locator('.comp-grid tbody input[type="checkbox"]').all()) await box.check();
    await expect(page.locator('#sel-bar')).toContainText('4 components selected in 4 teams');
    await expect(page.locator('#sel-target')).toHaveValue('spring-boot:3.5');
    await page.locator('#start-campaign').click();

    await expect(page.locator('#camp-title')).toHaveValue('Move to Spring Boot 3.5 or later');
    await expect(page.locator('#camp-check')).toContainText('4 components in 4 teams');
    await expect(page.locator('.team-pick-row')).toHaveCount(4);
    await expect(page.locator('.team-pick-row[data-team="Cards"] .pick-comps')).toHaveText('cards-statements');
    await page.locator('#camp-create').click();

    await expect(page.locator('#campaign-page')).toBeVisible();
    await expect(page.locator('.comp-check tbody tr')).toHaveCount(4);
    await expect(page.locator('#camp-check')).toContainText('0 of 4 components on Spring Boot 3.5 or later');
    const cards = (await demo.issueByTitle('Cards: Move to Spring Boot 3.5 or later'))!;
    expect(cards.description).toContain('- [ ] cards-statements');
    expect(cards.description).not.toContain('cards-api');
    expect(cards.description).toContain('<!-- fu:components=platform%2Fcrew-cards%2Fcards-statements -->');
    const parent = (await demo.issueByTitle('Move to Spring Boot 3.5 or later'))!;
    expect(parent.description).toContain('<!-- fu:check=spring-boot:3.5 -->');
  });

  test('an update campaign follows the code: Read again closes and reopens team issues; exceptions count', async ({ page, demo }) => {
    const camp = (await demo.issueByTitle('Move WAR apps off Tomcat 9'))!;
    await page.goto(`/#/topics/updates/campaign/${camp.iid}`);
    await expect(page.locator('tr[data-component="ledger"]')).toHaveAttribute('data-state', 'below');
    await expect(page.locator('tr[data-component="loan-calculator"]')).toHaveAttribute('data-state', 'verified');

    // Payments moves ledger to Tomcat 10.1; Lending's loan-calculator goes back to 9.
    await demo.db(`(db) => {
      const f = (name) => Object.keys(db.files).find((k) => k.startsWith(db.projects.find((p) => p.path_with_namespace.endsWith('/' + name)).id + ':main:pom.xml'));
      db.files[f('ledger')] = db.files[f('ledger')].replace('9.0.85', '10.1.34');
      db.files[f('loan-calculator')] = db.files[f('loan-calculator')].replace('10.1.30', '9.0.90');
    }`);
    await page.locator('#read-again').click();
    await expect(toast(page).first()).toHaveText('Following the code: 1 team issue closed, 1 reopened');
    await expect(page.locator('tr[data-team="Payments"]')).toHaveAttribute('data-state', 'fixed');
    await expect(page.locator('tr[data-team="Lending"]')).toHaveAttribute('data-state', 'open');
    const lending = (await demo.issueByTitle('Lending: Move WAR apps off Tomcat 9'))!;
    expect((await demo.notes(lending.iid)).map((n) => n.body)).toContain('↩️ Reopened by Arch: loan-calculator is on Tomcat 9.0.90 (needs Tomcat 10.1 or later).');

    await page.locator('tr[data-component="loan-calculator"] [data-act="exception"]').click();
    await expect(page.locator('#ex-save')).toBeDisabled();
    await page.locator('#ex-until').fill('2027-01-31');
    await page.locator('#ex-why').fill('vendor library supports 10.1 in January');
    await page.locator('#ex-save').click();
    await expect(page.locator('tr[data-component="loan-calculator"]')).toHaveAttribute('data-state', 'exception');
    await page.locator('#read-again').click();
    await expect(page.locator('tr[data-team="Lending"]')).toHaveAttribute('data-state', 'fixed');
  });
});
