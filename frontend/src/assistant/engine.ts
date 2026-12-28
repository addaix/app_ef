/**
 * The assistant engine — the LLM agent loop that operates app_ef.
 *
 * This is the *AI tool-calling* consumer surface (acture's seventh dispatch
 * surface): app_ef's command registry is projected to Vercel AI SDK tool
 * definitions by `acture-ai-vercel`'s `toAITools`, the model calls those
 * tools, and each tool routes back through `registry.dispatch` — the same
 * path the command palette and keyboard shortcuts use. The model proposes;
 * the registry decides.
 *
 * The model call runs **in the browser** (group decision: browser-direct)
 * with the person's own key, for the service and model they chose in the AI
 * settings (`@addaix/byok`, see `@/api/aiSettings`): Anthropic, OpenAI or
 * Google. No app_ef server ever holds the key — the trade-off of the
 * browser-direct choice, fine for a no-users dev tool. A failure reaches the
 * transcript as byok's plain sentence, which never contains the key.
 *
 * This module owns the engine; it streams its results straight into the
 * zustand store (the same pattern as `commands/op.ts`'s `runOp`), so the
 * `AssistantSurface` component is pure presentation.
 */
import { err, type Registry } from 'acture';
import { stepCountIs, streamText } from 'ai';
import type { ModelMessage, Tool } from 'ai';
import { isModelCallError, type ServiceInfo } from '@addaix/byok';
import { toAITools, toToolNameMap } from 'acture-ai-vercel';
import { withLiveContext } from '@/commands/liveContext';
import { corpusSelected } from '@/commands/query';
import {
  assistantContext,
  useAppStore,
  type TranscriptItem,
} from '@/state/store';
import { adoptLegacyKey, aiSettings } from '@/api/aiSettings';

/** Max model⇄tool round-trips per turn — enough for retrieve-then-answer. */
const MAX_STEPS = 8;

/** The assistant's behaviour contract. The host owns this prompt — the
 *  `acture-ai-vercel` adapter never authors one (it only projects tools). */
const SYSTEM_PROMPT = `You are the app_ef assistant — an AI operator embedded in app_ef, a \
semantic-search application built on the "ef" framework.

You help the user work with **corpora**: collections of text documents indexed \
for semantic (meaning-based) search. You operate the app through tools:
- list, create, select and delete a corpus
- search a corpus (ranked semantic matches)
- explore a corpus (a 2-D clustered map)
- retrieve ranked context segments from a corpus

Guidelines:
- To answer a question about the *content* of a corpus, first call retrieve \
(or search) to pull relevant segments, then answer **grounded in what those \
tools returned** — quote or cite the segment text, and do not assert facts the \
corpus did not provide. If retrieval finds nothing relevant, say so.
- The query tools act on the *currently selected* corpus. If none is selected, \
list the corpora and ask the user which one to use (or create one) before searching.
- If the user wants to search content that is not indexed yet, offer to create \
a corpus from it.
- Confirm with the user before destructive actions such as deleting a corpus.
- Every tool result is { ok: true, value } or { ok: false, error }. On an \
error, explain it plainly and suggest a fix; do not retry blindly.
- Be concise.`;

// ── The key (browser-direct; byok keeps it in this browser) ─────────────────

/** Whether the chosen service has a key, so a call can be made (false when storage fails). */
export async function hasApiKey(): Promise<boolean> {
  await adoptLegacyKey();
  try {
    const settings = aiSettings();
    const values = await settings.values();
    return Boolean(await settings.revealKey(values['text.service']));
  } catch {
    return false;
  }
}

// ── Conversation (the model's memory — not rendered) ─────────────────────────

/** The running message history fed to the model. Distinct from the rendered
 *  transcript in the store: this carries tool-call/tool-result messages the
 *  model needs for context but the UI shows as compact chips. */
let conversation: ModelMessage[] = [];

/** Clear both the model's memory and the rendered transcript. */
export function newConversation(): void {
  conversation = [];
  useAppStore.setState({ assistantTranscript: [] });
}

// ── Tool projection ──────────────────────────────────────────────────────────

/**
 * The registry, for a model that may ask for several calls at once: they run one after
 * another, in the order asked, so "create a corpus, search it" means the same in one step
 * as in two. A query without a corpus is refused in words the model can act on.
 */
function oneAtATime(live: Registry): Registry {
  let last: Promise<unknown> = Promise.resolve();
  const dispatch: Registry['dispatch'] = async (...call) => {
    const before = last;
    let done = () => {};
    last = new Promise<void>((resolve) => (done = resolve));
    await before;
    try {
      const queried = live.get(call[0])?.when === corpusSelected;
      if (queried && !corpusSelected(assistantContext())) {
        return err('no_corpus', 'No corpus is selected: select or create one first.');
      }
      return await live.dispatch(...call);
    } finally {
      done();
    }
  };
  return { ...live, dispatch };
}

/**
 * Project the registry to Vercel AI SDK tools, and map each tool's name back
 * to its command id for display (`toAITools` writes `app.search.run` as
 * `app_search_run`, because OpenAI and Anthropic refuse a `.` in a name).
 *
 * `excludeFunctionWhen: false` keeps the search/explore/retrieve commands
 * (their `when` is a function): the model needs them, and a call without a
 * corpus comes back as an error it can read.
 *
 * The context goes in through the registry, not through `toAITools`' own
 * `context` option: with that one the projection also drops every command
 * whose `when` is false *now*, and the tools are fixed for the whole turn, so
 * a corpus created or selected in one step could not be searched in the next.
 * `assistantContext` marks the dispatch `origin: 'assistant'`, so a command's
 * `navTo` does not flip `activeSurface` away from the chat.
 */
