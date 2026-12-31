# @usepico/jobs-ui

Shows the running background jobs of a session above its message field, and opens a job from its row.

Owns: the term tray, the card of a session's running jobs, each with its title and how long it has run, and the panel type `pico/jobs-ui/tray` that it adds last to the panels hook of `pico/composer-ui`.

Rules for other plugins:

- The tray lists the jobs `pico/jobs` streams as running, oldest first, and takes no room while there is none. Wide, it shows 3 rows and a line that counts the others; narrow, only that line, and a lone job as its row. An opened row stays shown.
- A row opens by the plugin that owns the job. `pico/shell` opens in place with the command, its last 6 lines and Stop; `pico/sessions` opens the child's conversation, and `pico/automation-tools` the page of the execution with the job's id, both beside. With `pico/automation-ui` off, a click on an automation's row opens a tab that says no plugin provides the page, and the tray goes on. Another owner opens in place with Stop alone.
- A row's content loads when the user opens it: the tray holds a `pico/shell/tail` subscription only while a shell row is open and the user can see it, not while a tab, a Space, the window or a page above it hides it.
- Stop calls `pico/jobs/cancel`, so a plugin that starts jobs ends one through its cancel action.
