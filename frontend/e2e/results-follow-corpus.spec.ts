/**
 * What Search, Explore and RAG show belongs to the selected corpus: it goes
 * when another corpus is selected, made, or when this one is deleted, and an
 * answer that comes back too late (for its corpus, or after a newer question) is
 * not shown, nor is a failure.
 */
import { test, expect } from 'acture-e2e-playwright/fixture';
import type { Page } from '@playwright/test';
import { mockBackend, type MockCorpus } from './_support/backend';

const corpus = (id: string): MockCorpus => ({
  corpus_id: id,
  n_sources: 1,
  n_segments: 1,
  embedder: 'openai:text-embedding-3-small',
  dim: 8,
  config_id: `cfg-${id}`,
});
const SEGMENT = { id: 'seg-1', text: 'a sentence of corpus a' };
const MAP = { ids: ['seg-1'], coords: [[0, 0]], labels: [0], cluster_titles: { 0: 'all' } };
const BACKEND = {
  corpora: [corpus('a'), corpus('b')],
  createCorpus: corpus('c'),
  search: [{ segment: SEGMENT, score: 0.9, source_id: 'src-1' }],
  retrieve: [SEGMENT],
  exploreCorpus: MAP,
};

const show = (page: Page, surface: string) =>
  page.locator('nav').getByRole('button', { name: surface }).click();
const found = (page: Page) => page.getByText(SEGMENT.text);

test('selecting another corpus clears the results, selecting the same one does not', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  await commands.dispatch('app.search.run', { query: 'x' });
  await commands.dispatch('app.rag.retrieve', { query: 'x' });
  await expect(found(page)).toBeVisible();

  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  await expect(found(page)).toBeVisible();

  await commands.dispatch('app.corpus.select', { corpusId: 'b' });
  await expect(page.locator('header').getByText('b', { exact: true })).toBeVisible();
  await expect(found(page)).toHaveCount(0); // RAG
  await show(page, 'Search');
  await expect(page.getByPlaceholder('Search the corpus…')).toBeVisible();
  await expect(found(page)).toHaveCount(0);
});

test('a new corpus starts without the results of the old one', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  await commands.dispatch('app.search.run', { query: 'x' });
  await expect(found(page)).toBeVisible();

  await commands.dispatch('app.corpus.create', { sources: ['one'] });
  await show(page, 'Search');
  await expect(page.getByPlaceholder('Search the corpus…')).toBeVisible();
  await expect(found(page)).toHaveCount(0);
});

