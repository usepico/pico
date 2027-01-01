# @usepico/ulid

Makes a new id that sorts by the time it was made.

```ts
const a = await Effect.runPromise(newUlid);
await Bun.sleep(2);
const b = await Effect.runPromise(newUlid);
console.log(a.length, a < b);
```

```
26 true
```

## How it behaves

- An id is 26 characters of Crockford base32: 10 for the clock's time in milliseconds, then 16 random ones.
- Use `newUlid` for the id of anything new, such as a session, an input or a job.

## Watch out

- Ids made in the same millisecond sort in no set order. After the clock is set back, a later id can sort first.
