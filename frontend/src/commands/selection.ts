/**
 * Bulk corpus actions, through `acture/selection`.
 *
 * One selection action, `app.corpus.deleteSelected`, serves every way in: the
 * selection bar, the row's Delete button (a selection of one), the command
 * palette and the AI assistant's tool call. The backend deletes for good, so the
 * action is `reversal: 'none'`: acture always asks first, with the count, and the
 * `confirm` seam below is the app's own dialog. That is what keeps an AI call
 * honest: the command cannot delete until a person has said yes there.
 */
import { createSelectionCommands, createSelectionLock } from 'acture/selection';
import type { Confirmation, SelectionAction } from 'acture/selection';
import { api } from '@/api/client';
import type { CorpusInfo } from '@/api/schema';
import { runOp } from './op';
import { useAppStore } from '@/state/store';

/** One action at a time, shared by the selection bar and the commands. */
export const selectionLock = createSelectionLock();

/** The ids ticked in the table, as a selection. */
export const currentSelection = () =>
  ({ kind: 'ids', ids: useAppStore.getState().checkedCorpusIds }) as const;

const noun = (n: number) => (n === 1 ? 'corpus' : 'corpora');

/** Ask the person, in the app's dialog; resolves with their answer. */
export function askPerson(
  confirmation: Confirmation & { count: number },
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    useAppStore.setState({
      confirmRequest: {
        question: `${confirmation.question} This cannot be undone.`,
        confirmLabel: confirmation.confirmLabel,
        typeToConfirm: !!confirmation.typeToConfirm,
        count: confirmation.count,
        resolve: (yes) => {
          useAppStore.setState({ confirmRequest: null });
          resolve(yes);
        },
      },
    });
  });
}

/** Delete the selected corpora for good. */
export const deleteCorpora: SelectionAction<CorpusInfo> = {
  id: 'app.corpus.deleteSelected',
  title: 'Delete selected corpora',
  description:
    'Delete the corpora ticked in the table, permanently. The person is always asked first, with the count.',
  reversal: 'none',
  verb: (n) => `Delete ${n} ${noun(n)}`,
  done: (n) => `${n} ${noun(n)} deleted`,
  async run(targets) {
    const done: CorpusInfo[] = [];
    const failed: { item: CorpusInfo; error: string }[] = [];
    await runOp(
      'Deleting…',
      async () => {
        for (const corpus of targets) {
          try {
            await api.deleteCorpus(corpus.corpus_id);
            done.push(corpus);
          } catch (e) {
            failed.push({
              item: corpus,
              error: e instanceof Error ? e.message : String(e),
            });
          }
        }
        return api.listCorpora();
      },
      (corpora) => {
        const gone = new Set(done.map((c) => c.corpus_id));
        const state = useAppStore.getState();
        return {
          corpora,
          selectedCorpusId:
            state.selectedCorpusId && gone.has(state.selectedCorpusId)
              ? null
              : state.selectedCorpusId,
          checkedCorpusIds: state.checkedCorpusIds.filter((id) => !gone.has(id)),
          notice: failed.length
            ? {
                kind: 'error',
                message: `Deleted ${done.length} of ${targets.length}. ${failed.length} failed: ${failed[0]!.error}`,
              }
            : {
                kind: 'success',
                message: `${done.length} ${noun(done.length)} deleted.`,
              },
        };
      },
    );
    return { done, failed, undo: null };
  },
};

/** The selection actions as acture commands (palette, hotkeys, AI, e2e). */
export const selectionCommands = createSelectionCommands([deleteCorpora], {
  current: currentSelection,
  resolve: (selection) => {
    const ids = new Set(selection.kind === 'ids' ? selection.ids : []);
    return useAppStore.getState().corpora.filter((c) => ids.has(c.corpus_id));
  },
  key: (corpus) => corpus.corpus_id,
  shown: () => useAppStore.getState().corpora.map((c) => c.corpus_id),
  confirm: askPerson,
  lock: selectionLock,
  category: 'Corpus',
});
