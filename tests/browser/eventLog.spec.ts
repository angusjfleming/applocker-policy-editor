import { readFileSync } from 'node:fs';
import axe from 'axe-core';
import { expect, type FileChooser, type Page, test } from '@playwright/test';
import { evtx } from '../evtx';
import { event, eventLog, OTHER_EVENT } from '../events';

/** The sample policy without its unrecognised rule, which would make every result uncertain. */
const POLICY = {
  name: 'policy.xml',
  mimeType: 'text/xml',
  buffer: Buffer.from(readFileSync('tests/fixtures/sample-policy.xml', 'utf8').replace(/<FutureRuleType.*?\/>/, '')),
};

const LOG = eventLog(
  event({ path: '%PROGRAMFILES%\\EDITOR\\EDIT.EXE', fullPath: 'C:\\Program Files\\Editor\\edit.exe' }),
  event({ id: 8003, path: '%OSDRIVE%\\USERS\\SAM\\DOWNLOADS\\SETUP.EXE', fullPath: 'C:\\Users\\sam\\Downloads\\setup.exe' }),
  event({ path: '%OSDRIVE%\\TOOLS\\REPORT.EXE', signature: 'O=VENDOR X LTD, L=LONDON, C=GB\\REPORT\\REPORT.EXE\\1.0.0.0', user: 'S-1-5-21-1-2-3-1002' }),
  OTHER_EVENT,
);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { showOpenFilePicker: undefined, showSaveFilePicker: undefined });
  });
  await page.goto('/');
  await choose(page, /^Open/, POLICY);
});

async function choose(page: Page, button: string | RegExp, file: Parameters<FileChooser['setFiles']>[0]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(file);
}

async function chooseLog(page: Page, file: Parameters<FileChooser['setFiles']>[0]) {
  await page.getByRole('button', { name: 'Check event log' }).click();
  await choose(page, 'Choose a log file', file);
}

const check = (page: Page, xml: string, name = 'events.xml') =>
  chooseLog(page, { name, mimeType: 'text/xml', buffer: Buffer.from(xml) });

const row = (page: Page, app: string) => page.locator('tbody tr', { hasText: app });

test('shows what the policy would do, and follows changes to it', async ({ page }) => {
  await check(page, LOG);
  await expect(page.locator('tbody strong')).toHaveText(['setup.exe', 'REPORT.EXE', 'edit.exe']);
  await expect(row(page, 'setup.exe')).toContainText('No rule allows it.');
  await expect(row(page, 'REPORT.EXE')).toContainText("Can't tell");
  await expect(page.getByText('1 other AppLocker event skipped')).toBeVisible();
  await expect(page.getByText(/EXE and DLL starts .*2026/)).toBeVisible();

  await page.getByLabel('S-1-5-21-1-2-3-1002 is in S-1-5-21-1-2-3-1001').selectOption('Yes');
  await expect(row(page, 'REPORT.EXE')).toContainText('“Vendor X” allows it.');

  await page.getByRole('button', { name: 'Show rule for edit.exe' }).click();
  const details = page.getByRole('region', { name: 'Rule details' });
  await details.getByLabel('Action').selectOption('Deny');
  await expect(row(page, 'edit.exe')).toContainText('Program Files folder” denies it.');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'edit.exe')).toContainText('allows it.');

  await page.getByRole('button', { name: /^Blocked/ }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: /^Programs/ }).click();
  await expect(page.getByRole('heading', { name: 'Programs' })).toBeVisible();
  await page.getByRole('button', { name: /^Event log check/ }).click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
});

