// reportWidget.js — Phase 3 integration point only. Renders the "Report a delay" button
// on a station popup; submitting a report is built in Phase 3 (docs/PHASE3_CROWDSOURCE.md).
// Reads: nothing. Writes: nothing.

export function reportButtonHtml(stationId) {
  return `<button class="report-button" data-station-id="${stationId}" type="button">Report a delay</button>`;
}

// Wired up in Phase 3 to submit a ping record (DATA_MODEL.md §4). Until then the button
// says so rather than silently doing nothing.
export function bindReportButton(popupElement, stationId) {
  if (!popupElement) return;
  const button = popupElement.querySelector(`.report-button[data-station-id="${stationId}"]`);
  if (!button || button.dataset.bound === 'true') return;

  button.dataset.bound = 'true';
  button.addEventListener('click', () => {
    button.textContent = 'Reporting opens in Phase 3';
    button.disabled = true;
  });
}
