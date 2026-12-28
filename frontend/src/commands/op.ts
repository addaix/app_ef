/**
 * `runOp` — uniform busy / error handling for command handlers, and the
 * guards for answers that come back out of order.
 *
 * Shared by the corpus and query commands. Kept in its own module so the
 * command files and the registry never form an import cycle.
 */
import { ok, err } from 'acture';
import type { Result } from 'acture';
import { ApiError, api } from '@/api/client';
import { listing, useAppStore } from '@/state/store';
import type { AppState } from '@/state/store';
import type { CorpusInfo } from '@/api/schema';

/** Count the requests of one kind: each call begins one, and gives a test for "none was begun since". */
export function requests(): () => () => boolean {
  let latest = 0;
  return () => {
    const mine = ++latest;
    return () => mine === latest;
  };
}

/** The operations under way, oldest first. */
const running: { label: string }[] = [];
const showBusy = () =>
  useAppStore.setState({ busy: running.at(-1)?.label ?? null });

/** Show `label` as under way, until the function it gives is called: `busy` is null only when nothing runs any more. */
export function startBusy(label: string): () => void {
  const op = { label };
  running.push(op);
  showBusy();
  return () => {
    const at = running.indexOf(op);
    if (at >= 0) running.splice(at, 1);
    showBusy();
  };
}

/** The corpora deleted here, for an answer that was asked for before the delete. */
export const deletedIds = new Set<string>();

const beginList = requests();
let listedOnce = false;

/**
 * Read the corpora again. A reading that a later one overtook changes nothing,
 * nor does its failure matter; the latest one throws what the reading throws.
 * Gives what was read, to a caller that answers with it (`undefined`: overtaken and failed).
 */
export async function refreshCorpora(): Promise<CorpusInfo[] | undefined> {
  const isLatest = beginList();
  try {
    const corpora = await api.listCorpora();
    // Overtaken: what was deleted since it was asked for is left out.
    if (!isLatest()) return corpora.filter((c) => !deletedIds.has(c.corpus_id));
    useAppStore.setState(listing(corpora, { isFirst: !listedOnce }));
    listedOnce = true;
    return corpora;
  } catch (e) {
    if (isLatest()) throw e;
  }
}

/**
 * Run a backend operation with uniform lifecycle handling: set `busy` for
 * the duration, apply `onSuccess` state on success, and convert any failure
 * into an acture `err` result plus a user-facing error `notice`.
 *
 * `isWanted` is asked when the answer, or the failure, comes back: when it says
 * no, nothing of it is shown. The caller still gets the result.
 */
export async function runOp<R>(
  busyLabel: string,
  operation: () => Promise<R>,
  onSuccess: (result: R) => Partial<AppState>,
  isWanted: () => boolean = () => true,
): Promise<Result<R>> {
  const endBusy = startBusy(busyLabel);
  const finish = (patch: Partial<AppState>) => {
    if (isWanted()) useAppStore.setState(patch);
    endBusy();
  };
  useAppStore.setState({ notice: null });
  try {
    const result = await operation();
    finish(onSuccess(result));
    return ok(result);
  } catch (e) {
    const message =
      e instanceof ApiError || e instanceof Error ? e.message : String(e);
    finish({ notice: { kind: 'error', message } });
    return err('api_error', message);
  }
}