test('results of a deleted corpus do not come back under the next one', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  await commands.dispatch('app.search.run', { query: 'x' });
  await expect(found(page)).toBeVisible();

  await show(page, 'Corpora');
  await page.getByLabel('Select a', { exact: true }).click();
  await page.getByRole('button', { name: 'Delete 1 corpus' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete 1 corpus' }).click();
  await expect(page.getByText('1 corpus deleted.')).toBeVisible();
  await commands.dispatch('app.corpus.select', { corpusId: 'b' });
  await show(page, 'Search');
  await expect(page.getByPlaceholder('Search the corpus…')).toBeVisible();
  await expect(found(page)).toHaveCount(0);
});

for (const [surface, endpoint, command, params, empty] of [
  ['Search', '**/search', 'app.search.run', { query: 'x' }, null],
  ['RAG', '**/retrieve', 'app.rag.retrieve', { query: 'x' }, null],
  ['Explore', '**/explore_corpus', 'app.corpus.explore', undefined, 'Build the map to see'],
] as const) {
  test(`${surface}: an answer for another corpus is neither kept nor shown late`, async ({ page, commands }) => {
    await mockBackend(page, BACKEND);
    const shown = empty ? page.getByText(empty) : found(page);
    const isEmpty = () => expect(shown).toHaveCount(empty ? 1 : 0);
    await page.goto('/');
    await commands.dispatch('app.corpus.select', { corpusId: 'a' });
    expect((await commands.dispatch(command, params)).ok).toBe(true);
    await expect(shown).toHaveCount(empty ? 0 : 1);

    // Another corpus is selected: the answer goes.
    await commands.dispatch('app.corpus.select', { corpusId: 'b' });
    await expect(page.locator('header').getByText('b', { exact: true })).toBeVisible();
    await show(page, surface);
    await isEmpty();

    // Another corpus is selected while the answer is on its way: it is dropped.
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(endpoint, async (route) => {
      await held;
      await route.fallback();
    });
    const asked = page.waitForRequest(endpoint);
    const late = commands.dispatch(command, params);
    await asked;
    await commands.dispatch('app.corpus.select', { corpusId: 'a' });
    answer();
    expect((await late).ok).toBe(true);
    await isEmpty();
  });
}

test('a corpus deleted elsewhere is not selected any more once the list is read again', async ({ page, commands }) => {
  const backend = await mockBackend(page, { ...BACKEND, corpora: [corpus('a'), corpus('b'), corpus('d')] });
  await page.goto('/');
  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  await commands.dispatch('app.search.run', { query: 'x' });
  await expect(found(page)).toBeVisible();
  const removed = (id: string) =>
    page.evaluate(async (corpus_id) => {
      await fetch('/delete_corpus', { method: 'POST', body: JSON.stringify({ corpus_id }) });
    }, id);
  const deleteHere = async (id: string) => {
    await page.getByLabel(`Select ${id}`, { exact: true }).click();
    await page.getByRole('button', { name: 'Delete 1 corpus' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete 1 corpus' }).click();
    await expect(page.getByLabel(`Select ${id}`, { exact: true })).toHaveCount(0);
  };

  // Still there when the list is read again: it stays selected, with its results.
  await show(page, 'Corpora');
  await deleteHere('d');
  await show(page, 'Search');
  await expect(found(page)).toBeVisible();

  await removed('a');
  expect(backend.corpora.map((c) => c.corpus_id)).toEqual(['b']);
  await show(page, 'Corpora');
  await deleteHere('b');
  await expect(page.locator('nav').getByRole('button', { name: 'Search' })).toBeDisabled();
});

for (const [surface, endpoint, command] of [
  ['Search', '**/search', 'app.search.run'],
  ['RAG', '**/retrieve', 'app.rag.retrieve'],
] as const) {
  test(`${surface}: of two questions, only the answer to the later one is kept`, async ({ page, commands }) => {
    await mockBackend(page, BACKEND);
    await page.goto('/');
    await commands.dispatch('app.corpus.select', { corpusId: 'a' });
    const release: Record<string, () => void> = {};
    await page.route(endpoint, async (route) => {
      const { query } = route.request().postDataJSON() as { query: string };
      await new Promise<void>((resolve) => (release[query] = resolve));
      const segment = { id: query, text: `an answer to ${query}` };
      if (query === 'broken') return route.fulfill({ status: 503, json: { detail: 'down' } });
      return route.fulfill({ json: surface === 'Search' ? [{ segment, score: 1, source_id: null }] : [segment] });
    });
    const ask = async (query: string) => {
      const answer = commands.dispatch(command, { query });
      await expect.poll(() => query in release).toBe(true);
      return { answer };
    };

    const first = await ask('first');
    const broken = await ask('broken');
    const second = await ask('second');
    release.second!();
    expect((await second.answer).ok).toBe(true);
    release.first!();
    release.broken!();
    expect((await first.answer).ok).toBe(true); // whoever asked still gets it
    expect((await broken.answer).ok).toBe(false);
    await expect(page.getByText('an answer to second')).toBeVisible();
    await expect(page.getByText('an answer to first')).toHaveCount(0);
    await expect(page.getByText('down')).toHaveCount(0);
  });

  test(`${surface}: a failure for another corpus is not shown, one for this corpus is`, async ({ page, commands }) => {
    await mockBackend(page, BACKEND);
    await page.goto('/');
    await commands.dispatch('app.corpus.select', { corpusId: 'a' });
    let fail = () => {};
    const held = new Promise<void>((resolve) => (fail = resolve));
    await page.route(endpoint, async (route) => {
      await held;
      await route.fulfill({ status: 503, json: { detail: 'the index is away' } });
    });
    const asked = page.waitForRequest(endpoint);
    const late = commands.dispatch(command, { query: 'x' });
    await asked;
    await commands.dispatch('app.corpus.select', { corpusId: 'b' });
    fail();
    expect((await late).ok).toBe(false);
    await show(page, surface);
    await expect(page.getByRole('button', { name: surface === 'Search' ? 'Search' : 'Retrieve', exact: true }).last()).toBeVisible();
    await expect(page.getByText('the index is away')).toHaveCount(0);

    expect((await commands.dispatch(command, { query: 'x' })).ok).toBe(false);
    await expect(page.getByText('the index is away')).toBeVisible();
  });
}

/** Delete a corpus with its row's own button, which works while something else is under way. */
const deleteRow = async (page: Page, id: string) => {
  const row = page.getByRole('row').filter({ has: page.getByLabel(`Select ${id}`, { exact: true }) });
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete 1 corpus' }).click();
};

/** Hold every answer of an endpoint until it is released, in the order they were asked. */
const holdAll = async (page: Page, endpoint: string) => {
  const held: ((how?: 'fail') => void)[] = [];
  await page.route(endpoint, async (route) => {
    const how = await new Promise<'fail' | undefined>((resolve) => held.push(resolve));
    return how === 'fail' ? route.fulfill({ status: 503, json: { detail: 'down' } }) : route.fallback();
  });
  return { held, asked: (n: number) => expect.poll(() => held.length).toBe(n) };
};

test('Explore: of two maps asked for, only the later one is kept', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  const { held, asked } = await holdAll(page, '**/explore_corpus');
  const first = commands.dispatch('app.corpus.explore', {});
  await asked(1);
  const second = commands.dispatch('app.corpus.explore', {});
  await asked(2);
  held[1]!();
  expect((await second).ok).toBe(true);
  held[0]!('fail');
  expect((await first).ok).toBe(false);
  await show(page, 'Explore');
  await expect(page.locator('svg circle').first()).toBeVisible();
  await expect(page.getByText('down')).toHaveCount(0);
});

test('the app says it is busy until the last thing under way has ended, a delete too', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await commands.dispatch('app.corpus.select', { corpusId: 'a' });
  const searches = await holdAll(page, '**/search');
  const deletes = await holdAll(page, '**/delete_corpus');
  const says = (label: string) => page.getByText(label, { exact: true });

  for (const [id, last] of [['b', 'delete'], ['c', 'search']] as const) {
    if (id === 'c') await commands.dispatch('app.corpus.create', { sources: ['one'] }); // selected now
    const n = searches.held.length;
    const search = commands.dispatch('app.search.run', { query: 'x' });
    await searches.asked(n + 1);
    await show(page, 'Corpora');
    await deleteRow(page, id);
    await deletes.asked(n + 1);
    await expect(says('Deleting…')).toBeVisible();
    if (last === 'delete') {
      searches.held[n]!();
      await search;
      await expect(says('Deleting…')).toBeVisible();
      deletes.held[n]!();
    } else {
      deletes.held[n]!();
      await expect(says('Searching…')).toBeVisible();
      searches.held[n]!();
      await search;
    }
    await expect(says('Deleting…')).toHaveCount(0);
    await expect(says('Searching…')).toHaveCount(0);
  }
});

test('a new corpus is listed and selected though its reading of the list is overtaken', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await show(page, 'Corpora');
  await expect(page.getByLabel('Select b', { exact: true })).toBeVisible();
  const { held, asked } = await holdAll(page, '**/list_corpora');
  const created = commands.dispatch('app.corpus.create', { sources: ['one'] });
  await asked(1);
  await deleteRow(page, 'b');
  await asked(2);
  held[1]!('fail'); // the delete's
  await expect(page.getByText(/could not be refreshed/)).toBeVisible();
  held[0]!('fail'); // the new corpus's own, overtaken: its failure does not matter
  expect((await created).ok).toBe(true);
  await expect(page.getByLabel('Select c', { exact: true })).toBeVisible();
  await expect(page.locator('header').getByText('c', { exact: true })).toBeVisible();
});


