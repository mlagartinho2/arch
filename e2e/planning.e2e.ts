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

  test("requests: answer other teams on their issues; a decline needs a reason and takes us off", async ({ page }) => {
    await page.locator('[data-nav="requests"]').click();
    await expect(page).toHaveURL(/#\/requests$/);
    await expect(page.locator('[data-tab="open"] .count')).toHaveText('25'); // 22 team issues + 3 early requests
    await expect(page.locator('[data-tab="planning"] .count')).toHaveText('1');
    const batch = page.locator('.req-row[data-issue="Batch framework choice"]');
    await expect(batch).toContainText('110%');
    await expect(batch).toContainText('129%');

    await batch.locator('[data-answer="declined"]').click();
    await expect(page.locator('#answer-send')).toBeDisabled();
    await page.locator('#answer-editor .cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('we are full this quarter.');
    await page.locator('#answer-send').click();
    await expect(batch).toHaveCount(0);
    await expect(page.locator('[data-tab="open"] .count')).toHaveText('24');

    const cards = page.locator('.req-row[data-issue="Card vault Java client"]');
    await cards.locator('[data-answer="planning"]').click();
    await page.locator('#answer-send').click();
    await expect(cards).toHaveCount(0);
    await page.locator('[data-tab="planning"]').click();
    await expect(page.locator('.req-row')).toHaveCount(2);

    await page.locator('[data-tab="open"]').click();
    await page.locator('#req-person').selectOption('anna.keller');
    await page.locator('.req-group[data-inc="26Q4"] h4 input').check();
    await page.locator('#req-accept-picked').click();
    await expect(page.locator('#req-empty')).toBeVisible();
    await page.locator('[data-tab="answered"]').click();
    await expect(page.locator('.req-row[data-issue="Cards frontend review"]')).toBeVisible();

    // Team load follows: Lukas lost the declined 8 days.
    await page.goto('/#/load');
    await expect(page.locator('#team-load tr[data-person="lukas.brunner"]')).toContainText('110%');
  });

  test('early requests: from the issue template, answered and closed in the follow-ups project', async ({ page }) => {
    await page.goto('/#/requests');
    const early = page.locator('#early-requests');
    await expect(early.locator('.req-row')).toHaveCount(3);
    await expect(page.locator('[data-tab="open"] .count')).toHaveText('25');
    const llm = early.locator('.req-row[data-issue="LLM vendor evaluation for customer insights"]');
    await expect(llm).toContainText('Priya Nair');
    await expect(llm).toContainText('→');
    await expect(early.locator('.req-row[data-issue="Help with the mobile app architecture"] .req-problems')).toContainText('isn\'t like 27Q3');

    await page.locator('#early-template-add').click();
    await expect(page.locator('#early-template-mr')).toHaveAttribute('href', /merge_requests\/\d+$/);

    await llm.locator('[data-answer="accepted"]').click();
    await page.locator('#answer-send').click();
    await expect(llm).toHaveCount(0);
    await page.locator('[data-tab="answered"]').click();
    await expect(llm).toBeVisible();
    await llm.locator('[data-answer="close"]').click();
    await page.locator('#answer-send').click();
    await expect(llm).toHaveCount(0);
  });

  test('quarter planning: the next quarter per person; move our epic, set a weight, hand over, commit', async ({ page }) => {
    await page.locator('[data-nav="quarter"]').click();
    await expect(page).toHaveURL(/#\/quarter$/);
    await expect(page.locator('#qp-inc button.on')).toHaveText('27Q1');
    await page.locator('.qp-person[data-person="lukas.brunner"]').click();
    await expect(page).toHaveURL(/#\/quarter\/27Q1\/lukas\.brunner$/);
    const lukas = page.locator('.qp-person[data-person="lukas.brunner"] .pct');
    const detail = page.locator('#qp-person');
    await expect(detail.locator('.qp-row[data-issue="Consumer group guideline"] .cap-tag.carry')).toBeVisible();
    await expect(detail.locator('.qp-row[data-issue="Data contracts standard"] .cap-tag.req')).toBeVisible();
    const before = await lukas.textContent();
    await page.locator('#qp-carry input').uncheck();
    await expect(lukas).toHaveText('43%'); // 18 of 42 days without carry-over
    await page.locator('#qp-carry input').check();
    await expect(lukas).toHaveText(before!);

    await detail.locator('.qp-row[data-issue="Outbox pattern standard"] [data-act="move"]').click();
    await page.locator('#answer-box [data-to="27Q2"]').click();
    await page.locator('#answer-send').click();
    await expect(detail.locator('.qp-row[data-issue="Outbox pattern standard"]')).toHaveCount(0);

    const test = detail.locator('.qp-row[data-issue="Testcontainers rollout"]');
    await test.locator('input').fill('4');
    await test.locator('[data-act="weight"]').click();
    await expect(test.locator('.num')).toHaveText('4d');

    await detail.locator('.qp-row[data-issue="Java 21 migration support"] [data-act="handover"]').click();
    await page.locator('#qp-handover-to').selectOption('priya.nair');
    await page.locator('#answer-send').click();
    await expect(detail.locator('.qp-row[data-issue="Java 21 migration support"]')).toHaveCount(0);
    await page.locator('.qp-person[data-person="priya.nair"]').click();
    await expect(page.locator('#qp-person .qp-row[data-issue="Java 21 migration support"]')).toBeVisible();

    await page.locator('#qp-commit').click();
    await expect(page.locator('#qp-committed a')).toHaveAttribute('href', /merge_requests\/\d+$/);
  });
  test('absences: shown on team load, imported from a CSV export', async ({ page }) => {
    await page.goto('/#/load/27Q1');
    const anna = page.locator('#team-load tr[data-person="anna.keller"]');
    await expect(anna).toContainText('5d away');
    await expect(anna).toContainText('38.5d'); // (60 - 5) less the 30% reserve

    await page.locator('#absence-open').click();
    const csv = [
      'User,Name,Type,Start,Half,End,Half,Days,Comment',
      'Jonas Weber,,Vacation,01/11/2027,,01/15/2027,,5,Family',
      'jonas.weber,,Doctor,02/02/2027,X,,,,',
      'nobody,,Vacation,01/11/2027,,01/15/2027,,,',
      'jonas.weber,,Vacation,2027-03-01,,03/02/2027,,,',
    ].join('\n');
    await page.locator('#absence-file').evaluate((el: HTMLInputElement, text) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'absences.csv', { type: 'text/csv' }));
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, csv);
    await expect(page.locator('#absence-summary')).toContainText('2 absences for 1 person');
    await expect(page.locator('#absence-problems')).toContainText('Line 5');
    await expect(page.locator('#absence-unknown')).toContainText('nobody (1)');
    await expect(page.locator('#absence-import tr[data-person="jonas.weber"] td[data-inc="27Q1"]')).toHaveText('5.5d');
    await page.locator('#absence-save').click();
    await expect(page.locator('#absence-import')).toHaveCount(0);
    await expect(page.locator('#team-load tr[data-person="jonas.weber"]')).toContainText('5.5d away');
    await expect(anna).toContainText('5d away'); // others keep theirs

    await page.locator('#team-load tr[data-person="jonas.weber"] a.who').click();
    await expect(page.locator('#person-absences li')).toHaveCount(2);
    await expect(page.locator('#person-absences')).toContainText('Family');
  });
});
