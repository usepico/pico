# @usepico/time-text

Writes a time the way a model reads it: ISO 8601 to the second, in a time zone you choose, with its UTC offset.

```ts
const zone = DateTime.zoneMakeNamedUnsafe("Asia/Singapore");
console.log(localTime(Date.UTC(2026, 11, 22, 7, 40, 12), zone));
```

```
2026-12-22T15:40:12+08:00
```

## How it behaves

- `localTime(at, zone)` takes `at`, a time in milliseconds since 1970, and `zone`, an Effect `DateTime` time zone. The result has no fraction of a second.
- Call `localTime` wherever text shows a time to the model.

## Watch out

- Pass the daemon's own time zone, `DateTime.zoneMakeLocal()`, so that every plugin's text reads times the same way and no local time reads as UTC.
