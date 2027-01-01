// All admission decisions are synchronous: a caller inserts its new job
// before yielding, so concurrent HTTP handlers cannot exceed these limits.
export function activeRefreshJob(job) {
  return Boolean(job && (job.status === "pending" || (job.payload === null && job.finishedAt == null)));
}

export function reserveRefreshSlot(jobs, { maxActive, maxRetained, evictable = () => true }) {
  if (!(jobs instanceof Map) || !Number.isSafeInteger(maxActive) || maxActive < 1 ||
      !Number.isSafeInteger(maxRetained) || maxRetained <= maxActive)
    throw new Error("Invalid refresh admission limits.");
  const active = [...jobs.values()].filter(activeRefreshJob).length;
  if (active >= maxActive) return { admitted: false, reason: "active_capacity", active, evicted: [] };
  const needed = Math.max(0, jobs.size - maxRetained + 1);
  if (!needed) return { admitted: true, active, evicted: [] };
  const candidates = [...jobs.entries()].filter(([,job])=>!activeRefreshJob(job) && evictable(job))
    .sort(([,a],[,b])=>(a.finishedAt??a.createdAt??0)-(b.finishedAt??b.createdAt??0));
  if (candidates.length < needed) return { admitted:false,reason:"retention_capacity",active,evicted:[] };
  const evicted=candidates.slice(0,needed).map(([id])=>id);
  for (const id of evicted) jobs.delete(id);
  return { admitted:true,active,evicted };
}
