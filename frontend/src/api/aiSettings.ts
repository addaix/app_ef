/**
 * The AI settings of app_ef: which service and model the assistant uses, and
 * the person's key for each service, kept by `@addaix/byok` in this browser.
 *
 * One store, made once and shared by the assistant engine (the chat model) and
 * the API client (the OpenAI key sent on `createCorpus`, see `openaiKey.ts`).
 * Keys never enter app_ef's own state, a log or an error message.
 *
 * Before byok, app_ef kept one OpenAI key under its own `localStorage` entry.
 * `adoptLegacyKey` moves it into the store once, keeps OpenAI as the service when
 * nothing else was chosen, and removes the old entry, so a person who had set a key
 * keeps using it.
 */
import { adoptKeys, createByokStore, type ByokStore } from '@addaix/byok';
import { OPENAI_KEY_STORAGE } from './openaiKey';

/** The byok namespace: app_ef's own settings and keys, apart from other apps on the site. */
export const AI_NAMESPACE = 'app_ef';

/** The AI settings store (made on first use). */
let store: ByokStore | undefined;
export function aiSettings(): ByokStore {
  store ??= createByokStore({ namespace: AI_NAMESPACE });
  return store;
}

let adopted: Promise<void> | undefined;

/**
 * Move the pre-byok OpenAI key into the store, once; a key already in the store wins.
 * Never rejects: when the move fails (storage refusing writes), the old entry stays, the
 * app goes on without it, and the next call tries again.
 */
export function adoptLegacyKey(): Promise<void> {
  adopted ??= (async () => {
    const legacy = localStorage.getItem(OPENAI_KEY_STORAGE);
    if (!legacy) return;
    const settings = aiSettings();
    const moved = await adoptKeys({
      from: async (service) => (service === 'openai' ? legacy : undefined),
      into: settings,
      services: ['openai'],
    });
    // The old assistant only spoke to OpenAI: keep it so unless a choice was made since.
    if (moved.length && !(await settings.hasSavedChoice())) {
      await settings.save({ 'text.service': 'openai' });
    }
    // the old entry goes only once the store holds a key for OpenAI (adopted, or newer)
    if (await settings.revealKey('openai')) localStorage.removeItem(OPENAI_KEY_STORAGE);
  })().catch(() => {
    adopted = undefined; // try again next time
  });
  return adopted;
}

/** The person's OpenAI key, or undefined when none is set (the embedder needs OpenAI). */
export async function openAIKey(): Promise<string | undefined> {
  await adoptLegacyKey();
  try {
    return (await aiSettings().revealKey('openai')) || undefined;
  } catch {
    return undefined; // storage unreadable: a corpus is still made, with the keyless embedder
  }
}
