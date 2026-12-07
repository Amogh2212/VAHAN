// Opportunistic repair uses the same audited, bounded job as the manual retry.
(() => {
  const delayMs = 600;
  const maxBatchesPerPage = 2;
  const segments = new Set(["2w", "3w", "4w"]);
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/;

  function eligibleScope({ mode, current, prior }) {
    const filters = current?.filters;
    const priorFilters = prior?.filters;
    const period = filters?.from;
    if (mode !== "change" || filters?.metric !== "ev_share"
      || !segments.has(filters.vehicleSegment) || !month.test(period ?? "")
      || period !== filters.to || filters.state || filters.rto || filters.rtoSearch
      || filters.cappedFutureDateRange) return null;
    const previous = `${Number(period.slice(0, 4)) - 1}${period.slice(4)}`;
    if (priorFilters?.from !== previous || priorFilters?.to !== previous) return null;
    if (![current, prior].some(result => result.states?.some(state =>
      state.status === "incomplete" && state.missingMonths?.some(
        item => item.month === result.filters.from && item.issues?.length,
      ),
    ))) return null;
    // Query spelling and date-control ordering do not change the resolved scope.
    return JSON.stringify(Object.keys(filters).sort().map(key => [
      key, Array.isArray(filters[key]) ? [...filters[key]].sort() : filters[key],
    ]));
  }

  function create() {
    const attempted = new Set();
    let currentAttempt = null;

    function cancel() {
      if (currentAttempt?.timer !== undefined) clearTimeout(currentAttempt.timer);
      currentAttempt = null;
    }

    function consider(options) {
      const key = eligibleScope(options);
      if (key && currentAttempt?.key === key) return;
      cancel();
      if (!key || attempted.has(key) || attempted.size >= maxBatchesPerPage) return;
      const attempt = { key };
      const isCurrent = () => currentAttempt === attempt && options.isCurrent();
      const writeStatus = (message, tone = "pending") => {
        if (isCurrent()) options.writeStatus(message, tone);
      };
      currentAttempt = attempt;
      attempt.timer = setTimeout(async () => {
        delete attempt.timer;
        if (!isCurrent()) {
          if (currentAttempt === attempt) currentAttempt = null;
          return;
        }
        attempted.add(key);
        writeStatus("Checking which comparison data is missing…");
        try {
          await options.run({ isCurrent, writeStatus });
        } catch (error) {
          writeStatus(error?.message || "Automatic fetch could not finish. You can retry under the map legend.", "warning");
        } finally {
          if (currentAttempt === attempt) currentAttempt = null;
        }
      }, delayMs);
    }

    return { consider, cancel };
  }

  window.VahanMapAutoCoverage = { create };
})();
