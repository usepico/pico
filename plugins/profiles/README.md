# @usepico/profiles

Limits the tools a session's model sees to those the session's profile allows, and turns the plugins in the profile's `off` off for the session: they add nothing to its requests, replies and tools and read no files for it, but still stop their work and delete their data for it.

Owns: the setting `profiles`, a table of profile names to `allow` and `deny` patterns and `off` plugin names, the hook `pico/profiles/define`, and the term profile.
