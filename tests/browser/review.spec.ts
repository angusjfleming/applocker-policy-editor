import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import axe from 'axe-core';

const SAMPLE = readFileSync('tests/fixtures/sample-policy.xml', 'utf8');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { showOpenFilePicker: undefined, showSaveFilePicker: undefined });
  });
  await page.goto('/');
});

async function open(page: Page, xml: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Open/ }).click();
  await (await chooser).setFiles({ name: 'policy.xml', mimeType: 'text/xml', buffer: Buffer.from(xml) });
}

const pressSave = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();
const review = (page: Page) => page.getByRole('dialog', { name: 'Review changes' });

async function finishSaving(page: Page): Promise<string> {
  const download = page.waitForEvent('download');
  await review(page).getByRole('button', { name: 'Save policy' }).click();
  return readFileSync(await (await download).path(), 'utf8');
}

const policy = (...collections: string[]) => `<AppLockerPolicy Version="1">${collections.join('')}</AppLockerPolicy>`;

test('E3: the review shows each change, and cancelling saves nothing', async ({ page }) => {
  let downloads = 0;
  page.on('download', () => downloads++);
  await open(page, SAMPLE);
  await page.getByRole('button', { name: 'Vendor X' }).click();
  await page.getByRole('region', { name: 'Rule details' }).getByLabel('Action').selectOption('Deny');
  await page.getByRole('button', { name: /^Installers/ }).click();
  await page.getByRole('button', { name: 'Add default rules' }).click();

  await pressSave(page);
  await expect(review(page).locator('.review-summary')).toBeFocused();
  await expect(review(page)).toContainText('3 rules added, 1 rule changed.');
  await expect(review(page).getByRole('row', { name: 'Action Allow Deny' })).toBeVisible();
  const installers = review(page).getByRole('region', { name: 'Installers' });
  await expect(installers.getByRole('listitem')).toHaveCount(0);
  await installers.getByText('3 default rules added').click();
  await expect(installers.getByRole('listitem')).toHaveCount(3);
  await expect(review(page)).toContainText('does not include Scripts and DLLs (advanced)');

  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(review(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeFocused();
  await expect(page.getByText('(unsaved changes)')).toBeVisible();
  expect(downloads).toBe(0);

  await pressSave(page);
  expect(await finishSaving(page)).toContain('Action="Deny"');
  await pressSave(page);
  await expect(review(page)).toContainText('There are no changes');
});

for (const mode of ['Enabled', 'NotConfigured']) {
  test(`E1: missing default rules stop the save when the mode is ${mode}`, async ({ page }) => {
    const rule = '<FilePathRule Id="a9e18c21-0000-43cf-b9fc-600dbdd4f9c5" Name="Tool" UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePathCondition Path="C:\\Tool\\*" /></Conditions></FilePathRule>';
    await open(page, policy(`<RuleCollection Type="Script" EnforcementMode="${mode}">${rule}</RuleCollection>`));
    for (const start of [() => pressSave(page), () => page.keyboard.press('Control+Shift+s')]) {
      await start();
      await expect(review(page)).toContainText('You cannot save this policy yet. It can lock people out.');
      await expect(review(page)).toContainText('All scripts in the Windows folder');
      await expect(review(page)).toContainText('All scripts in the Program Files folder');
      await expect(review(page).getByRole('button', { name: 'Save policy' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    await pressSave(page);
    await review(page).getByRole('button', { name: 'Add default rules' }).click();
    await expect(review(page).locator('.review-summary')).toBeFocused();
    const xml = await finishSaving(page);
    expect(xml).toContain('%WINDIR%\\*');
    expect(xml).toContain('%PROGRAMFILES%\\*');
  });
}

test('E1: Audit only also makes a policy safe to save', async ({ page }) => {
  await open(page, policy('<RuleCollection Type="Msi" EnforcementMode="Enabled" />'));
  await pressSave(page);
  await review(page).getByRole('button', { name: 'Set Installers to Audit only' }).click();
  expect(await finishSaving(page)).toContain('Type="Msi" EnforcementMode="AuditOnly"');
});

test('E11: blocking every Store app stops the save, and either fix works', async ({ page }) => {
  const xml = SAMPLE.replace(/<RuleCollection Type="Appx"[\s\S]*?<\/RuleCollection>/, '');
  await open(page, xml);
  await pressSave(page);
  await expect(review(page)).toContainText('This policy blocks every Store app');
  await expect(review(page).getByRole('button', { name: 'Save policy' })).toHaveCount(0);
  await review(page).getByRole('button', { name: 'Add default rules' }).click();
  expect(await finishSaving(page)).toContain('All signed Store apps');

  await open(page, xml);
  await pressSave(page);
  await review(page).getByRole('button', { name: 'Set Programs to Audit only' }).click();
  expect(await finishSaving(page)).toContain('Type="Exe" EnforcementMode="AuditOnly"');
});

test('E12: a deny rule that blocks Windows stops the save until it is changed', async ({ page }) => {
  const rule = '<FilePathRule Id="a9e18c21-0000-43cf-b9fc-600dbdd4f9c5" Name="Block it" UserOrGroupSid="S-1-1-0" Action="Deny"><Conditions><FilePathCondition Path="%WINDIR%\\*" /></Conditions></FilePathRule>';
  await page.getByRole('button', { name: 'Start a new policy' }).click();
  await page.getByLabel('Enabled').check();
  await pressSave(page);
  const xml = (await finishSaving(page)).replace('</RuleCollection>', `${rule}</RuleCollection>`);

  await open(page, xml);
  await expect(page.getByText('This policy can lock people out')).toBeVisible();
  await pressSave(page);
  await expect(review(page)).toContainText('“Block it” denies files that Windows and apps need, such as explorer.exe.');
  await expect(review(page).getByRole('button', { name: 'Save policy' })).toHaveCount(0);
  await expect(review(page).getByRole('button', { name: 'Add default rules' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Block it' }).click();
  await page.getByRole('region', { name: 'Rule details' }).getByLabel('Action').selectOption('Allow');
  await pressSave(page);
  expect(await finishSaving(page)).toContain('Name="Block it"');
});

test('rule IDs that Windows would reject stop the save, and can be replaced', async ({ page }) => {
  const id = '6ad2e4e0-1111-4a1b-8f0e-2b1f3c4d5e6f';
  await open(page, SAMPLE.replace('922816cf-3a0f-4e0c-b8a9-0e5b0b1b8b11', id));
  await pressSave(page);
  await expect(review(page)).toContainText('Windows rejects policies with incorrect rule IDs');
  await expect(review(page)).toContainText('“Vendor X” in Programs has an ID');
  await expect(review(page).getByRole('button', { name: 'Save policy' })).toHaveCount(0);
  await review(page).getByRole('button', { name: 'Give it a new ID' }).click();
  await expect(review(page)).toContainText('1 rule changed.');
  expect((await finishSaving(page)).split(id)).toHaveLength(2);
});

test('E3: only rules that match a Microsoft default are folded away', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a new policy' }).click();
  await page.getByRole('button', { name: 'All programs, for administrators' }).click();
  await page.getByRole('region', { name: 'Rule details' }).getByLabel('Action').selectOption('Deny');
  await pressSave(page);
  const programs = review(page).getByRole('region', { name: 'Programs' });
  await expect(programs).toContainText('Not configured');
  await expect(programs).toContainText('blocks nothing');
  await expect(programs.getByText('2 default rules added')).toBeVisible();
  // It still has a default rule's name, but it no longer does what the default does.
  await expect(programs.getByRole('listitem')).toHaveCount(1);
  await expect(programs.getByRole('listitem')).toContainText('Deny');
});

test('a long review starts short and can show everything', async ({ page }) => {
  await open(page, SAMPLE);
  await page.getByRole('button', { name: 'Add rule' }).click();
  const wizard = page.getByRole('dialog', { name: 'Add a rule' });
  const scripts = Array.from({ length: 120 }, (_, i) => ({ name: `${i}.ps1`, mimeType: '', buffer: Buffer.from(`# ${i}`) }));
  await wizard.getByLabel('Files', { exact: true }).last().setInputFiles(scripts);
  await expect(wizard).toContainText('120 of 120 files chosen');
  await wizard.getByRole('button', { name: 'Continue' }).click();
  await wizard.getByRole('button', { name: 'Continue' }).click();
  await wizard.getByRole('button', { name: /^Add 120 rules/ }).click();

  await pressSave(page);
  const added = review(page).getByRole('region', { name: 'Scripts' }).getByRole('listitem');
  await expect(added).toHaveCount(100);
  await review(page).getByRole('button', { name: 'Show all 120' }).click();
  await expect(added).toHaveCount(120);
});

test('the review has no accessibility problems and fits small windows, in both themes', async ({ page }) => {
  await open(page, SAMPLE.replace(/<RuleCollection Type="Appx"[\s\S]*?<\/RuleCollection>/, ''));
  await page.getByRole('button', { name: 'Vendor X' }).click();
  await page.getByRole('region', { name: 'Rule details' }).getByLabel('Name', { exact: true }).fill('A new name');
  await page.setViewportSize({ width: 640, height: 360 });
  for (const theme of ['light', 'dark']) {
    await page.getByLabel('Theme').selectOption(theme);
    await pressSave(page);
    await page.evaluate(axe.source);
    const problems = await page.evaluate(async () =>
      (await (window as unknown as { axe: typeof axe }).axe.run()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`));
    expect(problems).toEqual([]);
    expect(await review(page).evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBe(0);
    await page.keyboard.press('Escape');
  }
});
