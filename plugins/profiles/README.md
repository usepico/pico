# @usepico/profiles

Limits the tools a session's model sees to those the session's profile allows, and turns the plugins in the profile's `off` off for the session: they add nothing to its requests, replies and tools and read no files for it, while their handlers of pico/loop's `archived` and `deleted` hooks still run.

Owns: the hook `pico/profiles/define`, the only source of profiles, and the term profile. Each profile is a name with `allow` and `deny` patterns and `off` plugin names.
