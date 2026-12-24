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

/** Count the requests of one kind: each call begins one, and gives a test for "none was begun since". */
export function requests(): () => () => boolean {
  let latest = 0;
  return () => {
    const mine = ++latest;
    return () => mine === latest;
  };
}

const beginOp = requests();
const beginList = requests();

/** Read the corpora again, unless a later reading was begun meanwhile. Throws what the reading throws. */
export async function refreshCorpora(): Promise<void> {
  const isLatest = beginList();
  const corpora = await api.listCorpora();
  if (isLatest()) useAppStore.setState(listing(corpora));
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
  const isLatest = beginOp();
  const finish = (patch: Partial<AppState>) =>
    useAppStore.setState({
      ...(isLatest() ? { busy: null } : {}),
      ...(isWanted() ? patch : {}),
    });
  useAppStore.setState({ busy: busyLabel, notice: null });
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
