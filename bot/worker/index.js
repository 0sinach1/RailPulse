// index.js — web entry point of the report bot, a Cloudflare Worker.
// Reads: Telegram updates on POST /telegram, the BOT_TOKEN secret. Writes: reports, via reportStore.js.
// GET /setup creates the table and connects Telegram. It only ever repeats the same steps, so it is
// harmless if anyone else opens it.

import { handleUpdate, COMMANDS } from './conversation.js';
import { createReportStore } from './reportStore.js';
import { keyedHash } from './keyedHash.js';

async function callTelegram(env, method, payload) {
  // Errors are rebuilt here because the request URL contains the token and must not reach the logs.
  let result;
  try {
    const response = await fetch(`${env.TELEGRAM_API ?? 'https://api.telegram.org'}/bot${env.BOT_TOKEN.trim()}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    result = await response.json();
  } catch {
    throw new Error(`Telegram ${method}: could not connect`);
  }
  if (!result.ok) throw new Error(`Telegram ${method}: ${result.description}`);
  return result.result;
}

function webhookSecret(env) {
  return keyedHash(env.BOT_TOKEN.trim(), 'webhook');
}

async function setUp(request, env) {
  if (!env.DB) return new Response('Database missing: check d1_databases in wrangler.jsonc.', { status: 500 });
  await createReportStore(env.DB, '').createTable();
  if (!env.BOT_TOKEN) return new Response('Database ready. Now add the BOT_TOKEN secret, then open this page again.', { status: 503 });
  try {
    const bot = await callTelegram(env, 'getMe', {});
    await callTelegram(env, 'setMyCommands', { commands: COMMANDS });
    await callTelegram(env, 'setWebhook', {
      url: `${new URL(request.url).origin}/telegram`,
      secret_token: await webhookSecret(env),
      allowed_updates: ['message', 'callback_query'],
    });
    return new Response(`Ready. Open Telegram and send /start to @${bot.username}`);
  } catch (error) {
    return new Response(`Not connected. ${error.message}. Check that BOT_TOKEN was pasted correctly.`, { status: 502 });
  }
}

async function receiveUpdate(request, env) {
  if (!env.BOT_TOKEN || request.headers.get('x-telegram-bot-api-secret-token') !== (await webhookSecret(env))) {
    return new Response('Forbidden', { status: 403 });
  }
  const update = await request.json();
  const store = createReportStore(env.DB, env.BOT_TOKEN.trim());
  let calls;
  try {
    calls = await handleUpdate(update, store, new Date());
  } catch (error) {
    console.error('Update failed:', error.message);
    const chatId = (update.message ?? update.callback_query?.message)?.chat?.id;
    calls = chatId ? [{ method: 'sendMessage', payload: { chat_id: chatId, text: 'Sorry, something spoil for my side. I no save am. Abeg try again.' } }] : [];
  }
  for (const { method, payload } of calls) {
    // One failed reply must not stop the rest, or make Telegram resend an update already handled.
    await callTelegram(env, method, payload).catch((error) => console.error(error.message));
  }
  return new Response('ok');
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/telegram' && request.method === 'POST') return receiveUpdate(request, env);
    if (pathname === '/setup' && request.method === 'GET') return setUp(request, env);
    return new Response('Not found', { status: 404 });
  },
};
