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
import {
  createSelectionCommands,
  createSelectionLock,
  defaultConfirmPolicy,
} from 'acture/selection';
import type { ConfirmPolicy } from 'acture/selection';
import type { Confirmation, SelectionAction } from 'acture/selection';
import { api } from '@/api/client';
import type { CorpusInfo } from '@/api/schema';
import { checkedCorpusIds, selecting, useAppStore } from '@/state/store';
import type { AppState } from '@/state/store';
import { deletedIds, refreshCorpora, startBusy } from './op';

/** One action at a time, shared by the selection bar and the commands. */
export const selectionLock = createSelectionLock();

/** The ids ticked in the table, as a selection. */
export const currentSelection = () =>
  ({ kind: 'ids', ids: checkedCorpusIds(useAppStore.getState()) }) as const;

/** Above this many corpora, an irreversible delete asks the person to type the count. */
export const TYPE_COUNT_ABOVE = 10;

/**
 * The fleet's rule on top of acture's default: irreversible and more than
 * `TYPE_COUNT_ABOVE` items means typing the count (acture's own default only asks).
 */
export const policy: ConfirmPolicy = (input) => {
  const ask = defaultConfirmPolicy(input);
  return ask && input.reversal === 'none' && input.count > TYPE_COUNT_ABOVE
    ? { ...ask, typeToConfirm: true }
    : ask;
};

let nextRequestId = 0;

const noun = (n: number) => (n === 1 ? 'corpus' : 'corpora');

/** Ask the person, in the app's dialog; resolves with their answer. */
export function askPerson(
  confirmation: Confirmation & { count: number },
): Promise<boolean> {
  // One question at a time: a second dispatch must not replace the one the person is reading
  // (acture holds its lock only from the yes, so the app has to refuse here).
  if (useAppStore.getState().confirmRequest) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    useAppStore.setState({
      confirmRequest: {
        id: ++nextRequestId,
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
    'Delete corpora permanently, by id (default: the ones ticked in the table). The person is always asked first, with the count; nothing is deleted until they say yes.',
  reversal: 'none',
  verb: (n) => `Delete ${n} ${noun(n)}`,
  done: (n) => `${n} ${noun(n)} deleted`,
  async run(targets) {
    const done: CorpusInfo[] = [];
    const failed: { item: CorpusInfo; error: string }[] = [];
    const endBusy = startBusy('Deleting…');
    useAppStore.setState({ notice: null });
    for (const corpus of targets) {
      try {
        await api.deleteCorpus(corpus.corpus_id);
        done.push(corpus);
        deletedIds.add(corpus.corpus_id);
      } catch (e) {
        failed.push({
          item: corpus,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    // What was deleted leaves the lists at once, whatever the refresh below does.
    const gone = new Set(done.map((c) => c.corpus_id));
    const patch = (s: AppState) => ({
      corpora: s.corpora.filter((c) => !gone.has(c.corpus_id)),
      ...(s.selectedCorpusId && gone.has(s.selectedCorpusId) ? selecting(null) : {}),
      // The failed ones stay ticked, so the person can try them again.
      checkedCorpusIds: s.checkedCorpusIds.filter((id) => !gone.has(id)),
    });
    useAppStore.setState(patch);
    let refreshError: string | null = null;
    try {
      await refreshCorpora();
    } catch (e) {
      refreshError = e instanceof Error ? e.message : String(e);
    }
    const bad = failed.length
      ? `Deleted ${done.length} of ${targets.length}. ${failed.length} failed: ${failed[0]!.error}`
      : refreshError
        ? `${done.length} ${noun(done.length)} deleted, but the list could not be refreshed: ${refreshError}`
        : null;
    endBusy();
    useAppStore.setState({
      notice: bad
        ? { kind: 'error', message: bad }
        : { kind: 'success', message: `${done.length} ${noun(done.length)} deleted.` },
    });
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
  policy,
  lock: selectionLock,
  category: 'Corpus',
});
