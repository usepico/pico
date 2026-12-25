# @usepico/profiles

Limits the tools a session's model sees to those the session's profile allows, and skips the request, reply, tool-call and expose handlers of the plugins the profile turns off.

Owns: the setting `profiles`, a table of profile names to `allow` and `deny` patterns and `off` plugin names, the hook `pico/profiles/define`, and the term profile.
