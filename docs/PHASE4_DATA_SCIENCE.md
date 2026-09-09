# Phase 4 — Delay Analysis & Prediction

## Goal
Turn the joined scheduled-vs-actual dataset (`DATA_MODEL.md` §5) into reliability insights and, once there's enough data, a simple delay prediction model.

## Data preparation
- Join `data/gtfs/stop_times.txt` (scheduled) against `data/pings/pings.csv` (actual) on route + nearest station + closest timestamp within a reasonable window (e.g. ±60 min of scheduled time — configurable, document whatever value is chosen).
- Unmatched trip-station pairs (no ping within the window) are **excluded**, never imputed. A missing report is missing data, not "on time" or any other assumed value.
- Output: the delay analysis table defined in `DATA_MODEL.md` §5, one row per matched trip-station-ping.

## Sample-size-gated analysis (do not skip this gate)
Per the plan established for this project, analysis depth must match data volume — do not run a regression on a handful of points just because the code can technically do it.

| Trips logged (matched pairs) | What to run |
|---|---|
| < 50 | Do not publish delay statistics yet. Only descriptive counts (how many reports collected, which routes/times are covered) — insufficient for even basic averages. |
| 50–100 | Descriptive stats only: mean/median delay per route, mean delay by rough time-of-day bucket (morning/midday/evening). State the n alongside every number (`CODING_STANDARDS.md`). |
| ~100 | **First checkpoint** (per project plan) — produce the delay-by-hour chart (`analysis/delay_eda.py`) regardless of how long it took to reach 100. This is a go/no-go check on whether the crowdsourcing channel is working, not just a modeling milestone. |
| 200–300, spanning 8+ weeks | Simple regression: `delay_minutes ~ day_of_week + hour_of_day + route_id`. Report coefficients with confidence intervals, not just point estimates. |
| 300+, spanning a disruption event | Add a disruption-period indicator variable to the model to capture regime shifts (e.g. before/after a derailment or election-period schedule change) — this is the most compelling version of the analysis per the project's stated goals. |

## Scripts

### `analysis/delay_eda.py`
- Loads the delay analysis table.
- Produces: mean/median delay by route, delay distribution by hour-of-day, a simple bar/box chart.
- Must print the sample size prominently at the top of any output — no chart or stat ships without its n visible.

### `analysis/delay_model.py`
- Only runs the regression tier if the sample-size gate above is met — check row count first and exit with a clear message ("not enough data yet: N/100 trips logged") rather than fitting a model on too little data.
- Uses scikit-learn or statsmodels (statsmodels preferred if confidence intervals/interpretability matter more than raw predictive performance, which they do here).
- Model output includes: coefficients, confidence intervals, R² (or equivalent), and the exact date range + trip count the model was trained on.

## Definition of done
- `delay_eda.py` runs against real data (even a small sample) and produces a labeled chart with visible sample size.
- The sample-size gate is enforced in code, not just documented — running `delay_model.py` on insufficient data produces a clear refusal message, not a misleadingly confident model.
- Any output intended to be shared/published states its trip count and date range alongside every number.
