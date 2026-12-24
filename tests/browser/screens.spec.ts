import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type FileChooser, type Page, test } from '@playwright/test';
import { findMisaligned, saveScreen } from 'util-styleguide/checks';
import { event, eventLog } from '../events';

const LOG = eventLog(
  event({ path: '%PROGRAMFILES%\\EDITOR\\EDIT.EXE', fullPath: 'C:\\Program Files\\Editor\\edit.exe' }),
  event({ id: 8003, path: '%OSDRIVE%\\USERS\\SAM\\DOWNLOADS\\SETUP.EXE', fullPath: 'C:\\Users\\sam\\Downloads\\setup.exe' }),
);

async function choose(page: Page, button: string | RegExp, file: Parameters<FileChooser['setFiles']>[0]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles(file);
}

for (const [size, width, height] of [['wide', 1500, 900], ['narrow', 390, 844]] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`items in a bar line up on every screen, ${size} and ${theme}`, async ({ page }) => {
      const check = async (name: string) => {
        await page.evaluate(() => document.fonts.ready);
        expect.soft(await findMisaligned(page), name).toEqual([]);
        await saveScreen(page, `${name}, ${size}, ${theme}`);
      };
      const dialog = page.getByRole('dialog');

      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript(() => {
        Object.assign(window, { showOpenFilePicker: undefined, showSaveFilePicker: undefined });
      });
      await page.goto('/');
      await check('Start');
      await page.getByRole('button', { name: 'About' }).click();
      await check('About');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Commands' }).click();
      await check('Commands');
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Start a new policy' }).click();
      await check('New policy');
      await page.getByRole('button', { name: 'Add rule' }).click();
      await dialog.getByLabel('Files', { exact: true }).last()
        .setInputFiles(fileURLToPath(new URL('../fixtures/apps/signed.exe', import.meta.url)));
      await expect(dialog.getByText(/files? chosen/)).toBeVisible();
      await check('Add a rule, step 1');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await expect(dialog).toContainText('Step 2 of 3');
      await check('Add a rule, step 2');
      await dialog.getByRole('button', { name: 'Continue' }).click();
      await expect(dialog).toContainText('Step 3 of 3');
      await check('Add a rule, step 3');
      await dialog.getByRole('button', { name: 'Add rule' }).click();
      await expect(dialog).toHaveCount(0);
      await check('Rule details with unsaved changes');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await check('Review changes');
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      page.once('dialog', (question) => void question.accept());
      await page.goto('/');
      await choose(page, /^Open/, {
        name: 'policy.xml',
        mimeType: 'text/xml',
        buffer: readFileSync('tests/fixtures/review-policy.xml'),
      });
      await check('Open policy with warnings');
      await page.getByRole('button', { name: 'Check event log' }).click();
      await check('Check event log');
      await choose(page, 'Choose a log file', { name: 'events.xml', mimeType: 'text/xml', buffer: Buffer.from(LOG) });
      await expect(page.getByRole('button', { name: /^Event log check/ })).toBeVisible();
      await check('Event log results');
    });
  }
}
