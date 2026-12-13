import { expect, test } from './fixtures';

// The demo's capacity block and epics are relative to today's increment (26Q4 on the fixed test date).
test.describe('capacity planner', () => {
  test('team load: everyone for the current increment, then one person across increments', async ({ page }) => {
    await page.locator('[data-nav="load"]').click();
    await expect(page).toHaveURL(/#\/load$/);
    await expect(page.locator('#inc-picker button.on')).toHaveText(/26Q4/);
    await expect(page.locator('#team-load tbody tr')).toHaveCount(8);
    const lukas = page.locator('#team-load tr[data-person="lukas.brunner"]');
    await expect(lukas).toContainText('42d');
    await expect(lukas).toContainText('129%');
    await expect(lukas).toContainText('1 unsized');
    await expect(page.locator('#stat-over')).toContainText('2 of 8');

    await page.locator('#inc-picker [data-inc="27Q1"]').click();
    await expect(page).toHaveURL(/#\/load\/27Q1$/);
    await expect(lukas).toContainText('43%');

    await page.locator('#inc-picker [data-inc="26Q4"]').click({ modifiers: ['Control'] });
    await expect(page).toHaveURL(/#\/load\/26Q4\+27Q1$/);
    await expect(page.locator('#inc-picker button.on')).toHaveCount(2);
    await expect(lukas).toContainText('84d'); // two quarters of capacity

    await page.locator('#inc-picker [data-inc="27Q1"]').click();
    await expect(page).toHaveURL(/#\/load\/27Q1$/);
    await lukas.locator('a.who').click();
    await expect(page).toHaveURL(/#\/load\/27Q1\/lukas\.brunner$/);
    await expect(page.locator('#person-load')).toContainText('60 days per increment · reserve 30% (team default)');
    await expect(page.locator('#person-load .inc-card')).toHaveCount(5);
    await page.locator('#person-load .inc-card[data-inc="26Q4"]').click();
    await expect(page.locator('#person-load .plan-row')).toHaveCount(8);
    await expect(page.locator('#person-load .plan-row[data-status="done"]')).toContainText('Virtual threads spike');
  });

  test('team board: read-only lanes by person, team or epic, with a dropped area', async ({ page }) => {
    await page.goto('/#/board');
    const board = page.locator('#team-board .plan-board');
    await expect(board.locator('.pb-h[data-col="dropped"]')).toContainText('2');
    await expect(board.locator('.pb-lane[data-lane="marco"]')).toBeVisible();
    await expect(board.locator('.pb-cell[data-col="dropped"] .pb-card')).toHaveCount(2);

    await page.locator('#board-dropped').uncheck();
    await expect(board.locator('.pb-h[data-col="dropped"]')).toHaveCount(0);

    await page.locator('#board-person').selectOption('lukas.brunner');
    await expect(board.locator('.pb-lane')).toHaveCount(1);
    await expect(board.locator('.pb-cell[data-col="in-progress"] .pb-card')).toHaveText([/Consumer group guideline/, /Java 21 migration support/]);
    await expect(board.locator('.pb-card').first()).toHaveAttribute('target', '_blank');

    await page.locator('#inc-picker [data-inc="now"]').click();
    await expect(page).toHaveURL(/#\/board\/now$/);
    await expect(board.locator('.pb-card .cap-tag.inc').first()).toBeVisible();

    await page.locator('[data-by="team"]').click();
    await expect(board.locator('.pb-lane')).toHaveCount(6);
    await page.locator('[data-by="epic"]').click();
    await expect(board.locator('.pb-lane[data-lane*="epics"]').first()).toBeVisible();
  });

  test('capacity overview: where the days go, our initiatives, and Publish to wiki', async ({ page }) => {
    await page.locator('[data-nav="overview"]').click();
    await expect(page).toHaveURL(/#\/overview$/);
    await expect(page.locator('#ov-capacity')).toContainText('430');
    await expect(page.locator('#ov-over')).toContainText('Lukas Brunner');
    await expect(page.locator('#ov-where [data-seg]')).toHaveCount(5); // ours, teams, reserve, free, over
    await expect(page.locator('#ov-supported .hbar-row')).toHaveCount(5);
    await expect(page.locator('#ov-initiatives tbody tr')).toHaveCount(5);
    await expect(page.locator('#ov-initiatives tr', { hasText: 'Tomcat 9 off-boarding' })).toContainText('At risk');
    await expect(page.locator('#ov-year .ov-col')).toHaveCount(5);

    await page.locator('#publish-wiki').click();
    await expect(page.locator('#published a')).toHaveAttribute('href', /\/groups\/architecture\/-\/wikis\/capacity\/26Q4$/);

    await page.locator('#ov-year .ov-col[data-inc="27Q1"]').click();
    await expect(page).toHaveURL(/#\/overview\/27Q1$/);
    await expect(page.locator('#published')).toHaveCount(0);
    await expect(page.locator('#ov-initiatives tbody tr')).toHaveCount(2);
  });
});
