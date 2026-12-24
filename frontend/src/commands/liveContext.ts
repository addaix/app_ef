/**
 * A view of the registry whose dispatches read the app's context at the moment of the call.
 *
 * For callers that hold the registry for a while and have no way to pass a context with
 * each call: the assistant's tools (one projection serves a whole turn, and a corpus made
 * in one step must be the one searched in the next) and the e2e page bridge.
 */
import type { Context, DispatchOptions, Registry, Result } from 'acture';
import { registry } from './registry';

/** The registry, with `context()` as the context of every dispatch that brings none. */
export function withLiveContext(context: () => Context): Registry {
  const dispatch = (
    id: string,
    params?: unknown,
    ctx?: Context,
    options?: DispatchOptions,
  ): Promise<Result<unknown>> =>
    registry.dispatch(id, params, ctx ?? context(), options);
  return { ...registry, dispatch: dispatch as Registry['dispatch'] };
}
