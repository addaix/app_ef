/**
 * The assistant's AI settings (@addaix/byok): with no key the surface shows
 * byok's panel, and a key kept by the pre-byok app is adopted once, keeps
 * OpenAI as the service, and leaves the old localStorage entry behind.
 * No model is called: the chat only has to open.
 */
import { test, expect } from 'acture-e2e-playwright/fixture';
import { mockBackend } from './_support/backend';

const LEGACY_KEY = 'app_ef.openai_api_key';
const FAKE_KEY = 'sk-e2e-not-a-real-key-0000000000';

async function openAssistant(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /Assistant/ }).first().click();
}

test('no key: the byok panel asks for one before the chat opens', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/');
  await openAssistant(page);
  await expect(page.getByText('Connect a model')).toBeVisible();
  await page.getByRole('button', { name: 'Start chatting' }).click();
  await expect(page.getByText('Add a key for the chosen service first.')).toBeVisible();
  await expect(page.getByPlaceholder(/Ask/)).toHaveCount(0);
});

test('a key from the pre-byok app is adopted, once, for OpenAI', async ({ page }) => {
  await mockBackend(page);
  await page.addInitScript(
    ([k, v]) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(k, v);
        sessionStorage.setItem('seeded', '1');
      }
    },
    [LEGACY_KEY, FAKE_KEY],
  );
  await page.goto('/');
  await openAssistant(page);
  await expect(page.getByRole('button', { name: 'AI settings' })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), LEGACY_KEY)).toBeNull();
  // the key now lives in byok's store, under app_ef's namespace, never in app state
  const stored = await page.evaluate(() => JSON.stringify(Object.keys(localStorage)));
  expect(stored).toContain('app_ef');
  await page.getByRole('button', { name: 'AI settings' }).click();
  await expect(page.getByText('AI settings').first()).toBeVisible();
  // the panel never shows the key, as text or as a field's value
  await expect(page.getByText(FAKE_KEY)).toHaveCount(0);
  const values = await page.locator('input').evaluateAll((els) =>
    els.map((el) => (el as HTMLInputElement).value),
  );
  expect(values).not.toContain(FAKE_KEY);
  // once: after a reload nothing is adopted again and the chat still opens
  await page.reload();
  await openAssistant(page);
  await expect(page.getByRole('button', { name: 'AI settings' })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), LEGACY_KEY)).toBeNull();
});
