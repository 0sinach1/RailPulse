# Bots

- **Report bot** (`worker/`): the Phase 3 bot riders use to report trains.
- **Trial logger** (`trial_logger.py`): temporary, for the train captain trial. See below.

**Each needs its own bot from @BotFather.** Setting up the report bot on the trial bot's token stops the trial logger receiving messages.

# Report bot

Runs on Cloudflare's free plan and stores reports in a private Cloudflare D1 database. It uses no outside packages.

## Set up once

1. In @BotFather, create a new bot and keep its token private.
2. In the Cloudflare dashboard, create a Worker from this GitHub repo. Name it `railpulse` and leave the build settings as they are.
3. In the Worker's settings, add a variable of type **Secret** named `BOT_TOKEN` and paste the token.
4. Open `https://railpulse.<your-subdomain>.workers.dev/setup`. It should say "Ready" and name your bot.

Merging to `main` then updates the bot automatically. If you ever replace the token, open `/setup` again. Replacing it also changes the reporter codes, so `/delete` can no longer find reports made before the change.

## Tests

`node --test tests/report_bot.test.mjs` (Node 22.13 or newer).

# Train captain trial logger

`trial_logger.py` saves the live locations that trial riders share with a Telegram bot. It is a temporary trial tool, not the Phase 3 bot in `docs/PHASE3_CROWDSOURCE.md`. It needs Python 3.9+ and nothing else.

## Set up once

1. In Telegram, message **@BotFather**, send `/newbot`, and copy the token. Use a new bot just for this trial.
2. Never put the token in a file in this repo. The script asks for it, or reads `TELEGRAM_BOT_TOKEN`.

## Commands

| Command | What it does |
|---|---|
| `python bot/trial_logger.py collect` | Saves everything waiting, then stops. **Run at least once every 24 hours**: Telegram deletes older updates. |
| `python bot/trial_logger.py watch` | Keeps saving until you press Ctrl+C, reconnecting if the internet drops. Use it for the solo test. |
| `python bot/trial_logger.py report` | Shows coverage and station times for each ride. |
| `python bot/trial_logger.py delete` | Deletes raw locations and the captain list. Run it when the trial ends. |

## What captains send the bot

1. Once: `/join CODE`. The script prints the code. Nothing is saved from anyone who has not joined.
2. Each ride: the line and direction, then **Share My Live Location**, then `left` and `arrived` as they happen.
3. To quit: `/leave`. Everything they sent is deleted the next time the script runs.

The bot does not reply, so tell captains that silence is normal.

## Privacy

Data is kept in `~/railpulse-trial`, outside the repo. Captains are stored as C1, C2 and so on; `state.json` links those to Telegram user IDs until you run `delete`. `station_times.csv` has no names, labels or positions.
