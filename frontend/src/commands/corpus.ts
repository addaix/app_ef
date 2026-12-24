/**
 * Corpus-lifecycle commands: create, select. (Deleting is a selection action:
 * see `selection.ts`.)
 *
 * Each user-facing operation is one `defineCommand`. The command palette,
 * keyboard shortcuts, and (later) AI tool calling all project from these
 * definitions — see the acture architecture primer.
 */
import { z } from 'zod';
import { defineCommand, ok } from 'acture';
import { api } from '@/api/client';
import type { CorpusInfo } from '@/api/schema';
import { navTo, selecting, useAppStore } from '@/state/store';
import { refreshCorpora, runOp } from './op';

/** `corpora` with `created` in it: a list read meanwhile for something else may not have it yet. */
const withCorpus = (corpora: CorpusInfo[], created: CorpusInfo) =>
  corpora.some((c) => c.corpus_id === created.corpus_id)
    ? corpora
    : [...corpora, created];

/** Index a set of documents into a new corpus. */
export const createCorpusCommand = defineCommand({
  id: 'app.corpus.create',
  title: 'Create corpus',
  description: 'Index a set of text documents into a new searchable corpus.',
  category: 'Corpus',
  icon: '➕',
  defaultScore: 100,
  params: z.object({
    sources: z
      .array(z.string())
      .describe('The documents to index — one string per document.'),
    corpusId: z
      .string()
      .optional()
      .describe('Optional handle for the corpus; a random id is used if omitted.'),
    embedder: z
      .string()
      .optional()
      .describe(
        "Optional embedder id (e.g. 'openai:text-embedding-3-small'); the server's default is used when omitted.",
      ),
  }),
  execute: (params, ctx) =>
    runOp(
      'Creating corpus…',
      async () => {
        const created = await api.createCorpus({
          sources: params.sources,
          corpus_id: params.corpusId,
          embedder: params.embedder,
        });
        await refreshCorpora();
        return created;
      },
      (created) => ({
        corpora: withCorpus(useAppStore.getState().corpora, created),
        ...selecting(created.corpus_id),
        ...navTo('corpora', ctx),
        notice: {
          kind: 'success',
          message: `Corpus "${created.corpus_id}" indexed — ${created.n_segments} segments.`,
        },
      }),
    ),
});

/** Choose the corpus the query surfaces act on. */
export const selectCorpusCommand = defineCommand({
  id: 'app.corpus.select',
  title: 'Select corpus',
  description: 'Choose the corpus that Search, Explore and RAG act on.',
  category: 'Corpus',
  icon: '◎',
  params: z.object({
    corpusId: z.string().describe('The corpus to select.'),
  }),
  execute: (params) => {
    // Selecting the selected corpus again keeps what is on screen.
    if (useAppStore.getState().selectedCorpusId !== params.corpusId) {
      useAppStore.setState(selecting(params.corpusId));
    }
    return ok(params.corpusId);
  },
});