test('Check event log explains itself before asking for a file', async ({ page }) => {
  await page.getByRole('button', { name: 'Check event log' }).click();
  const dialog = page.getByRole('dialog', { name: 'Check event log' });
  await expect(dialog).toContainText('See which of them this policy allows and blocks');
  await expect(dialog.getByRole('button', { name: 'Copy: Export the AppLocker events as XML' })).toBeVisible();
  await page.evaluate(axe.source);
  const problems = await page.evaluate(async () =>
    (await (window as unknown as { axe: typeof import('axe-core') }).axe.run()).violations.map((v) => v.id));
  expect(problems).toEqual([]);
  await page.setViewportSize({ width: 640, height: 360 });
  expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('reads an .evtx file and says when part of it is damaged', async ({ page }) => {
  const file = evtx([{ path: '%OSDRIVE%\\A\\ONE.EXE' }], [{ path: '%OSDRIVE%\\A\\TWO.EXE' }]);
  const open = (bytes: Uint8Array) =>
    chooseLog(page, { name: 'log.evtx', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await open(file);
  await expect(page.locator('tbody strong')).toHaveText(['ONE.EXE', 'TWO.EXE']);
  await expect(page.getByText('the file is damaged')).toHaveCount(0);

  await page.getByRole('button', { name: 'Choose another log' }).waitFor();
  file[0x11000 + 0x300]! ^= 1;
  await open(file);
  await expect(page.locator('tbody strong')).toHaveText(['ONE.EXE']);
  await expect(page.getByText('cannot read 1 part of this log')).toBeVisible();
});

test('says that PowerShell still runs the scripts AppLocker blocks', async ({ page }) => {
  const rule =
    '<FilePathRule Id="06dce67b-934c-454f-a263-2515c8796a5d" Name="Windows" Description="" UserOrGroupSid="S-1-1-0" Action="Allow">' +
    '<Conditions><FilePathCondition Path="%WINDIR%\\*" /></Conditions></FilePathRule>';
  const xml = `<AppLockerPolicy Version="1"><RuleCollection Type="Script" EnforcementMode="Enabled">${rule}</RuleCollection></AppLockerPolicy>`;
  await choose(page, /^Open/, { ...POLICY, buffer: Buffer.from(xml) });
  const script = { id: 8007, type: 'SCRIPT' };
  await check(
    page,
    eventLog(event({ ...script, path: '%OSDRIVE%\\A\\ONE.PS1' }), event({ ...script, path: '%OSDRIVE%\\A\\TWO.BAT' })),
  );
  await expect(row(page, 'ONE.PS1').getByText('Partly blocked')).toHaveCount(2);
  await expect(row(page, 'ONE.PS1')).toContainText('Constrained Language Mode');
  await expect(row(page, 'TWO.BAT')).not.toContainText('Partly blocked');
});

test('says when an export lost characters', async ({ page }) => {
  await check(page, LOG);
  await expect(page.getByText('The export of this log lost some characters')).toHaveCount(0);
  await check(page, LOG.replace('REPORT\\REPORT', 'REPORT\ufffd\\REPORT'));
  await expect(page.getByText('The export of this log lost some characters')).toBeVisible();
});

test('J4: a bad log is explained and leaves the open policy alone', async ({ page }) => {
  for (const [xml, reason] of [
    [LOG.slice(0, -30), 'not valid XML'],
    ['<Events></Events>', 'event log is empty'],
    [LOG.replaceAll('AppLocker/', 'Other/'), 'no AppLocker events'],
  ] as const) {
    await check(page, xml);
    await expect(page.getByText('The event log check failed.')).toContainText(reason);
    await expect(page.locator('tbody tr')).toHaveCount(3);
    await expect(page.getByRole('heading', { name: 'Programs' })).toBeVisible();
  }
});

test('J5: 10,000 events are checked within 10 seconds and the page stays quick', async ({ page }) => {
  const events = Array.from({ length: 10_000 }, (_, i) => event({ path: `%OSDRIVE%\\APPS\\APP${i}.EXE` }));
  const start = Date.now();
  await check(page, eventLog(...events));
  await expect(page.getByRole('status').filter({ hasText: /^10,000 apps$/ })).toBeVisible();
  const loaded = Date.now() - start;
  const searchStart = Date.now();
  await page.getByRole('searchbox').fill('app9999.exe');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  expect(loaded).toBeLessThan(10_000);
  expect(Date.now() - searchStart).toBeLessThan(2_000);
});

test('J6: nothing is sent during a check', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await check(page, LOG);
  await expect(page.getByRole('heading', { name: 'Event log check' })).toBeVisible();
  expect(requests).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the results are readable in the ${colorScheme} theme and at 200% scaling`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await check(page, LOG);
    await page.evaluate(axe.source);
    const problems = await page.evaluate(async () => {
      const { violations } = await (window as unknown as { axe: typeof import('axe-core') }).axe.run();
      return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
    });
    expect(problems).toEqual([]);

    for (const scale of [1, 1.25, 1.5, 2]) {
      await page.setViewportSize({ width: Math.floor(1280 / scale), height: 720 / scale });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  });
}
