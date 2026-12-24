/**
 * One assistant turn of several steps, with the model scripted (`_support/openai.ts`):
 * what a step changes in the app is what the next step sees.
 */
import { test, expect } from 'acture-e2e-playwright/fixture';
import { mockBackend, type MockCorpus } from './_support/backend';
import { scriptOpenAI } from './_support/openai';

const corpus = (corpus_id: string): MockCorpus => ({
  corpus_id,
  n_sources: 2,
  n_segments: 2,
  embedder: 'openai:text-embedding-3-small',
  dim: 1536,
  config_id: `cfg-${corpus_id}`,
});

const CREATE = { tool: 'app_corpus_create', args: { sources: ['cats purr', 'dogs bark'] } };
const SEARCH = { tool: 'app_search_run', args: { query: 'pet' } };
const DONE = { text: 'All done.' };

for (const [what, before, turn] of [
  ['made in one step is searched in the next, when none was selected', null, [CREATE, SEARCH, DONE]],
  ['made in one step is searched in the next, when another was selected', 'old', [CREATE, SEARCH, DONE]],
  ['made and searched in one step is the one searched', 'old', [[CREATE, SEARCH], DONE]],
] as const) {
  test(`a corpus ${what}`, async ({
    page,
    commands,
  }) => {
    await mockBackend(page, {
      corpora: before ? [corpus(before)] : [],
      createCorpus: corpus('pets'),
    });
    const model = await scriptOpenAI(page, turn);
    await page.goto('/');
    if (before) await commands.dispatch('app.corpus.select', { corpusId: before });
    const searched = page.waitForRequest('**/search', { timeout: 10_000 });

    await page.getByRole('button', { name: /Assistant/ }).first().click();
    await page.getByPlaceholder(/Ask/).fill('Create a corpus, then search it for "pet".');
    await page.keyboard.press('Enter');

    expect((await searched).postDataJSON()).toMatchObject({ corpus_id: 'pets', query: 'pet' });
    await expect(page.getByText('All done.')).toBeVisible();
    // The step chips carry the commands' titles, not the wire names of the tools.
    await expect(page.getByText('Search corpus')).toBeVisible();
    expect(model.requests).toHaveLength(turn.length);
  });
}

test('a search without a corpus is refused in words that say what to do', async ({ page }) => {
  await mockBackend(page, { corpora: [corpus('old')] });
  await scriptOpenAI(page, [SEARCH, DONE]);
  await page.goto('/');
  await page.getByRole('button', { name: /Assistant/ }).first().click();
  await page.getByPlaceholder(/Ask/).fill('Search for "pet".');
  await page.keyboard.press('Enter');
  await expect(page.getByText('All done.')).toBeVisible();
  await expect(page.getByText('No corpus is selected: select or create one first.')).toBeVisible();
});
