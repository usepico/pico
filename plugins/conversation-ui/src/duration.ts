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

// The label of a steps row: "Working · 4s" while its run is open, "Worked for 6s" after. A paused run does no
// work, so it reads as after, up to its last entry, lastAt.
export const workedLabel = (
  {
    openedAt,
    closedAt,
    lastAt,
  }: { readonly openedAt: number; readonly closedAt: number | null; readonly lastAt: number },
  now: number,
  paused: boolean,
) =>
  closedAt !== null || paused
    ? `Worked for ${duration((closedAt ?? lastAt) - openedAt)}`
    : `Working · ${duration(Math.max(now, openedAt) - openedAt)}`;
