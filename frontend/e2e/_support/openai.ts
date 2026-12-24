/**
 * Answer the assistant's model calls from a script, one step per call.
 *
 * The assistant calls OpenAI from the page (`/v1/responses`, streamed). `scriptOpenAI`
 * intercepts those calls and plays back `steps` in order: tool calls or a final text.
 * No real key and no network: the page is seeded with a made-up key.
 */
import type { Page } from '@playwright/test';

type ToolCall = { tool: string; args: unknown };

/** One tool call, several asked for at once, or a final text. */
export type ModelStep = ToolCall | ToolCall[] | { text: string };

/** What the page sent: the request bodies, in order. */
export interface ScriptedModel {
  readonly requests: readonly { tools?: { name: string }[] }[];
}

const FAKE_KEY = 'made up for the tests';

/** Must run before `page.goto`. */
export async function scriptOpenAI(page: Page, steps: readonly (ModelStep | readonly ToolCall[])[]): Promise<ScriptedModel> {
  const requests: { tools?: { name: string }[] }[] = [];
  // The pre-byok entry: the app adopts it as the OpenAI key and makes OpenAI the service.
  await page.addInitScript((key) => localStorage.setItem('app_ef.openai_api_key', key), FAKE_KEY);
  await page.route('https://api.openai.com/**', (route) => {
    const i = requests.length;
    requests.push(route.request().postDataJSON());
    const step = steps[i] ?? { text: '(the script is over)' };
    const middle =
      'text' in step
        ? [
            { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: `msg_${i}` } },
            { type: 'response.output_text.delta', item_id: `msg_${i}`, output_index: 0, delta: step.text },
            { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: `msg_${i}` } },
          ]
        : [step].flat().flatMap(({ tool, args }, n) => {
            const item = {
              type: 'function_call',
              id: `fc_${i}_${n}`,
              call_id: `call_${i}_${n}`,
              name: tool,
              status: 'completed',
            };
            return [
              { type: 'response.output_item.added', output_index: n, item: { ...item, arguments: '' } },
              { type: 'response.output_item.done', output_index: n, item: { ...item, arguments: JSON.stringify(args) } },
            ];
          });
    const events = [
      { type: 'response.created', response: { id: `resp_${i}`, created_at: 0, model: 'scripted' } },
      ...middle,
      { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
    ];
    return route.fulfill({
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
    });
  });
  return { requests };
}
