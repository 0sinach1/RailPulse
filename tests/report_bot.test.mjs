// report_bot.test.mjs — tests for the report bot's text reading, button flow, limits and privacy.
// Reads: bot/worker, data/stations.json. Writes: nothing; the database is in memory.
// Run with: node --test tests/report_bot.test.mjs   (Node 22.13 or newer)

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { parseReport } from '../bot/worker/parseReport.js';
import { createReportStore, REPORTS_PER_HOUR } from '../bot/worker/reportStore.js';
import { handleUpdate } from '../bot/worker/conversation.js';
import { stations, directionsAt } from '../bot/worker/network.js';
import worker from '../bot/worker/index.js';

const NOW = new Date('2026-12-28T07:20:00Z');
const later = (minutes) => new Date(NOW.getTime() + minutes * 60000);

// The parts of Cloudflare's D1 interface that reportStore uses, on Node's own SQLite.
function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  const statement = (sql, values = []) => ({
    bind: (...bound) => statement(sql, bound),
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
  });
  return { sqlite, prepare: statement, batch: async (statements) => { for (const item of statements) await item.run(); } };
}

async function setUp() {
  const db = fakeD1();
  const store = createReportStore(db, 'test-key');
  await store.createTable();
  const send = async (update, now = NOW) => (await handleUpdate(update, store, now)).at(-1)?.payload;
  return {
    db,
    rows: () => db.sqlite.prepare('SELECT * FROM pings ORDER BY reported_at').all(),
    type: (text, user = 1, now = NOW) => send({ message: { chat: { id: user, type: 'private' }, from: { id: user }, text } }, now),
    press: (data, user = 1, now = NOW) => send({ callback_query: { id: 'q', from: { id: user }, data, message: { message_id: 5, chat: { id: user, type: 'private' } } } }, now),
    send,
  };
}

const dataOf = (payload) => (payload.reply_markup?.inline_keyboard ?? []).flat().map((item) => item.callback_data);

test('reads clear reports in English and Pidgin', () => {
  const cases = [
    ['Train don reach Idu', 'idu', 'arrived', null, null],
    ['the train has arrived at the airport', 'airport', 'arrived', null, null],
    ['Train to Airport dey delay 20 mins for Wupa', 'wupa', 'delayed', 'outbound', 20],
    ['I dey Dei-Dei, no train', 'dei-dei', 'waiting_no_train', null, null],
    ["Train hasn't arrived at Kukwaba II", 'kukwaba-2', 'waiting_no_train', null, null],
    ['Train never don reach Idu', 'idu', 'waiting_no_train', null, null],
    ['train never reach stadium', 'stadium', 'waiting_no_train', null, null],
    ['Train late, still waiting at kukwaba 1, 1 hour', 'kukwaba-1', 'delayed', null, 60],
    ['Train left Gbazango going to Idu', 'gbazango', 'left', 'inbound', null],
    ['I don enter train for Kagini', 'kagini', 'boarded', null, null],
    ['Idu train on time', 'idu', 'on_time', null, null],
  ];
  cases.forEach(([text, stationId, status, direction, delayMinutes]) => {
    const parsed = parseReport(text);
    assert.deepEqual([parsed.stationId, parsed.status, parsed.direction, parsed.delayMinutes], [stationId, status, direction, delayMinutes], text);
  });
});

test('does not guess when a message is unclear', () => {
  assert.equal(parseReport('Kukwaba train don reach').stationId, null);
  assert.equal(parseReport('train left Idu or Wupa').stationId, null);
  assert.equal(parseReport('Train to Airport late').stationId, null);
  ['Has the train left Idu?', 'no delay at Idu', 'train not on time at Idu', 'train arrived Idu and left', 'Idu', 'Individual'].forEach((text) => {
    assert.equal(parseReport(text).status, null, text);
  });
  assert.equal(parseReport('train late at Idu, bus 20').delayMinutes, null);
});

test('buttons lead from start to a saved report', async () => {
  const bot = await setUp();
  assert.ok(dataOf(await bot.type('/start')).includes('n'));
  assert.equal(dataOf(await bot.press('n')).length, 12);
  assert.ok(dataOf(await bot.press('s|idu')).includes('d|idu|bo'));
  assert.ok(dataOf(await bot.press('d|idu|bo')).includes('r|idu|bo|delayed'));
  assert.equal(bot.rows().length, 0);

  const saved = await bot.press('r|idu|bo|delayed');
  assert.match(saved.text, /Idu \(To Gbazango\)/);
  assert.match(saved.text, /1 report on the Blue Line today/);
  await bot.press(dataOf(saved).find((data) => data.startsWith('m|') && data.endsWith('|20')));
  const [row] = bot.rows();
  assert.deepEqual([row.route_id, row.direction, row.reported_status, row.delay_minutes_estimate, row.channel], ['blue-line', 'outbound', 'delayed', 20, 'telegram']);
});

