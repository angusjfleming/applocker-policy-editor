import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import axe from 'axe-core';
import { expect, type Page, test } from '@playwright/test';

const app = (name: string) => fileURLToPath(new URL(`../fixtures/apps/${name}`, import.meta.url));
const wizard = (page: Page) => page.getByRole('dialog', { name: 'Add a rule' });
const next = (page: Page) => wizard(page).getByRole('button', { name: 'Continue' }).click();
const details = (page: Page) => page.getByRole('region', { name: 'Rule details' });

async function choose(page: Page, ...names: string[]) {
  await page.getByRole('button', { name: 'Add rule' }).click();
  await wizard(page).getByLabel('Files', { exact: true }).last().setInputFiles(
    names.map((name) => ({
      // Any language should work in a file's name.
      name: name.replace('unsigned.exe', 'Ünïcode-應用.exe'),
      mimeType: 'application/octet-stream',
      buffer: readFileSync(app(name)),
    })),
  );
  await expect(wizard(page).getByText(/files chosen/)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a new policy' }).click();
});

test('D1 and C1: a publisher rule for a group takes three steps, with no XML in sight', async ({ page }) => {
  await choose(page, 'signed.exe');
  await expect(wizard(page)).toContainText('Step 1 of 3');
  await next(page);
  await expect(wizard(page)).toContainText('Step 2 of 3');
  await expect(wizard(page)).toContainText('O=CONTOSO, LTD, L=LONDON, S=GREATER LONDON, C=GB');
  await expect(wizard(page)).toContainText("can't check whether Windows trusts the signature");
  await expect(wizard(page).getByLabel('CONTOSOTOOL.EXE, version 2.5.1.300 or later')).toBeChecked();
  await next(page);
  await expect(wizard(page)).toContainText('Step 3 of 3');
  await wizard(page).getByLabel('Users', { exact: true }).check();
  await expect(wizard(page)).not.toContainText('<File');
  await wizard(page).getByRole('button', { name: 'Add rule' }).click();

  await expect(wizard(page)).toHaveCount(0);
  await expect(page.locator('tbody tr')).toHaveCount(4);
  await expect(details(page).getByLabel('Lowest version')).toHaveValue('2.5.1.300');
  await expect(details(page).getByText('Users', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
});

test('C2 and C6: an unsigned program can only use its hash or path, and says why', async ({ page }) => {
  await choose(page, 'unsigned.exe');
  await next(page);
  await expect(wizard(page).getByRole('radio', { name: /Publisher/ })).toBeDisabled();
  await expect(wizard(page).getByText("This file doesn't contain a signature.")).toBeVisible();
  await expect(wizard(page).getByRole('radio', { name: /File hash/ })).toBeChecked();
  await next(page);
  await wizard(page).getByRole('button', { name: 'Add rule' }).click();
  await expect(details(page)).toContainText('Ünïcode-應用.exe');
  await expect(details(page).locator('code')).toHaveText(/^0x[0-9A-F]{64}$/);
});

test('C3: a risky path needs confirming, and paths AppLocker ignores are refused', async ({ page }) => {
  await page.getByRole('button', { name: 'Add rule' }).click();
  await wizard(page).getByText('Folder or file path').click();
  const path = wizard(page).getByRole('textbox', { name: 'Folder or file path' });
  for (const refused of ['%USERPROFILE%\\*', '%TEMP%\\*']) {
    await path.fill(refused);
    await next(page);
    await expect(wizard(page).getByRole('alert')).toContainText("doesn't understand");
  }
  await path.fill('"C:\\Tools"');
  await next(page);
  await expect(wizard(page).getByRole('button', { name: 'Use C:\\Tools\\*' })).toBeVisible();

  await path.fill('%TEMP%\\*');
  await next(page);
  await wizard(page).getByRole('button', { name: 'Use %OSDRIVE%\\Users\\*' }).click();
  await next(page);
  await expect(wizard(page)).toContainText('Step 2 of 2');
  await wizard(page).getByRole('button', { name: 'Add rule' }).click();
  const warning = page.getByRole('dialog', { name: 'This rule would be easy to get around' });
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(wizard(page)).toBeVisible();
  await wizard(page).getByRole('button', { name: 'Add rule' }).click();
  await warning.getByRole('button', { name: 'Allow it anyway' }).click();
  await expect(details(page).getByLabel('Folder or file path')).toHaveValue('%OSDRIVE%\\Users\\*');
});

test('C4: several files get rules of the right types in one go', async ({ page }) => {
  await choose(page, 'signed.msi', 'signed.dll', 'signed.exe', 'signed.ps1', 'unsigned.ps1', 'unsigned.msix');
  await expect(wizard(page).getByText('5 of 6 files chosen')).toBeVisible();
  await expect(wizard(page)).toContainText("This package isn't signed");
  await next(page);
  await expect(wizard(page)).toContainText("1 file isn't signed, so it will be matched by file hash.");
  await next(page);
  await expect(wizard(page)).toContainText('DLLs (advanced) has no rules yet, so the mode will be set to Audit only.');
  await wizard(page).getByRole('button', { name: 'Add 5 rules' }).click();
  await expect(page.getByText('Added 5 rules. DLLs (advanced) is now in Audit only.')).toBeVisible();
  const counts = page.getByRole('navigation').locator('.type-count');
  await expect(counts).toHaveText(['4', '4', '5', '1', '1']);
});

test('files without enough details for the chosen scope use their hash, never the whole publisher', async ({ page }) => {
  await choose(page, 'signed.exe', 'signed-no-version.exe', 'signed.ps1');
  await next(page);
  const note = "2 signed files don't give the product";
  await expect(wizard(page)).toContainText(note);
  await wizard(page).getByLabel('Only these files, any version').check();
  await expect(wizard(page)).toContainText(note);
  await next(page);
  await wizard(page).getByText('Show the 3 rules').click();
  await expect(wizard(page).locator('.drafts')).toContainText('signed-no-version.exe');
  await expect(wizard(page).locator('.drafts')).toContainText('signed.ps1');
  await expect(wizard(page).locator('.drafts')).not.toContainText('Everything from');

  await wizard(page).getByRole('button', { name: 'Back' }).click();
  await wizard(page).getByLabel('Everything from the same publishers').check();
  await expect(wizard(page)).not.toContainText(note);
});

test('a single file without a product starts on its hash', async ({ page }) => {
  await choose(page, 'signed.ps1');
  await next(page);
  await expect(wizard(page).getByRole('radio', { name: /File hash/ })).toBeChecked();
  await wizard(page).getByRole('radio', { name: /Publisher/ }).check();
  await expect(wizard(page)).toContainText('can only cover everything from CONTOSO, LTD');
});

test('C5: Store app rules come from a package or a pasted list, by publisher only', async ({ page }) => {
  await choose(page, 'signed.msix');
  await next(page);
  await expect(wizard(page).getByRole('radio', { name: /File hash/ })).toBeDisabled();
  await expect(wizard(page).getByRole('radio', { name: /^Path/ })).toBeDisabled();
  await wizard(page).getByRole('button', { name: 'Back' }).click();

  await wizard(page).getByText('Installed Store apps').click();
  const list = [
    { Name: 'Contoso.Notes', Publisher: 'CN=Contoso', Version: '1.2.3.0' },
    { Name: 'Fabrikam.Mail', Publisher: 'CN=Fabrikam', Version: '4.0.0.0' },
  ];
  const paste = wizard(page).getByLabel('Paste the list here');
  await paste.fill('nonsense');
  await expect(wizard(page).getByRole('alert')).toContainText("isn't what the command copies");
  await paste.fill(JSON.stringify(list));
  await wizard(page).getByLabel('Choose the apps').fill('fabrikam');
  await expect(wizard(page).locator('tbody tr')).toHaveCount(1);
  await wizard(page).getByRole('checkbox', { name: 'Fabrikam.Mail' }).check();
  await next(page);
  await next(page);
  await wizard(page).getByRole('button', { name: 'Add rule' }).click();
  await expect(page.getByRole('heading', { name: 'Store apps' })).toBeVisible();
  await expect(details(page).getByLabel('Publisher')).toHaveValue('CN=Fabrikam');
  await expect(details(page).getByLabel('Package name')).toHaveValue('Fabrikam.Mail');
  await expect(details(page).getByLabel('Lowest version')).toHaveValue('4.0.0.0');
});

test('C7: a folder of 500 mixed files is scanned within 60 seconds', async ({ page }, info) => {
  const folder = info.outputPath('mixed');
  const kinds = ['signed.exe', 'signed.dll', 'signed.msi', 'signed.ps1', 'unsigned.ps1', 'signed.msix', 'notes.txt'];
  mkdirSync(folder, { recursive: true });
  for (let i = 0; i < 500; i++) {
    const kind = kinds[i % kinds.length]!;
    writeFileSync(`${folder}/${i}-${kind}`, kind === 'notes.txt' ? 'notes' : readFileSync(app(kind)));
  }
  await page.getByRole('button', { name: 'Add rule' }).click();
  const start = Date.now();
  await wizard(page).getByLabel('Folder', { exact: true }).setInputFiles(folder);
  await expect(wizard(page).getByText('429 of 500 files chosen')).toBeVisible({ timeout: 60_000 });
  console.log(`Scanned 500 files in ${Date.now() - start} ms.`);
  const rows = wizard(page).locator('tbody tr');
  await expect(rows).toHaveCount(500);
  await expect(rows.first()).toContainText('CONTOSO, LTD');
  await expect(rows.last()).toContainText("AppLocker doesn't check this kind of file.");
});

test('apps dropped on the main window start the wizard', async ({ page }) => {
  const data = await page.evaluateHandle((base64) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'dropped.exe'));
    return transfer;
  }, readFileSync(app('signed.exe')).toString('base64'));
  await page.locator('main').dispatchEvent('drop', { dataTransfer: data });
  await expect(wizard(page).getByRole('checkbox', { name: 'dropped.exe' })).toBeChecked();
});

