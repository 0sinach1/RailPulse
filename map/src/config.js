// config.js — tunable constants for the map. Values the project owner may want to change
// live here so a change is one line, not a re-implementation.
// Reads: nothing. Writes: nothing.

// Trail length measured along the track, not in screen pixels, so the trail looks
// consistent at every zoom level (PHASE1_MAP.md, "Train trail animation").
export const trailDistanceMeters = 900;

// PENDING: the project owner is testing contrast colours against Yellow Line (FFD700)
// and Blue Line (1E90FF) and will confirm the final hex. Candidates: #FF1493, #E8175D.
export const trailColor = '#FF1493';

export const trailWidth = 5;

// Zoom at or above which the 2D train marker is swapped for the 3D model.
export const train3DZoomThreshold = 17;

// Path to a low-poly .glb train model. Left null until the project owner picks an asset
// (PHASE1_MAP.md leaves model selection to them); with null the 3D layer draws a plain
// low-poly placeholder box instead of loading anything over the network.
export const train3DModelUrl = null;

// Scheduled times in the GTFS data are Nigerian local time (Africa/Lagos, UTC+1, no DST).
export const scheduleUtcOffsetMinutes = 60;

export const animationTickMs = 1000;
