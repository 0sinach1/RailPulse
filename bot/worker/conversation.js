// conversation.js — what the bot says and which buttons it shows.
// Reads: a Telegram update. Writes: reports, via the store it is given.
// Returns Telegram calls to make, [{ method, payload }], instead of making them, so it can be tested offline.
// Each button carries the choices so far, so half-finished reports are never stored.

import { stations, getStation, stationName, lineName, directionsAt, nearestStation } from './network.js';
import { parseReport } from './parseReport.js';
import { REPORTS_PER_HOUR } from './reportStore.js';

export const COMMANDS = [
  { command: 'report', description: 'Report a train' },
  { command: 'help', description: 'How this bot works' },
  { command: 'delete', description: 'Delete all my reports' },
];

const STATUS_LABELS = {
  arrived: 'Train don reach',
  left: 'Train don leave',
  waiting_no_train: 'I dey wait, no train',
  delayed: 'Train dey delay',
  on_time: 'Train dey on time',
  boarded: 'I don enter train',
};
const DELAY_CHOICES = [[10, '10 min'], [20, '20 min'], [30, '30 min'], [60, '1 hour']];
const MAX_RAW_TEXT = 500;

const HELP = `How far! I be RailPulse bot. Tell me wetin dey happen for your station, make other riders know.

Tap /report, or just type am, like:
"Train don reach Idu"
"Train to Airport dey delay 20 mins for Wupa"

Wetin I dey save: the station, direction, wetin happen, the time, and the message if you type am. I no dey save your name, your number or your exact location. Send /delete to remove all your reports.

RailPulse no be official railway service. Na riders dey report.`;

const button = (text, data) => ({ text, callback_data: data });

function inRows(buttons, perRow) {
  const rows = [];
  for (let index = 0; index < buttons.length; index += perRow) rows.push(buttons.slice(index, index + perRow));
  return rows;
}

function askStation(intro = '') {
  return {
    text: `${intro}Which station you dey?`,
    buttons: inRows(stations.map((station) => button(stationName(station.id), `s|${station.id}`)), 2),
  };
}

function askDirection(stationId, intro = '') {
  const options = directionsAt(stationId).map((option) => button(option.label, `d|${stationId}|${option.code}`));
  return {
    text: `${intro}${stationName(stationId)}. Which train?`,
    buttons: [...inRows(options, 2), [button('I no sure', `d|${stationId}|-`)], [button('« Change station', 'n')]],
  };
}

