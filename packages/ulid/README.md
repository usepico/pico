# @usepico/ulid

Makes a new ULID: 26 Crockford base32 characters, 10 for the current time in milliseconds and 16 random.

Owns: how a new ULID is made.

Rules for other plugins:

- Make a new session, input, job or other id with `newUlid`, so ids made in different milliseconds sort by creation time as strings. Ids made in the same millisecond sort in no set order.
