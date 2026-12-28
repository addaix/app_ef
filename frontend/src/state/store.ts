/**
 * The application state model — a single zustand store.
 *
 * This store is the app's one source of truth for render state. acture
 * command handlers mutate it through `useAppStore.setState`; React components
 * read it through the `useAppStore` hook. (A formal acture `StateAdapter`
 * over this store is intentionally not wired yet — it is the prerequisite
 * for the deferred undo/redo surface, not for command dispatch itself.)
 */
import { create } from 'zustand';
import type { Context } from 'acture';
import type { CorpusInfo, ExploreResult, SearchHit, Segment } from '@/api/schema';

/** The five UI surfaces. */
export type Surface = 'corpora' | 'search' | 'explore' | 'rag' | 'assistant';

/**
 * Where a command dispatch originated. Every surface that drives the
 * registry is `'user'` — the palette, hotkeys, surface forms, the e2e
 * bridge — except the AI assistant, which marks its tool-call dispatches
 * `'assistant'`. The navigation policy reads this; see `navTo`.
 */
export type DispatchOrigin = 'user' | 'assistant';

/** A transient user-facing message. */
export interface Notice {
  kind: 'error' | 'success';
  message: string;
}

/**
 * One rendered entry in the assistant transcript. The model's full memory
 * (including raw tool-call / tool-result messages) lives in the engine; this
 * is the compact, display-oriented projection of it.
 */
export type TranscriptItem =
  /** A message the user sent. */
  | { kind: 'user'; text: string }
  /** Streamed model prose. `text` grows as deltas arrive. */
  | { kind: 'assistant'; text: string }
  /** A tool call the model made — a dispatch through the command registry. */
  | {
      kind: 'tool';
      /** The AI SDK tool-call id — matches a call to its result. */
      callId: string;
      /** The dispatched command's id (e.g. `app.search.run`). */
      commandId: string;
      /** The validated arguments the model supplied. */
      args: unknown;
      /** Lifecycle: in flight, succeeded, or failed. */
      status: 'running' | 'ok' | 'error';
      /** A short human-readable result summary for the chip. */
      summary: string;
    }
  /** A turn-level failure (model call or stream error). */
  | { kind: 'error'; text: string };

/**
 * A question the person must answer before something irreversible runs.
 * `resolve` settles the promise a command is awaiting (acture/selection's
 * `confirm` seam), so even an AI-originated dispatch waits for a human yes.
 */
export interface ConfirmRequest {
  /** Distinguishes one question from the next, so the dialog remounts for each. */
  id: number;
  question: string;
  /** The button text: the verb with the count ("Delete 3 corpora"). */
  confirmLabel: string;
  /** Ask the person to type `count` before the button enables. */
  typeToConfirm: boolean;
  count: number;
  resolve: (yes: boolean) => void;
}

export interface AppState {
  /** Every registered corpus (mirror of the backend's `list_corpora`). */
  corpora: CorpusInfo[];
  /** The corpus the query surfaces act on, or `null`. */
  selectedCorpusId: string | null;
  /** Last search results, or `null` if Search has not run. */
  searchResults: SearchHit[] | null;
  /** Last RAG retrieve results, or `null`. */
  retrieveResults: Segment[] | null;
  /** Last corpus map, or `null`. */
  exploreResult: ExploreResult | null;
  /** The question the search results answer. */
  searchQuery: string;
  /** The question the retrieve results answer. */
  retrieveQuery: string;
  /** The corpora ticked in the table, in table order (distinct from the active corpus). */
  checkedCorpusIds: string[];
  /** The question awaiting a person's yes or no, or `null`. */
  confirmRequest: ConfirmRequest | null;
  /** Which surface is showing. */
  activeSurface: Surface;
  /** Whether the command palette modal is open. */
  paletteOpen: boolean;
  /** Whether the create-corpus modal is open. */
  createModalOpen: boolean;
  /** Label of the in-flight operation, or `null` when idle. */
  busy: string | null;
  /** Last error / success notice, or `null`. */
  notice: Notice | null;
  /** The Assistant surface's rendered conversation. */
  assistantTranscript: TranscriptItem[];
  /** Whether an assistant turn is currently streaming. */
  assistantStreaming: boolean;
}

