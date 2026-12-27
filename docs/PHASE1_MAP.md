# Phase 1 — Static Interactive Map

## Goal
A single deployable static site showing Abuja's rail lines and stations, with clickable station info panels. This is the first thing to build and the foundation Phase 3's report widget attaches to later.

## Prerequisite task (do this first, before any rendering code)
Resolve real station coordinates. `data/stations.json` ships with `lat`/`lng` as `null` (see `DATA_MODEL.md` — do not fabricate these). Options, in order of preference:
1. Query Overpass API for `railway=station` / `railway=halt` nodes within the Abuja area bounding box, match by name to the 12 known stations.
2. Where OSM has no match, manually plot against satellite imagery using known neighborhood locations (Idu industrial area, Kubwa, the Airport, etc.) and mark `source: "manual_estimate"` — never leave a station render at `0,0` or a guessed placeholder without flagging it as such in the data.
3. Any station still unresolved after both attempts should be omitted from the rendered map rather than shown at a wrong location, with a visible "N stations pending location data" note in the UI.

## Functional requirements
- Render OSM base tiles centered near `9.0611, 7.3546` (see `README.md` ground truth) at a zoom level showing the full network.
- Draw two polylines, one per line, colored per `routes.txt` (`route_color`), connecting stations in the correct sequence per line.
- Render a marker per station. Tapping/clicking opens a popup showing: station name, line(s) it serves, interchange flag, fare zone (if known), and any notes.
- Mobile-responsive — this will primarily be viewed on phones per the project's stated environment constraints.
- All rendering reads through `dataService.js` (Repository pattern, per `ARCHITECTURE.md`) — no component fetches `stations.json` or GTFS files directly.

## Non-functional requirements
- No API key required for any part of this phase (OSM tiles + Overpass are both free/keyless).
- Must load and be usable on a slow/metered mobile connection — keep the tile requests and JS bundle minimal, no heavy frameworks.
- Deployable as static files only (GitHub Pages / Netlify) — no server-side code in this phase.

## File responsibilities (see `ARCHITECTURE.md` folder structure)
- `map.js` — Leaflet map init, tile layer, initial view/bounds only.
- `lines.js` — reads route + stop_sequence data via `dataService.js`, draws polylines.
- `stations.js` — reads station data via `dataService.js`, places markers, builds popup content.
- `dataService.js` — the only module that reads `stations.json` / GTFS files. Exposes functions like `getStations()`, `getRoutes()`, `getStopsForRoute(routeId)`.
- `reportWidget.js` — placeholder in Phase 1 (a "Report a delay" button on each station popup that does nothing yet, or links to the Phase 3 web form once that exists). Do not fully build this in Phase 1 — just leave the integration point. The button is hidden (`reportingEnabled` in `config.js`) until Phase 3, by the project owner's decision of 2026-12-27.
- `schedule.js` — works out which services run today and a station's next departures, for the popups and the animation.
- `laneOffset.js` — draws Blue a few pixels beside Yellow where their tracks nearly overlap. Display only; `data/track.json` is unchanged.
- `labels.js`, `legend.js`, `names.js` — station names on the map, the colour key, and shortened names.

## Train trail animation

A moving train on the map leaves a colored trail behind it as it travels, fading out behind — this is a visual "ghost train" showing recent movement along the track, not a real-time GPS trace (see caveat below).

