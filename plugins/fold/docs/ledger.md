# The ledger

- **Ledger entry**: a key, a one-line summary and an optional body that the model wrote with `ledger_write`. A key such as `status/daemon` names it.
- **Version**: each write and each `ledger_invalidate` of a key makes a new version with a number. The notice shows it as `#1`, and `ledger_read` takes it.
- **Current entry**: the newest version of a key, unless it invalidates the key. Only current entries are in the notice.

A version belongs to the newest entry its session had when the version was written. A request without that entry, for example after a rewind, shows no such version in its notice.

The notice is the `<ledger>` block at the end of a request. It lists current entries, newest first, within 8 KB. `ledger_search` searches every session's entries as of that session's latest request, including those the notice left out. A version `ledger_invalidate` wrote is not in the notice, and `ledger_read` cannot read it.

The model reads two system parts: `ledgerRule` in `src/ledger-rule.ts` explains the ledger, and `endedRunsRule` in `src/ended-runs.ts` explains that ended runs are shortened.