test('D10: the wizard works with the keyboard alone', async ({ page }) => {
  await page.getByRole('button', { name: 'Add rule' }).focus();
  await page.keyboard.press('Enter');
  const isOn = (name: string | RegExp, role: 'radio' | 'textbox' | 'button' = 'radio') =>
    expect(wizard(page).getByRole(role, { name })).toBeFocused();
  await page.keyboard.press('Tab');
  await isOn('Files');
  await page.keyboard.press('ArrowRight');
  await isOn('Folder or file path');
  await page.keyboard.press('Tab');
  await isOn('Folder or file path', 'textbox');
  await page.keyboard.type('%PROGRAMFILES%\\Contoso\\*');
  await page.keyboard.press('Enter');
  await expect(wizard(page).getByRole('heading', { name: /Allow or deny/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await isOn('Allow it to run');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(details(page).getByLabel('Action')).toHaveValue('Deny');
});

for (const theme of ['light', 'dark'] as const) {
  test(`D11 and D12: every step fits and is readable in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.evaluate(axe.source);
    const check = async () => {
      const problems = await page.evaluate(async () => {
        const { violations } = await (window as unknown as { axe: typeof import('axe-core') }).axe.run();
        return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
      });
      expect(problems).toEqual([]);
      for (const scale of [1, 1.25, 1.5, 2]) {
        await page.setViewportSize({ width: Math.floor(1280 / scale), height: 720 / scale });
        expect(await wizard(page).evaluate((e) => e.scrollWidth - e.clientWidth), `at ${scale * 100}%`).toBe(0);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    };
    await choose(page, 'signed.exe', 'unsigned.msix');
    await check();
    await next(page);
    await check();
    await wizard(page).getByRole('radio', { name: /^Path/ }).check();
    await check();
    await wizard(page).getByRole('radio', { name: /Publisher/ }).check();
    await next(page);
    await wizard(page).getByLabel('Another user or group').check();
    await check();
    await wizard(page).getByRole('button', { name: 'Back' }).click();
    await wizard(page).getByRole('button', { name: 'Back' }).click();
    await wizard(page).getByText('Installed Store apps').click();
    await wizard(page).getByLabel('Paste the list here').fill('{"Name":"A","Publisher":"CN=B","Version":"1.0.0.0"}');
    await check();
  });
}