const initialState: AppState = {
  corpora: [],
  selectedCorpusId: null,
  searchResults: null,
  retrieveResults: null,
  exploreResult: null,
  searchQuery: '',
  retrieveQuery: '',
  checkedCorpusIds: [],
  confirmRequest: null,
  activeSurface: 'corpora',
  paletteOpen: false,
  createModalOpen: false,
  busy: null,
  notice: null,
  assistantTranscript: [],
  assistantStreaming: false,
};

/** The zustand store. State-only — mutate via `useAppStore.setState`. */
export const useAppStore = create<AppState>()(() => ({ ...initialState }));

/** The ticked corpora that still exist (ids of corpora gone elsewhere are ignored). */
export function checkedCorpusIds(
  state: Pick<AppState, 'corpora' | 'checkedCorpusIds'>,
): string[] {
  const present = new Set(state.corpora.map((c) => c.corpus_id));
  return state.checkedCorpusIds.filter((id) => present.has(id));
}

/** The currently selected corpus, or `undefined`. */
export function selectedCorpus(state: AppState): CorpusInfo | undefined {
  return state.corpora.find((c) => c.corpus_id === state.selectedCorpusId);
}

/** What the query surfaces show is about one corpus: it goes when the corpus does. */
const NO_RESULTS = {
  searchResults: null,
  retrieveResults: null,
  exploreResult: null,
  searchQuery: '',
  retrieveQuery: '',
} satisfies Partial<AppState>;

/** The patch that makes `corpusId` the selected corpus (`null`: none), without the results of another. */
export function selecting(corpusId: string | null): Partial<AppState> {
  return { selectedCorpusId: corpusId, ...NO_RESULTS };
}

/**
 * The patch for a new list of the corpora: a selected corpus that is not in it is
 * not selected any more. Not so for the first list, which may come after a selection.
 */
export function listing(corpora: CorpusInfo[], { isFirst = false } = {}) {
  return ({ selectedCorpusId }: AppState): Partial<AppState> => ({
    corpora,
    ...(!isFirst && selectedCorpusId && !corpora.some((c) => c.corpus_id === selectedCorpusId)
      ? selecting(null)
      : {}),
  });
}

/**
 * Build the dispatch / when-clause context from current state. Every
 * user-driven dispatch site (palette, hotkeys, surface forms, the e2e
 * bridge) passes this so that corpus-dependent commands resolve their
 * availability and their target consistently. The `origin` is `'user'` —
 * the assistant builds its own context with `assistantContext`.
 */
export function appContext(): Context {
  const { selectedCorpusId } = useAppStore.getState();
  return {
    ...(selectedCorpusId ? { corpusId: selectedCorpusId } : {}),
    origin: 'user',
  };
}

/**
 * The dispatch context for assistant-driven (AI tool-call) dispatches.
 * Identical to `appContext` but marked `origin: 'assistant'`, so `navTo`
 * keeps the user on the Assistant surface while the assistant operates the
 * app — navigating away would unmount the streaming chat mid-turn.
 */
export function assistantContext(): Context {
  return { ...appContext(), origin: 'assistant' };
}

/**
 * The `activeSurface` patch for a command whose result is shown on
 * `surface`. A user-driven dispatch navigates there; an assistant-driven
 * dispatch does not — it yields an empty patch, leaving the user on the
 * Assistant surface. Command handlers spread this into their success state
 * instead of setting `activeSurface` directly, so the "should we navigate"
 * policy lives here, in one place, rather than in every handler.
 */
export function navTo(surface: Surface, ctx: Context): Partial<AppState> {
  return ctx.origin === 'assistant' ? {} : { activeSurface: surface };
}
