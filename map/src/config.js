// config.js — tunable constants for the map. Values the project owner may want to change
// live here so a change is one line, not a re-implementation.
// Reads: nothing. Writes: nothing.

// Trail length measured along the track, not in screen pixels, so the trail looks
// consistent at every zoom level (PHASE1_MAP.md, "Train trail animation").
export const trailDistanceMeters = 900;

// Confirmed by the project owner, 2026-12-27.
export const trailColor = '#FF1493';

export const trailWidth = 5;

// Zoom at or above which the 2D train marker is swapped for the 3D model.
export const train3DZoomThreshold = 17;

// The "Report a delay" button stays hidden until Phase 3 gives it somewhere to send reports.
export const reportingEnabled = false;

// Scheduled times in the GTFS data are Nigerian local time (Africa/Lagos, UTC+1, no DST).
export const scheduleUtcOffsetMinutes = 60;

export const animationTickMs = 1000;
