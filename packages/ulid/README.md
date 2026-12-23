# @usepico/ulid

Makes a new ULID: 26 Crockford base32 characters, 10 for the current time in milliseconds and 16 random.

Owns: how a new ULID is made.

Rules for other plugins:

- Make a new session, input, job or other id with `newUlid`, so ids sort as strings by the clock's milliseconds. Ids of the same millisecond sort in no set order, and after the clock is set back a later id can sort first.