for (const [surface, command] of [
  ['Search', 'app.search.run'],
  ['RAG', 'app.rag.retrieve'],
] as const) {
  test(`${surface}: the results say which question they answer`, async ({ page, commands }) => {
    await mockBackend(page, BACKEND);
    await page.goto('/');
    await commands.dispatch('app.corpus.select', { corpusId: 'a' });
    await commands.dispatch(command, { query: 'the first one' });
    await show(page, surface);
    await expect(page.getByText(/Results for .*the first one/)).toBeVisible();
    await page.route(surface === 'Search' ? '**/search' : '**/retrieve', (route) =>
      route.fulfill({ status: 503, json: { detail: 'down' } }),
    );
    await commands.dispatch(command, { query: 'the second one' });
    await expect(page.getByText(/Results for .*the first one/)).toBeVisible();
  });
}

test('a new corpus is listed and selected though the list cannot be read', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await show(page, 'Corpora');
  await expect(page.getByLabel('Select b', { exact: true })).toBeVisible();
  await page.route('**/list_corpora', (route) => route.fulfill({ status: 503, json: { detail: 'down' } }));
  expect((await commands.dispatch('app.corpus.create', { sources: ['one'] })).ok).toBe(true);
  await expect(page.getByLabel('Select c', { exact: true })).toBeVisible();
  await expect(page.getByText(/indexed .* could not be refreshed: down/)).toBeVisible();
});

test('a corpus deleted before its own reading of the list is back stays deleted', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  await show(page, 'Corpora');
  await expect(page.getByLabel('Select b', { exact: true })).toBeVisible();
  const { held, asked } = await holdAll(page, '**/list_corpora');
  const created = commands.dispatch('app.corpus.create', { sources: ['one'] });
  await asked(1);
  const again = commands.dispatch('app.corpus.list', {});
  await asked(2);
  held[1]!();
  await again;
  await deleteRow(page, 'c');
  await asked(3);
  held[2]!();
  await expect(page.getByText('1 corpus deleted.')).toBeVisible(); // the delete has its list
  held[0]!('fail');
  expect((await created).ok).toBe(true);
  await expect(page.getByLabel('Select c', { exact: true })).toHaveCount(0);
});

test('the corpora can be listed, with their ids', async ({ page, commands }) => {
  await mockBackend(page, BACKEND);
  await page.goto('/');
  const listed = await commands.dispatch('app.corpus.list', {});
  expect(listed).toMatchObject({ ok: true, value: [{ corpus_id: 'a' }, { corpus_id: 'b' }] });
});
