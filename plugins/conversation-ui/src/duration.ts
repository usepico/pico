// How long work took, as pico2's chat shows it: whole seconds, at least one, then minutes and
// seconds, hours and minutes, and days and hours.
export const duration = (ms: number) => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
};

// The label of a steps row: "Working · 4s" while its run is open, "Worked for 6s" after.
export const workedLabel = (
  { openedAt, closedAt }: { readonly openedAt: number; readonly closedAt: number | null },
  now: number,
) =>
  closedAt === null
    ? `Working · ${duration(Math.max(now, openedAt) - openedAt)}`
    : `Worked for ${duration(closedAt - openedAt)}`;