function askStatus(stationId, code) {
  const option = directionsAt(stationId).find((candidate) => candidate.code === code);
  const choices = Object.entries(STATUS_LABELS).map(([status, label]) => button(label, `r|${stationId}|${option?.code ?? '-'}|${status}`));
  return {
    text: `${stationName(stationId)}${option ? ` (${option.label})` : ''}. Wetin dey happen?`,
    buttons: [...inRows(choices, 2), [button('« Back', `s|${stationId}`)]],
  };
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

function describe(ping) {
  const option = directionsAt(ping.nearest_station_id).find((candidate) => candidate.routeId === ping.route_id && candidate.direction === ping.direction);
  const delay = ping.delay_minutes_estimate === null ? '' : `, about ${ping.delay_minutes_estimate} min`;
  return `${stationName(ping.nearest_station_id)}${option ? ` (${option.label})` : ''}: ${STATUS_LABELS[ping.reported_status]}${delay}`;
}

// The thank-you, today's counts, and buttons for whatever is still missing.
async function savedReply(ping, store, now, askForDirection) {
  const { reports, people } = await store.summary(ping, now);
  const place = ping.route_id ? `on the ${lineName(ping.route_id)}` : `at ${stationName(ping.nearest_station_id)}`;
  const agreement = people > 1 ? `${people} people don report this same thing in the last 30 minutes.` : 'You be the first to report this one in the last 30 minutes.';
  const lines = [`✅ I don save am. ${describe(ping)}`, '', agreement, `${plural(reports, 'report', 'reports')} ${place} today, including yours.`];

  const buttons = [];
  if (askForDirection && ping.direction === null) {
    lines.push('', 'Which train be that?');
    buttons.push(...inRows(directionsAt(ping.nearest_station_id).map((option) => button(option.label, `w|${ping.ping_id}|${option.code}`)), 2));
  } else if (ping.reported_status === 'delayed' && ping.delay_minutes_estimate === null) {
    lines.push('', 'How long e don delay? Skip am if you no sure.');
    buttons.push(DELAY_CHOICES.map(([minutes, label]) => button(label, `m|${ping.ping_id}|${minutes}`)));
  }
  buttons.push([button('Undo', `u|${ping.ping_id}`), button('New report', 'n')]);
  return { text: lines.join('\n'), buttons };
}

async function save(userId, report, store, now, askForDirection) {
  const result = await store.add(userId, { ...report, channel: 'telegram' }, now);
  if (result.limited) return { text: `You don send ${REPORTS_PER_HOUR} reports this hour, thank you! Try again later.` };
  return savedReply(result.ping, store, now, askForDirection);
}

async function answerText(message, store, now) {
  const text = message.text.trim();
  const command = text.match(/^\/(\w+)/)?.[1].toLowerCase();
  if (command === 'report') return askStation();
  if (command === 'delete') {
    const removed = await store.removeAll(message.from.id);
    return { text: removed > 0 ? `Done. I don delete ${plural(removed, 'report', 'reports')}.` : 'You no get any report for here.' };
  }
  if (command) return { text: HELP, buttons: [[button('Report a train', 'n')]] };

  const parsed = parseReport(text);
  if (!parsed.stationId) return askStation('I never save anything. ');
  if (!parsed.status) return askDirection(parsed.stationId, 'I never save anything. ');
  // With one line at the station the route is certain even when the direction is not.
  const lineIds = getStation(parsed.stationId).line_ids;
  const routeId = parsed.routeId ?? (lineIds.length === 1 ? lineIds[0] : null);
  return save(message.from.id, { ...parsed, routeId, rawText: text.slice(0, MAX_RAW_TEXT) }, store, now, true);
}

const GONE = { text: 'I no see that report again. E don delete.', buttons: [[button('New report', 'n')]] };

async function answerButton(data, userId, store, now) {
  const [action, id, code, status] = data.split('|');
  if (action === 'n') return askStation();

  if (['s', 'd', 'r'].includes(action)) {
    if (!getStation(id)) return askStation();
    if (action === 's') return askDirection(id);
    if (action === 'd') return askStatus(id, code);
    if (!STATUS_LABELS[status]) return askStatus(id, code);
    const option = directionsAt(id).find((candidate) => candidate.code === code);
    const lineIds = getStation(id).line_ids;
    const routeId = option?.routeId ?? (lineIds.length === 1 ? lineIds[0] : null);
    return save(userId, { stationId: id, status, routeId, direction: option?.direction ?? null }, store, now, false);
  }

  if (action === 'u') return (await store.remove(id, userId)) ? { text: 'Done. I don remove am.', buttons: [[button('New report', 'n')]] } : GONE;
  if (action === 'm' && DELAY_CHOICES.some(([minutes]) => String(minutes) === code)) {
    const ping = await store.setDelay(id, userId, Number(code));
    return ping ? savedReply(ping, store, now, false) : GONE;
  }
  if (action === 'w') {
    const own = await store.getOwn(id, userId);
    const option = own && directionsAt(own.nearest_station_id).find((candidate) => candidate.code === code);
    const ping = option && (await store.setDirection(id, userId, option.routeId, option.direction));
    return ping ? savedReply(ping, store, now, false) : GONE;
  }
  return askStation();
}

function toPayload(reply, target) {
  return { ...target, text: reply.text, ...(reply.buttons ? { reply_markup: { inline_keyboard: reply.buttons } } : {}) };
}

export async function handleUpdate(update, store, now) {
  const { message, callback_query: press } = update;

  if (press) {
    const calls = [{ method: 'answerCallbackQuery', payload: { callback_query_id: press.id } }];
    if (press.message?.chat.type !== 'private' || !press.data) return calls;
    const reply = await answerButton(press.data, press.from.id, store, now);
    calls.push({ method: 'editMessageText', payload: toPayload(reply, { chat_id: press.message.chat.id, message_id: press.message.message_id }) });
    return calls;
  }

  if (message?.chat.type !== 'private') return [];
  let reply;
  if (message.text) {
    reply = await answerText(message, store, now);
  } else if (message.location) {
    // Used once to find the station; the position itself is never stored.
    const near = nearestStation(message.location.latitude, message.location.longitude);
    reply = near ? askDirection(near, 'You dey near ') : askStation('I no see any station near you. ');
  } else {
    reply = askStation('I only sabi read text. ');
  }
  return [{ method: 'sendMessage', payload: toPayload(reply, { chat_id: message.chat.id }) }];
}
