// names.js — display helper for station names.
// Reads: nothing. Writes: nothing.

// "Airport (Nnamdi Azikiwe International)" becomes "Airport" where space is short.
export function shortName(name) {
  return name.replace(/\s*\(.*\)$/, '');
}
