# @usepico/profiles

Limits the tools a session's model sees to those the session's profile allows, and turns the plugins in the profile's `off` off for the session: they add nothing to its requests, replies and tools and read no files for it, while their handlers of pico/loop's `archived` and `deleted` hooks still run.

A profile limits its session and every session it starts: a child may use only the tools its own profile and every profile above it allow, and the plugins any of them turns off are off for it. The limits are fixed when the child is made.

Owns: the hook `pico/profiles/define`, the only source of profiles, and the term profile. Each profile is a name with `allow` and `deny` patterns and `off` plugin names.