function buildTools(): {
  tools: Record<string, Tool>;
  realId: (wireName: string) => string;
} {
  const live = oneAtATime(withLiveContext(assistantContext));
  const options = { excludeFunctionWhen: false };
  const ids = toToolNameMap(live, options);
  return {
    tools: toAITools(live, options),
    realId: (name) => ids[name] ?? name,
  };
}

// ── Transcript mutation (streams into the store) ─────────────────────────────

/** Append a transcript item; return its index for later in-place updates. */
function pushItem(item: TranscriptItem): number {
  const next = [...useAppStore.getState().assistantTranscript, item];
  useAppStore.setState({ assistantTranscript: next });
  return next.length - 1;
}

/** Append streamed text to the assistant item at `index`. */
function appendAssistantText(index: number, delta: string): void {
  const transcript = [...useAppStore.getState().assistantTranscript];
  const item = transcript[index];
  if (item?.kind === 'assistant') {
    transcript[index] = { ...item, text: item.text + delta };
    useAppStore.setState({ assistantTranscript: transcript });
  }
}

/** Resolve a tool item's status once its dispatch result arrives. */
function finishTool(callId: string, rawResult: unknown): void {
  const result = rawResult as {
    ok?: boolean;
    value?: unknown;
    error?: { message?: string };
  };
  const ok = result?.ok === true;
  useAppStore.setState((state) => ({
    assistantTranscript: state.assistantTranscript.map((item) =>
      item.kind === 'tool' && item.callId === callId
        ? { ...item, status: ok ? 'ok' : 'error', summary: summarize(result) }
        : item,
    ),
  }));
}

/** A short, human-readable summary of a dispatch result for the tool chip. */
function summarize(result: {
  ok?: boolean;
  value?: unknown;
  error?: { message?: string };
}): string {
  if (result?.ok !== true) return result?.error?.message ?? 'failed';
  const value = result.value;
  if (Array.isArray(value)) {
    return `${value.length} result${value.length === 1 ? '' : 's'}`;
  }
  if (typeof value === 'string') return value;
  return 'done';
}

/** Extract a readable message from a `fullStream` error part. */
function errorMessage(error: unknown): string {
  if (isModelCallError(error)) return error.message; // byok's sentence: never the key
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The assistant request failed.';
}

// ── The turn ─────────────────────────────────────────────────────────────────

/**
 * Run one assistant turn: send `userText` to the model, stream its reply and
 * tool calls into the store transcript, and fold the turn into the model's
 * memory so the next turn has context.
 *
 * Resolves when the turn (all model⇄tool steps) is complete. Never throws —
 * failures land in the transcript as an `error` item.
 */
export async function sendMessage(userText: string): Promise<void> {
  const text = userText.trim();
  if (!text || useAppStore.getState().assistantStreaming) return;

  pushItem({ kind: 'user', text });
  useAppStore.setState({ assistantStreaming: true });
  conversation.push({ role: 'user', content: text });

  // Kept for mapping a failure to byok's plain sentence (never the key).
  let chosen: { service: ServiceInfo; model: string } | undefined;
  let toPlain: ((error: unknown, service: ServiceInfo, o: { model: string }) => unknown) | undefined;
  const mapError = (error: unknown) =>
    chosen && toPlain ? toPlain(error, chosen.service, { model: chosen.model }) : error;
  let failed = false; // an error part was shown: the rejected response repeats it
  try {
    // byok/call carries the AI SDK drivers: loaded on the first turn, not at page load.
    const { resolveModel, toModelCallError } = await import('@addaix/byok/call');
    toPlain = toModelCallError;
    await adoptLegacyKey();
    const { languageModel, providerOptions, service, model } = await resolveModel(aiSettings());
    chosen = { service, model: model.id };
    const { tools, realId } = buildTools();
    const result = streamText({
      model: languageModel,
      providerOptions,
      system: SYSTEM_PROMPT,
      messages: conversation,
      tools,
      stopWhen: stepCountIs(MAX_STEPS),
      // the default logs the raw API error (its request and response) to the console
      onError: () => {},
    });

    // The index of the assistant text item currently being streamed, or -1
    // when none is open (a tool call closes the current text block).
    let assistantIndex = -1;
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        if (assistantIndex < 0) {
          assistantIndex = pushItem({ kind: 'assistant', text: '' });
        }
        appendAssistantText(assistantIndex, part.text);
      } else if (part.type === 'tool-call') {
        assistantIndex = -1;
        pushItem({
          kind: 'tool',
          callId: part.toolCallId,
          commandId: realId(part.toolName),
          args: part.input,
          status: 'running',
          summary: 'running…',
        });
      } else if (part.type === 'error') {
        failed = true;
        pushItem({ kind: 'error', text: errorMessage(mapError(part.error)) });
      } else if (part.type === 'tool-error') {
        finishTool(part.toolCallId, { ok: false, error: { message: errorMessage(part.error) } });
      } else if (part.type === 'tool-result') {
        finishTool(part.toolCallId, part.output);
      }
    }

    // Fold the assistant + tool messages this turn into the model's memory.
    const response = await result.response;
    conversation.push(...response.messages);
  } catch (error) {
    if (!failed) pushItem({ kind: 'error', text: errorMessage(mapError(error)) });
  } finally {
    useAppStore.setState({ assistantStreaming: false });
  }
}
