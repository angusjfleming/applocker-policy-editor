import { readFileSync } from 'node:fs';
import { expect, type FileChooser, type Page, test } from '@playwright/test';
import axe from 'axe-core';

const SAMPLE = 'tests/fixtures/sample-policy.xml';
const REVIEW = 'tests/fixtures/review-policy.xml';

/** Tests cannot drive the system's own file windows, so they use the open and download path other browsers get. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { showOpenFilePicker: undefined, showSaveFilePicker: undefined });
  });
  await page.goto('/');
});

async function open(page: Page, file: Parameters<FileChooser['setFiles']>[0]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Open/ }).click();
  await (await chooser).setFiles(file);
}

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Save policy' }).click();
}

async function saved(page: Page): Promise<string> {
  const download = page.waitForEvent('download');
  await save(page);
  return readFileSync(await (await download).path(), 'utf8');
}

const details = (page: Page) => page.getByRole('region', { name: 'Rule details' });

test('opens a policy, shows its rules and saves a copy', async ({ page }) => {
  await open(page, SAMPLE);
  await expect(page.getByRole('heading', { name: 'Programs' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.getByText("does not recognise 1 item here")).toBeVisible();
  expect(await saved(page)).toContain('FutureRuleType');
  await expect(page.getByText('Downloaded sample-policy-edited.xml')).toBeVisible();
});

test('B4: a bad file is explained and leaves the open policy alone', async ({ page }) => {
  await open(page, SAMPLE);
  await open(page, { name: 'bad.xml', mimeType: 'text/xml', buffer: Buffer.from('<Something />') });
  await expect(page.getByText("The file did not open. This is not an AppLocker policy.")).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(3);
});

test('edits every part of a rule', async ({ page }) => {
  await open(page, SAMPLE);
  await page.getByRole('button', { name: 'Vendor X' }).click();
  const panel = details(page);
  await panel.getByLabel('Name', { exact: true }).fill('Vendor X tools');
  await panel.getByLabel('Product').fill('TOOLBOX');
  await panel.getByLabel('Lowest version').fill('2.0.0.0');
  await panel.getByLabel('Action').selectOption('Deny');
  await panel.getByRole('button', { name: 'Change who it applies to' }).click();
  await page.getByRole('dialog').getByLabel('Administrators').check();
  await page.getByRole('button', { name: 'Choose' }).click();
  await panel.getByRole('button', { name: 'Add exception' }).click();
  await page.getByRole('dialog').getByLabel('File name').fill('SAFE.EXE');
  await page.getByRole('dialog').getByRole('button', { name: 'Add exception' }).click();
  await expect(panel.getByText('VENDOR X LTD, SAFE.EXE')).toBeVisible();

  const xml = await saved(page);
  expect(xml).toContain('Name="Vendor X tools"');
  expect(xml).toContain('UserOrGroupSid="S-1-5-32-544" Action="Deny"');
  expect(xml).toContain('ProductName="TOOLBOX"');
  expect(xml).toContain('LowSection="2.0.0.0"');
  expect(xml).toContain('BinaryName="SAFE.EXE"');

  await panel.getByRole('button', { name: /Remove exception/ }).click();
  expect(await saved(page)).not.toContain('SAFE.EXE');
});

test('text still being typed is included when saving', async ({ page }) => {
  await open(page, SAMPLE);
  await page.getByRole('button', { name: 'Vendor X' }).click();
  await details(page).getByLabel('Name', { exact: true }).fill('Half typed');
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: 'Save policy' }).click();
  expect(readFileSync(await (await download).path(), 'utf8')).toContain('Name="Half typed"');
});

test('a box with a problem stops the save', async ({ page }) => {
  await open(page, SAMPLE);
  await page.getByRole('button', { name: 'Vendor X' }).click();
  await details(page).getByLabel('Lowest version').fill('two');
  await page.keyboard.press('Control+s');
  await expect(page.getByText("The policy is not saved.")).toBeVisible();
});

test('C3: risky and unsupported paths are caught', async ({ page }) => {
  await open(page, REVIEW);
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  const path = details(page).getByLabel('Folder or file path');

  await path.fill('%USERPROFILE%\\*');
  await path.press('Enter');
  await expect(details(page).getByRole('alert')).toContainText('does not understand %USERPROFILE%');
  await details(page).getByRole('button', { name: 'Use %OSDRIVE%\\Users\\*' }).click();
  await expect(page.getByRole('dialog')).toContainText('easy to bypass');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(path).toHaveValue('%PROGRAMFILES%\\Tools\\*');

  await path.fill('%OSDRIVE%\\Users\\*');
  await path.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Allow it anyway' }).click();
  await expect(path).toHaveValue('%OSDRIVE%\\Users\\*');
});

test('D4: delete asks first, and undo restores the rule', async ({ page }) => {
  await open(page, SAMPLE);
  const before = await saved(page);
  await page.getByRole('button', { name: 'Vendor X' }).click();
  await details(page).getByRole('button', { name: 'Delete rule' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  expect(await saved(page)).toBe(before);
});

test('E1 and E11: lockout risks appear and default rules clear them', async ({ page }) => {
  await open(page, { name: 'empty.xml', mimeType: 'text/xml', buffer: Buffer.from('<AppLockerPolicy Version="1" />') });
  await page.getByRole('button', { name: 'Add default rules' }).click();
  const storeApps = page.getByRole('button', { name: /Store apps/ });
  await expect(storeApps).toContainText('Needs attention');
  await storeApps.click();
  await expect(page.getByText('This policy blocks every Store app')).toBeVisible();
  await page.getByRole('button', { name: 'Add default rules' }).click();
  await expect(page.getByText('Needs attention')).toHaveCount(0);
});

test('a new policy starts with default rules, which one click removes', async ({ page }) => {
  await page.getByRole('button', { name: 'Start a new policy' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.getByLabel('Audit only')).toBeChecked();

  // A default that has been edited belongs to the person, so it stays.
  await page.getByRole('button', { name: /for administrators/ }).click();
  await details(page).getByLabel('Name', { exact: true }).fill('My own rule');
  await page.getByRole('button', { name: 'Remove default rules' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('My own rule');
  await expect(page.getByRole('button', { name: 'Remove default rules' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await page.getByRole('button', { name: 'Keep them' }).click();
  await expect(page.getByRole('button', { name: 'Remove default rules' })).toHaveCount(0);
  await expect(page.locator('tbody tr')).toHaveCount(3);
});

test('a click still lands when it also finishes an edit', async ({ page }) => {
  // Leaving a box saves it. If that moved the toolbar, the click would miss its button.
  await open(page, SAMPLE);
  const height = () => page.locator('header').evaluate((header) => header.getBoundingClientRect().height);
  for (let width = 700; width <= 1400; width += 20) {
    await page.setViewportSize({ width, height: 720 });
    const before = await height();
    await page.getByLabel('Audit only').check({ force: true });
    await expect(page.getByText('(unsaved changes)')).toBeVisible();
    expect(await height(), `at ${width} pixels wide`).toBe(before);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('(unsaved changes)')).toBeHidden();
  }
});

test('the file name lines up with the buttons beside it', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 800 });
  await page.getByRole('button', { name: 'Start a new policy' }).click();
  const middle = (selector: string) =>
    page.locator(selector).evaluate((element) => {
      const range = document.createRange();
      range.selectNode(element.firstChild!);
      const box = range.getBoundingClientRect();
      return box.top + box.height / 2;
    });
  expect(Math.abs((await middle('.file-name')) - (await middle('.brand')))).toBeLessThan(2);
});

test('D7, D8 and D9: warnings, search and filters', async ({ page }) => {
  await open(page, REVIEW);
  await page.getByText('3 pairs of rules to check').click();
  await expect(page.getByText('the deny rule wins').first()).toBeVisible();
  await page.getByRole('searchbox').fill('contoso');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('D10: a rule can be changed and undone with the keyboard alone', async ({ page }) => {
  await open(page, SAMPLE);
  const tabTo = async (name: string) => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const label = await page.evaluate(() => {
        const e = document.activeElement as HTMLInputElement;
        return e.getAttribute('aria-label') ?? (e.labels?.[0] as HTMLElement | undefined)?.innerText ?? e.innerText;
      });
      if (label?.trim() === name) return;
    }
    throw new Error(`Could not reach ${name} with Tab.`);
  };
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await tabTo('Vendor X');
  await page.keyboard.press('Enter');
  await tabTo('Name');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Keyboard name');
  await page.keyboard.press('Enter');
  await expect(page.locator('tbody')).toContainText('Keyboard name');
  await tabTo('Delete rule');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('tbody')).toContainText('Vendor X');
});

test('D11: nothing is cut off from 100% to 200% scaling at 1280 by 720', async ({ page }) => {
  await open(page, SAMPLE);
  const noOverflow = async () =>
    expect(
      await page.evaluate(() => {
        const root = document.querySelector('dialog[open]') ?? document.documentElement;
        const cut = Array.from(root.querySelectorAll<HTMLElement>('button, h1, h2, p, label, td, th')).filter(
          (e) => e.offsetParent && !e.closest('.visually-hidden') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline',
        );
        return [root.scrollWidth - root.clientWidth, cut.map((e) => e.outerHTML.slice(0, 80))];
      }),
    ).toEqual([0, []]);

  for (const scale of [1, 1.25, 1.5, 2]) {
    await page.setViewportSize({ width: Math.floor(1280 / scale), height: 720 / scale });
    await noOverflow();
    await page.getByRole('button', { name: 'Vendor X' }).click();
    await noOverflow();
    await details(page).getByRole('button', { name: 'Change who it applies to' }).click();
    await noOverflow();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await details(page).getByRole('button', { name: 'Add exception' }).click();
    await noOverflow();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Commands' }).click();
    await noOverflow();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: /Installers/ }).click();
    await page.getByRole('button', { name: /Programs/ }).click();
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`D12: contrast and labels are right in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.evaluate(axe.source);
    const check = async () => {
      const problems = await page.evaluate(async () => {
        const { violations } = await (window as unknown as { axe: typeof import('axe-core') }).axe.run();
        return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
      });
      expect(problems).toEqual([]);
    };
    await check();
    await page.getByRole('button', { name: 'Commands' }).click();
    await check();
    await page.getByRole('button', { name: 'Close' }).click();
    await open(page, REVIEW);
    await page.getByText('3 pairs of rules to check').click();
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await check();
    await details(page).getByRole('button', { name: 'Add exception' }).click();
    await check();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByLabel('Enabled').check({ force: true });
    await expect(page.getByText('This policy can lock people out')).toBeVisible();
    await check();
  });
}

test('diagnostic commands can be copied, with or without a policy open', async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => void ((window as unknown as { copied: string }).copied = text) },
      configurable: true,
    });
  });
  await page.getByRole('button', { name: 'Commands' }).click();
  await page.getByRole('button', { name: 'Copy: Export the AppLocker event logs' }).click();
  await expect(page.getByRole('dialog').getByText('Copied', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toContain('wevtutil epl');

  // When the browser refuses, the command is left selected instead.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('refused'));
  });
  await page.getByRole('button', { name: 'Copy: Save the policy in effect' }).click();
  await expect(page.getByText('The command is selected, so press Ctrl+C.')).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.toString())).toContain('Get-AppLockerPolicy -Effective');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await open(page, SAMPLE);
  await expect(page.getByRole('button', { name: 'Commands' })).toBeVisible();
});

test('About says who the site is from and links to a new issue, with or without a policy open', async ({ page }) => {
  const about = page.getByRole('dialog', { name: 'About this site' });
  for (const isOpen of [false, true]) {
    if (isOpen) await page.getByRole('button', { name: 'Start a new policy' }).click();
    await page.getByRole('button', { name: 'About' }).click();
    await expect(about).toContainText('not affiliated with Microsoft');
    const link = about.getByRole('link', { name: 'Create an issue on GitHub' });
    await expect(link).toHaveAttribute('href', 'https://github.com/angusjfleming/applocker-policy-editor/issues/new');
    await expect(link).toHaveAttribute('target', '_blank');
    await page.evaluate(axe.source);
    const problems = await page.evaluate(async () =>
      (await (window as unknown as { axe: typeof axe }).axe.run()).violations.map((v) => v.id));
    expect(problems).toEqual([]);
    await about.getByRole('button', { name: 'Close' }).click();
  }
});

test('F1: the chosen theme is remembered', async ({ page }) => {
  await page.getByLabel('Theme').selectOption('dark');
  await page.reload();
  await expect(page.getByLabel('Theme')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('F5: nothing is sent after the page loads, and sending is blocked', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await open(page, SAMPLE);
  await page.getByRole('button', { name: 'Vendor X' }).click();
  await details(page).getByLabel('Name', { exact: true }).fill('Changed');
  await saved(page);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => fetch('/').then(() => 'sent', () => 'blocked'))).toBe('blocked');
});

test('B7: a 5,000-rule policy loads within 10 seconds and stays quick to edit', async ({ page }) => {
  const rules = Array.from({ length: 5000 }, (_, i) =>
    `<FilePathRule Id="id-${i}" Name="Rule ${i}" Description="" UserOrGroupSid="S-1-1-0" Action="${i % 2 ? 'Deny' : 'Allow'}"><Conditions><FilePathCondition Path="%PROGRAMFILES%\\App${i}\\*" /></Conditions></FilePathRule>`);
  const xml = `<AppLockerPolicy Version="1"><RuleCollection Type="Exe" EnforcementMode="Enabled">${rules.join('')}</RuleCollection></AppLockerPolicy>`;
  const start = Date.now();
  await open(page, { name: 'large.xml', mimeType: 'text/xml', buffer: Buffer.from(xml) });
  await expect(page.getByText('5,000 rules')).toBeVisible();
  const loaded = Date.now() - start;
  await page.getByRole('searchbox').fill('Rule 4999');
  await page.getByRole('button', { name: 'Rule 4999' }).click();
  const editStart = Date.now();
  await details(page).getByLabel('Action').selectOption('Allow');
  await expect(page.locator('tbody .action.allow')).toHaveCount(1);
  console.log(`Loaded in ${loaded} ms, edited in ${Date.now() - editStart} ms.`);
  expect(loaded).toBeLessThan(10_000);
  expect(Date.now() - editStart).toBeLessThan(2_000);
});

test('leaving with unsaved changes asks first', async ({ page }) => {
  await open(page, SAMPLE);
  await page.getByLabel('Audit only').check({ force: true });
  await expect(page.getByText('(unsaved changes)')).toBeVisible();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Discard unsaved changes?');
});

test('an opened policy is saved as a new file, and only that file is saved over', async ({ page }) => {
  await page.evaluate((xml) => {
    const written: string[][] = [];
    const suggested: string[] = [];
    const handle = (name: string) => ({
      name,
      getFile: async () => new File([xml], name),
      createWritable: async () => ({ write: async (text: string) => void written.push([name, text]), close: async () => {} }),
    });
    Object.assign(window, {
      showOpenFilePicker: async () => [handle('mine.xml')],
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
        suggested.push(suggestedName);
        return handle(suggestedName);
      },
      written,
      suggested,
    });
  }, readFileSync(SAMPLE, 'utf8'));
  await page.getByRole('button', { name: /^Open/ }).click();
  await page.getByLabel('Audit only').check({ force: true });
  await save(page);
  await expect(page.getByText('Saved mine-edited.xml.')).toBeVisible();
  await page.getByLabel('Enabled').check({ force: true });
  await save(page);
  await expect(page.getByText('(unsaved changes)')).toBeHidden();

  const { written, suggested } = await page.evaluate(() => {
    const { written, suggested } = window as unknown as { written: string[][]; suggested: string[] };
    return { written, suggested };
  });
  expect(suggested).toEqual(['mine-edited.xml']);
  expect(written.map(([name]) => name)).toEqual(['mine-edited.xml', 'mine-edited.xml']);
  expect(written[0]![1]).toContain('Type="Exe" EnforcementMode="AuditOnly"');
});

test('a downloaded copy has a different name from the opened file', async ({ page }) => {
  for (const [opened, copy] of [['policy.xml', 'policy-edited.xml'], ['policy-edited.xml', 'policy-edited-2.xml']]) {
    await open(page, { name: opened!, mimeType: 'text/xml', buffer: readFileSync(SAMPLE) });
    const download = page.waitForEvent('download');
    await save(page);
    expect((await download).suggestedFilename()).toBe(copy);
  }
});

test('DLL rules warn about the event log only while they are in use', async ({ page }) => {
  await open(page, SAMPLE);
  const warning = page.getByText('DLL events can remove program events from the event log');
  await expect(warning).toHaveCount(0);
  await page.getByRole('button', { name: /^DLLs/ }).click();
  await expect(warning).toHaveCount(0);
  await page.getByLabel('Audit only').check({ force: true });
  await warning.click();
  await expect(page.getByText('wevtutil sl "Microsoft-Windows-AppLocker/EXE and DLL" /ms:104857600')).toBeVisible();
  await page.evaluate(axe.source);
  const problems = await page.evaluate(async () =>
    (await (window as unknown as { axe: typeof axe }).axe.run()).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`));
  expect(problems).toEqual([]);
});

test('scripts and installers explain what Enabled does to PowerShell and administrators', async ({ page }) => {
  await page.getByRole('button', { name: 'Start a new policy' }).click();
  const note = page.getByText(/^Administrators must start (scripts|installers) with Run as administrator$/);
  await expect(note).toHaveCount(0);
  await page.getByRole('button', { name: /^Installers/ }).click();
  await expect(note).toBeVisible();
  await page.getByRole('button', { name: /^Scripts/ }).click();
  await expect(note).toBeVisible();
  await page.getByLabel('Enabled').check({ force: true });
  await expect(page.getByText('still run, but in Constrained Language Mode')).toBeVisible();
  await page.getByRole('button', { name: 'Remove default rules' }).click();
  await expect(note).toHaveCount(0);
});
