# Phase 3 — Crowdsourced Live Position / Delay Reporting

## Goal
Collect rider-reported position and delay data, since no official live feed exists and physical trackers are explicitly ruled out (see `README.md`).

## Channels (Strategy pattern — both produce the same ping record, see `DATA_MODEL.md`)

### Primary: Telegram bot
- Built as an n8n workflow (`bot/telegram_bot_flow.json`), consistent with the rest of the automation stack.
- Interaction should default to quick-reply buttons where possible (station name → status) to get structured data with minimal free-text parsing burden — but must also accept free text (`raw_text` field) for riders who just type naturally, since forcing a rigid flow will suppress adoption among first-time users.
- Bot copy should be short, casual, and can include Nigerian Pidgin phrasing (per the crowdsourcing strategy already established) — this is a product decision, not just a technical one; do not default to formal English copy.
- On receiving a report, the workflow normalizes it into the ping record shape (`DATA_MODEL.md` §4) and appends a row to `data/pings/pings.csv` (or a Sheet feeding that CSV).
- Give something back immediately: bot should be able to reply with a simple stat (e.g. "3 people reported delays on this route today") — this is what makes people report a second time.

### Fallback: web form
- Embedded directly in the Phase 1 map (`reportWidget.js` integration point left there for this purpose) — a "Report a delay" button on a station popup, pre-filled with that station's ID.
- Same normalized ping shape, `channel: "web_form"`.
- Positioned as a fallback for people not on Telegram, not the primary funnel (per the earlier channel-fit analysis — high friction for cold outreach).

## Explicitly not doing
- No physical tracking hardware (AirTags, GPS units) placed on trains or rail property — ruled out for property/security reasons, see `README.md`. Do not implement or scaffold anything for this.
- No paid Twitter/X API integration as a required dependency.
- No requirement that a report include GPS coordinates — `gps_lat`/`gps_lng` are optional fields; a station-name + status report alone is a valid, complete ping.

## Definition of done
- Telegram bot is live, accepts both button-flow and free-text reports, and every report lands as a correctly-shaped row in `pings.csv`.
- The map's "Report a delay" button submits to the same `pings.csv` via the fallback web form path.
- Bot gives at least one piece of immediate value back to the reporter (a stat, an acknowledgment) — not a silent form-submit-and-nothing.
