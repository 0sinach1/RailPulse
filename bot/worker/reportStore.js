// reportStore.js — the only module that touches the reports database (Cloudflare D1).
// Reads and writes: the `pings` table, fields as in docs/DATA_MODEL.md section 4.
// Reporters are kept only as a code that changes daily, so reports from different days cannot be
// linked to one person without the bot's token.

import { keyedHash } from './keyedHash.js';

export const REPORTS_PER_HOUR = 6;
const REPEAT_MINUTES = 5;
const AGREEMENT_MINUTES = 30;
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

const minutesBefore = (date, minutes) => new Date(date.getTime() - minutes * 60 * 1000).toISOString();

function startOfLagosDay(date) {
  const day = new Date(date.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${day}T00:00:00Z`) - LAGOS_OFFSET_MS).toISOString();
}

export function createReportStore(db, key) {
  const reporterKey = (userId, isoTime) => keyedHash(key, `reporter:${isoTime.slice(0, 10)}:${userId}`);

  // A report, only if this user sent it.
  async function getOwn(pingId, userId) {
    const ping = await db.prepare('SELECT * FROM pings WHERE ping_id = ?').bind(pingId).first();
    return ping && ping.reporter_key === (await reporterKey(userId, ping.reported_at)) ? ping : null;
  }

  return {
    getOwn,

    async createTable() {
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS pings (
          ping_id TEXT PRIMARY KEY,
          route_id TEXT,
          direction TEXT,
          nearest_station_id TEXT NOT NULL,
          reported_status TEXT NOT NULL,
          delay_minutes_estimate INTEGER,
          reported_at TEXT NOT NULL,
          channel TEXT NOT NULL,
          raw_text TEXT,
          reporter_key TEXT NOT NULL
        )`),
        db.prepare('CREATE INDEX IF NOT EXISTS pings_by_time ON pings (reported_at)'),
      ]);
    },

    // Resolves to { ping } or { limited: true }. Repeating a report within a few minutes returns the
    // first one. Checking and saving are one statement, so fast double taps cannot slip through.
    async add(userId, report, now) {
      const reportedAt = now.toISOString();
      const reporter = await reporterKey(userId, reportedAt);
      const pingId = crypto.randomUUID();
      const same = 'reporter_key = ? AND nearest_station_id = ? AND reported_status = ? AND route_id IS ? AND direction IS ? AND reported_at > ?';
      const sameValues = [reporter, report.stationId, report.status, report.routeId, report.direction, minutesBefore(now, REPEAT_MINUTES)];
      const result = await db.prepare(`INSERT INTO pings
          (ping_id, route_id, direction, nearest_station_id, reported_status, delay_minutes_estimate, reported_at, channel, raw_text, reporter_key)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM pings WHERE ${same})
          AND (SELECT COUNT(*) FROM pings WHERE reporter_key = ? AND reported_at > ?) < ?`)
        .bind(
          pingId, report.routeId, report.direction, report.stationId, report.status, report.delayMinutes ?? null, reportedAt, report.channel, report.rawText ?? null, reporter,
          ...sameValues, reporter, minutesBefore(now, 60), REPORTS_PER_HOUR
        ).run();
      const ping = result.meta.changes > 0
        ? await getOwn(pingId, userId)
        : await db.prepare(`SELECT * FROM pings WHERE ${same} ORDER BY reported_at DESC`).bind(...sameValues).first();
      return ping ? { ping } : { limited: true };
    },

    async setDelay(pingId, userId, minutes) {
      if (!(await getOwn(pingId, userId))) return null;
      await db.prepare('UPDATE pings SET delay_minutes_estimate = ? WHERE ping_id = ?').bind(minutes, pingId).run();
      return getOwn(pingId, userId);
    },

    async setDirection(pingId, userId, routeId, direction) {
      if (!(await getOwn(pingId, userId))) return null;
      await db.prepare('UPDATE pings SET route_id = ?, direction = ? WHERE ping_id = ?').bind(routeId, direction, pingId).run();
      return getOwn(pingId, userId);
    },

    async remove(pingId, userId) {
      if (!(await getOwn(pingId, userId))) return false;
      await db.prepare('DELETE FROM pings WHERE ping_id = ?').bind(pingId).run();
      return true;
    },

    async removeAll(userId) {
      const { results: days } = await db.prepare('SELECT DISTINCT substr(reported_at, 1, 10) AS day FROM pings').all();
      let removed = 0;
      for (const { day } of days) {
        const result = await db.prepare('DELETE FROM pings WHERE reporter_key = ?').bind(await reporterKey(userId, day)).run();
        removed += result.meta.changes;
      }
      return removed;
    },

    // Counts to send back: reports today at the station or on its line, and how many different
    // people recently reported the same thing.
    async summary(ping, now) {
      const today = startOfLagosDay(now);
      const scope = ping.route_id ? ['route_id', ping.route_id] : ['nearest_station_id', ping.nearest_station_id];
      const { reports } = await db.prepare(`SELECT COUNT(*) AS reports FROM pings WHERE ${scope[0]} = ? AND reported_at >= ?`).bind(scope[1], today).first();
      const { people } = await db.prepare(`SELECT COUNT(DISTINCT reporter_key) AS people FROM pings
        WHERE nearest_station_id = ? AND reported_status = ? AND route_id IS ? AND direction IS ? AND reported_at > ?`)
        .bind(ping.nearest_station_id, ping.reported_status, ping.route_id, ping.direction, minutesBefore(now, AGREEMENT_MINUTES)).first();
      return { reports, people };
    },
  };
}
