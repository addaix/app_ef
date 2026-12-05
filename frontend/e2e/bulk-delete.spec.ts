/**
 * Bulk delete of corpora through `acture/selection`: tick rows (Shift-click
 * for a range), one confirmation that names the count, Cancel keeps
 * everything, and a command dispatch (the AI's path) cannot delete until a
 * person answers the same dialog.
 */
import { test, expect } from 'acture-e2e-playwright/fixture';
import type { Registry } from 'acture';

type WithRegistry = Window & { __actureRegistry?: Registry };
import { mockBackend, type MockCorpus } from './_support/backend';

const corpus = (id: string): MockCorpus => ({
  corpus_id: id,
  n_sources: 1,
  n_segments: 1,
  embedder: 'openai:text-embedding-3-small',
  dim: 8,
  config_id: `cfg-${id}`,
});
const CORPORA = ['a', 'b', 'c', 'd'].map(corpus);

test('select, confirm with the count, and delete', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA });
  await page.goto('/');

  await page.getByLabel('Select a', { exact: true }).click();
  await page.getByLabel('Select c', { exact: true }).click({ modifiers: ['Shift'] }); // a..c
  await expect(page.getByText('3 selected')).toBeVisible();

  await page.getByRole('button', { name: 'Delete 3 corpora' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Delete 3 corpora? This cannot be undone.');
  await expect(dialog.getByRole('button', { name: 'Delete 3 corpora' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();

  await dialog.getByRole('button', { name: 'Delete 3 corpora' }).click();
  await expect(page.getByText('3 corpora deleted.')).toBeVisible();
  expect(backend.corpora.map((c) => c.corpus_id)).toEqual(['d']);
  await expect(page.getByLabel('Select a', { exact: true })).toHaveCount(0);
});

test('cancel deletes nothing and keeps the selection', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA });
  await page.goto('/');

  await page.getByLabel('Select all corpora').click();
  await expect(page.getByText('4 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Delete 4 corpora' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(backend.corpora).toHaveLength(4);
  await expect(page.getByText('4 selected')).toBeVisible();
});

test('the row Delete is a selection of one through the same question', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA });
  await page.goto('/');

  await page.getByRole('row', { name: /\bb\b/ }).getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Delete 1 corpus' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete 1 corpus' }).click();
  await expect(page.getByText('1 corpus deleted.')).toBeVisible();
  expect(backend.corpora.map((c) => c.corpus_id)).toEqual(['a', 'c', 'd']);
});

test('a command dispatch cannot delete until the person says yes', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA });
  await page.goto('/');

  await expect(page.getByLabel('Select all corpora')).toBeVisible(); // the list has loaded
  // The assistant's path: dispatch with ids and an `assistant` origin, no click anywhere.
  const pending = page.evaluate(() =>
    (window as WithRegistry).__actureRegistry!.dispatch(
      'app.corpus.deleteSelected',
      { selection: { kind: 'ids', ids: ['a', 'b'] } },
      { origin: 'assistant' },
    ),
  );
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  expect(backend.corpora).toHaveLength(4); // nothing deleted while the question is open
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const result = await pending;
  expect(result.ok).toBe(false);
  expect(backend.corpora).toHaveLength(4);

  // Saying yes through the dialog is the only way it goes through.
  const again = page.evaluate(() =>
    (window as WithRegistry).__actureRegistry!.dispatch(
      'app.corpus.deleteSelected',
      { selection: { kind: 'ids', ids: ['a', 'b'] } },
      { origin: 'assistant' },
    ),
  );
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete 2 corpora' }).click();
  expect((await again).ok).toBe(true);
  expect(backend.corpora.map((c) => c.corpus_id)).toEqual(['c', 'd']);
});

test('Escape says no', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA });
  await page.goto('/');
  await page.getByLabel('Select a', { exact: true }).click();
  await page.getByRole('button', { name: 'Delete 1 corpus' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(backend.corpora).toHaveLength(4);
});

test('more than ten corpora ask the person to type the count', async ({ page }) => {
  const many = Array.from({ length: 12 }, (_, i) => corpus(`c${i}`));
  const backend = await mockBackend(page, { corpora: many });
  await page.goto('/');
  await page.getByLabel('Select all corpora').click();
  await page.getByRole('button', { name: 'Delete 12 corpora' }).click();
  const dialog = page.getByRole('alertdialog');
  const confirm = dialog.getByRole('button', { name: 'Delete 12 corpora' });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('textbox').fill('11');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('textbox').fill('12');
  await confirm.click();
  await expect(page.getByText('12 corpora deleted.')).toBeVisible();
  expect(backend.corpora).toHaveLength(0);
});

test('a failed delete is reported and stays ticked', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA, failDelete: ['b'] });
  await page.goto('/');
  await page.getByLabel('Select all corpora').click();
  await page.getByRole('button', { name: 'Delete 4 corpora' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete 4 corpora' }).click();
  await expect(page.getByText(/Deleted 3 of 4\. 1 failed/)).toBeVisible();
  expect(backend.corpora.map((c) => c.corpus_id)).toEqual(['b']);
  await expect(page.getByText('1 selected')).toBeVisible();
});

test('a second dispatch cannot replace the question the person is reading', async ({ page }) => {
  const backend = await mockBackend(page, { corpora: CORPORA });
  await page.goto('/');
  await expect(page.getByLabel('Select all corpora')).toBeVisible();
  const dispatch = (ids: string[]) =>
    page.evaluate(
      (ids) =>
        (window as WithRegistry).__actureRegistry!.dispatch('app.corpus.deleteSelected', {
          selection: { kind: 'ids', ids },
        }),
      ids,
    );
  const first = dispatch(['a']);
  await expect(page.getByRole('alertdialog')).toContainText('Delete 1 corpus');
  const second = await dispatch(['a', 'b', 'c']);
  expect(second.ok).toBe(false); // refused: not the question on screen
  await expect(page.getByRole('alertdialog')).toContainText('Delete 1 corpus');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  expect((await first).ok).toBe(false);
  expect(backend.corpora).toHaveLength(4);
});
