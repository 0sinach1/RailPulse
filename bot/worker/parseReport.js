// parseReport.js — reads a report typed in English or Pidgin, such as "train don reach Idu".
// Anything unclear comes back as null so the bot asks with buttons instead of guessing.
// Reads: nothing. Writes: nothing.

import { directionBetween } from './network.js';

const STATION_PATTERNS = {
  'kukwaba-2': 'kukwaba (?:2|ii|two)',
  'kukwaba-1': 'kukwaba (?:1|i|one)',
  'abuja-metro': '(?:abuja )?metro(?: station)?|transport cent(?:re|er)',
  stadium: 'stadium',
  wupa: 'wupa',
  idu: 'idu',
  bassanjiwa: 'bassanjiwa',
  airport: 'airport',
  gwagwa: 'gwagwa',
  'dei-dei': 'dei ?dei',
  kagini: 'kagini',
  gbazango: 'gbazango',
};

const NOT = "(?:not|never|no|hasnt|havent|isnt|didnt|has not|have not)(?: yet| even| dey| don| been| be)*";

const STATUS_PATTERNS = {
  waiting_no_train: /\b(?:no train|waiting|dey wait)\b/,
  delayed: /\b(?:delay|delayed|delaying|late)\b/,
  on_time: /\bon time\b/,
  left: /\b(?:left|departed|don (?:leave|comot|go|move))\b/,
  arrived: /\b(?:arrived|don (?:reach|come|land|arrive)|just (?:reach|reached|came))\b/,
  boarded: /\b(?:boarded|on board|don enter|(?:inside|entered|in) (?:the |d )?train)\b/,
};
// "Hasn't arrived" means still waiting; replaced first so it is not also read as "arrived".
const NOT_ARRIVED = new RegExp(`\\b${NOT} (?:come|came|reach|reached|arrive|arrived|show|seen?)\\b`, 'g');
// "No delay" or "not on time" says something, but not reliably which status.
const UNCLEAR = new RegExp(`\\b${NOT} (?:delay|delayed|late|on time|left|leave|boarded|enter)\\b`);

function findStations(text) {
  const found = [];
  Object.entries(STATION_PATTERNS).forEach(([id, pattern]) => {
    for (const match of text.matchAll(new RegExp(`\\b(to |towards |going |go )?(?:the )?(?:${pattern})\\b`, 'g'))) {
      found.push({ id, isDestination: Boolean(match[1]) });
    }
  });
  return found;
}

function findStatus(typed) {
  const text = typed.replace(NOT_ARRIVED, 'no train');
  if (UNCLEAR.test(text)) return null;
  const found = Object.keys(STATUS_PATTERNS).filter((status) => STATUS_PATTERNS[status].test(text));
  if (found.length === 1) return found[0];
  // "Train late, I still dey wait" is one story: the delay.
  if (found.length === 2 && found.includes('delayed') && found.includes('waiting_no_train')) return 'delayed';
  return null;
}

// Only a number the reporter gave with a unit; never inferred.
function findDelayMinutes(text) {
  const match = text.match(/\b(\d{1,3}) ?(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/);
  if (!match) return null;
  const minutes = Number(match[1]) * (match[2].startsWith('h') ? 60 : 1);
  return minutes > 0 && minutes <= 600 ? minutes : null;
}

// { stationId, status, routeId, direction, delayMinutes }, each null when not clearly stated.
export function parseReport(rawText) {
  const text = rawText.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9?]+/g, ' ').trim();
  const mentions = findStations(text);
  const places = [...new Set(mentions.filter((mention) => !mention.isDestination).map((mention) => mention.id))];
  const destinations = [...new Set(mentions.filter((mention) => mention.isDestination).map((mention) => mention.id))];

  const stationId = places.length === 1 ? places[0] : null;
  const towards = stationId && destinations.length === 1 ? directionBetween(stationId, destinations[0]) : null;
  // A question such as "has the train left Idu?" is not a report.
  const status = text.includes('?') ? null : findStatus(text);
  return {
    stationId,
    status,
    routeId: towards?.routeId ?? null,
    direction: towards?.direction ?? null,
    delayMinutes: status === 'delayed' ? findDelayMinutes(text) : null,
  };
}
