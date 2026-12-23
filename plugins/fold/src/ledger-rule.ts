export const ledgerRule = [
  "# Ledger",
  "Ledger entries outlast runs and come back in a <ledger> notice at the end of every request: one line per entry, newest first, with its key, #version, the time it was written and its summary, and [body] when ledger_read has more. The notice holds at most 8 KB and leaves out the oldest entries that do not fit. Keep there what later runs will need that your replies leave out. Writing a key that holds an entry replaces the entry; invalidate an entry once it is wrong or no longer matters. ledger_search searches every session's entries as of that session's latest request, including those its notice left out.",
].join("\n");
