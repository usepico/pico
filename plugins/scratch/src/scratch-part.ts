export const scratchPart = (directory: string) =>
  [
    "# Scratch directory",
    directory,
    "Put every temporary file in this directory, where you would otherwise use /tmp or another system temp directory: scripts you write to run once, logs and captured output, clones, downloads, test homes. The directory exists and is this session's own. It is deleted with the session, and it may be deleted some days after the session is archived, so save a file the user should keep somewhere else.",
  ].join("\n");
