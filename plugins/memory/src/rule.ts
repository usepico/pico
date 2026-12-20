export const rule = [
  "# Memory",
  "Memory entries outlast runs and return in every request, in a <memory> notice at its end: one line per entry, newest first, with its key, #version, the run that wrote it and its summary, and [body] when memory_read has more. Keep there what later runs will need that your replies leave out. Writing a key that holds an entry replaces the entry; forget an entry once it is wrong or no longer matters.",
].join("\n");
