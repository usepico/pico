# @usepico/time-text

Writes a time for model-facing text as ISO 8601 in a given time zone, to the second, with its UTC offset: `2026-12-22T15:40:12+08:00`.

Owns: how model-facing text shows a time.

Rules for other plugins:

- Show a time to the model with `localTime` in the daemon's local time zone, so every plugin's text reads times the same way and no local time reads as UTC.
