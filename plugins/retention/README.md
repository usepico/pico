# @usepico/retention

Deletes old executions and the scratch directories of sessions that have been archived for long, by two automations that run on a schedule only when the person switches their crons on, and on request.

Owns: the automations `pico/retention/executions` and `pico/retention/scratch`, with their crons off by default, and the settings `pico/retention/executionsCron`, `executionsDays`, `scratchCron` and `scratchDays`.

Rules for other plugins:

- The owners delete and this plugin only calls them: `pico/automation/prune` and `pico/scratch/prune`. A plugin that keeps data of its own that should age out registers its own automation with `cronsOn: false`, and calls its own delete.
- A cron and its days count only while the switch of the automation's crons is on, which the person sets on the automation's page. Editing a setting alone schedules nothing.