test('every button fits Telegram\'s 64-byte limit and works at every station', async () => {
  const bot = await setUp();
  let user = 100;
  for (const station of stations) {
    for (const code of [...directionsAt(station.id).map((option) => option.code), '-']) {
      const choices = dataOf(await bot.press(`d|${station.id}|${code}`)).filter((data) => data.startsWith('r|'));
      assert.equal(choices.length, 6);
      for (const choice of choices) {
        const reply = await bot.press(choice, (user += 1));
        [choice, ...dataOf(reply)].forEach((data) => assert.ok(Buffer.byteLength(data) <= 64, data));
        assert.match(reply.text, /I don save am/);
      }
    }
  }
});

test('a typed report is saved with its text, then asks only for the direction', async () => {
  const bot = await setUp();
  const saved = await bot.type('Train don reach Wupa');
  assert.deepEqual([bot.rows()[0].route_id, bot.rows()[0].direction, bot.rows()[0].raw_text], ['yellow-line', null, 'Train don reach Wupa']);
  await bot.press(dataOf(saved).find((data) => data.startsWith('w|') && data.endsWith('|yi')));
  assert.equal(bot.rows()[0].direction, 'inbound');
  assert.equal(bot.rows().length, 1);
});

test('double taps save once, and each person has an hourly limit', async () => {
  const bot = await setUp();
  await Promise.all([bot.press('r|idu|yo|arrived'), bot.press('r|idu|yo|arrived')]);
  assert.equal(bot.rows().length, 1);
  for (const station of stations.slice(0, 9)) await bot.press(`r|${station.id}|-|arrived`);
  assert.equal(bot.rows().length, REPORTS_PER_HOUR);
  assert.match((await bot.press('r|kagini|-|left')).text, /Try again later/);
  assert.match((await bot.press('r|kagini|-|left', 2)).text, /I don save am/);
  assert.match((await bot.press('r|kagini|-|left', 1, later(61))).text, /I don save am/);
});

test('counts different people, not repeated reports, as agreement', async () => {
  const bot = await setUp();
  await bot.press('r|idu|yo|delayed');
  assert.match((await bot.press('r|idu|yo|delayed', 1, later(10))).text, /You be the first/);
  assert.match((await bot.press('r|idu|yo|delayed', 2, later(12))).text, /2 people/);
});

test('people can change or delete only their own reports', async () => {
  const bot = await setUp();
  const mine = dataOf(await bot.press('r|idu|yo|delayed')).find((data) => data.startsWith('u|'));
  await bot.press(mine, 2);
  await bot.press(mine.replace('u|', 'm|') + '|30', 2);
  assert.equal(bot.rows()[0].delay_minutes_estimate, null);
  await bot.press('r|wupa|yo|left', 1, later(24 * 60));
  await bot.press('r|wupa|yo|left', 2);
  assert.match((await bot.type('/delete')).text, /2 reports/);
  assert.equal(bot.rows().length, 1);
});

test('stores no Telegram id or position, and reporter codes change daily', async () => {
  const bot = await setUp();
  const reply = await bot.send({ message: { chat: { id: 987654321, type: 'private' }, from: { id: 987654321, first_name: 'Ada' }, location: { latitude: 9.0465, longitude: 7.343 } } });
  assert.match(reply.text, /You dey near Idu/);
  assert.equal(bot.rows().length, 0);
  await bot.press('r|idu|yo|left', 987654321);
  await bot.press('r|idu|yo|left', 987654321, later(24 * 60));
  assert.doesNotMatch(JSON.stringify(bot.rows()), /987654321|Ada|9\.046/);
  assert.notEqual(bot.rows()[0].reporter_key, bot.rows()[1].reporter_key);
});

test('ignores groups, and handles photos and broken buttons', async () => {
  const bot = await setUp();
  assert.equal(await bot.send({ message: { chat: { id: 1, type: 'group' }, from: { id: 1 }, text: 'Train don reach Idu' } }), undefined);
  assert.ok(dataOf(await bot.send({ message: { chat: { id: 1, type: 'private' }, from: { id: 1 }, photo: [] } })).length);
  for (const data of ['x', 's|nowhere', 'r|idu|zz|nonsense', 'm|none|20', 'w|none|yo', 'w|none', 'u|none']) assert.ok((await bot.press(data)).text, data);
  assert.equal(bot.rows().length, 0);
});

test('rejects updates that did not come from Telegram', async () => {
  const post = (headers) => worker.fetch(new Request('https://bot.example/telegram', { method: 'POST', headers, body: '{}' }), { BOT_TOKEN: 'secret', DB: fakeD1() });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ 'x-telegram-bot-api-secret-token': 'wrong' })).status, 403);
  assert.equal((await worker.fetch(new Request('https://bot.example/'), {})).status, 404);
});
