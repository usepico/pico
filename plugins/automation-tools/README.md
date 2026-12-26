# @usepico/automation-tools

Lets a session's model list, start, read and interrupt automations, and makes each execution a session starts a job of that session.

Owns: the `automations` tool group.

Rules for other plugins:

- Only `pico/automation-tools/start` makes a job. An execution started by a cron, by another execution or with `pico/automation/start` reports to no session.