- **Trail length is path-distance-based, not pixel-based.** Measure the trail as a fixed distance/duration behind the train's current position along the track (e.g. last N meters of track traveled, or last N seconds of travel time) and re-project that to screen pixels fresh on every zoom/pan. A fixed pixel length would visually balloon or shrink as the user zooms — path-distance keeps it visually consistent (looks like roughly the same trail) at any zoom level. Store the base reference length as a config value (`trailDistanceMeters` or similar) rather than hardcoding a pixel number anywhere.
- **Trail color:** the trail must contrast against whichever line color it's currently over (Yellow Line `FFD700` or Blue Line `1E90FF`). Candidate contrast colors to test: `#FF1493` (deep pink) and `#E8175D` (crimson) — both sit opposite yellow/blue on the color wheel. **Decided 2026-12-27 by the project owner: `#FF1493`.** Leave the trail color as a single named constant/config value so swapping it later is a one-line change, not a re-implementation.
- **Visibility rule:** the trail is only rendered while a train is actively en route (mid-trip, between its scheduled departure and arrival). It must not persist on the track once a trip ends — no permanent smear left behind. Tie trail rendering directly to trip status (`in_progress` vs `not_started` / `completed`), not to a timer that just fades out on its own.
- **Data source caveat — be explicit about this in the UI, not just the code:** until Phase 3 (crowdsourcing) produces real rider-reported positions, this animation runs against **scheduled** GTFS times only (a simulated position interpolated along the route between `stop_times.txt` entries) — it is not a live train. Once Phase 3 data exists, the same trail renderer should be able to switch to real reported positions with real gaps/pauses when reports are sparse, rather than assuming smooth continuous movement.
- File ownership: this logic belongs in a new module, e.g. `map/src/trainAnimation.js`, reading trip/position data via `dataService.js` like everything else (Repository pattern still applies — this module never reads GTFS files directly).

## 3D train model (zoomed-in view)

Decision: **use a lightweight 3D model file, not a Gaussian splat.** A splat capture was considered but rejected — file sizes (50–500MB+) and GPU load conflict directly with this project's phone-first, low-data-cost constraints. A pre-made or lightly modeled glTF/GLB asset gets most of the visual payoff at a fraction of the size/cost.

- **Built 2026-12-27:** at the project owner's request the train is modelled on photos of NRC's green, white and yellow diesel locomotives, with two coaches. It is drawn from code in `map/src/trainModel.js` instead of a `.glb`, which avoids downloading a model file and its loader. **Unconfirmed:** whether Abuja Light Rail's own trains look like this; no source found so far describes their colours. The `.glb` notes below apply only if a model file is used later.
- **Format:** glTF/GLB (`.glb` preferred — single binary file, smaller, widely supported).
- **Rendering approach:** Leaflet is 2D-only, so the 3D model renders in a separate WebGL layer (three.js) positioned on top of the Leaflet map, synced to the train's current screen coordinates. Only swap in the 3D model past a zoom threshold (e.g. zoom ≥ 17); below that, keep rendering the simple 2D marker used elsewhere on the map. This keeps the default (zoomed-out) map light — the 3D asset only loads when a user actually zooms in close enough to warrant it.
- **Where to source a model (for the project owner to pick from when producing, not for the AI agent to auto-select):**
  - **Sketchfab** — searchable library of free/CC-licensed low-poly train models; filter by "downloadable" and check license terms before use.
  - **CGTrader** / **TurboSquid** — both have free-tier sections alongside paid models; search "light rail train low poly" or "metro train low poly."
  - **Custom low-poly model in Blender** — if an exact match to the real Abuja Metro rolling stock matters, a simple boxy low-poly train (few hundred triangles) is realistic to model from scratch or from reference photos, and keeps file size minimal by design.
  - Whichever is chosen, target a low-poly asset (well under 5MB as `.glb`) — this is a moving map icon, not a hero render; detail beyond what's visible at typical zoom is wasted weight.
- File ownership: a new module, e.g. `map/src/train3DLayer.js`, handles the three.js scene/model loading and position sync, kept separate from `trainAnimation.js` (the 2D trail) so either can be developed/tested independently.

## Definition of done
- All resolvable stations (ideally all 12) render at real coordinates.
- Both lines render as distinctly colored paths connecting their stations in correct order.
- Every station marker's popup shows at minimum: name, line(s), interchange status.
- Site is live at a public URL (GitHub Pages/Netlify) and loads correctly on a phone browser.
- Train trail renders behind an en-route train, path-distance-based length, contrast color, and disappears when the trip ends.
- Zooming in past the threshold swaps the 2D train marker for the 3D model without breaking the trail animation underneath it.
