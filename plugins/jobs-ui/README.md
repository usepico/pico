# @usepico/jobs-ui

Shows the background jobs a session still runs in a card above its message field, so you can see them and open or stop one.

![Two running jobs, a child session and an automation execution, above the message field](docs/tray.png)

Each row holds the job's title and how long it has run.

## How it behaves

- The card lists the session's running jobs, oldest first, and takes no room while there are none.
- It shows at most three rows, and a line such as "2 more running" only when there are more. A click on the line shows every row, and "Show less" folds them. An opened row stays shown.
- At 560 px wide or less it shows only "N running", and a lone job as its row.
- A click opens the job by the plugin that owns it. A shell command opens in place with the command, its last 6 lines and Stop. A child session and an automation execution open beside.
- Any other job opens in place with Stop alone.
- A shell row loads its output only while it is open and you can see it, not while a tab, a Space, the window or a page above hides it.
- Stop calls `pico/jobs/cancel`, so a plugin that starts jobs ends one through its own cancel action.

## Watch out

- With [`automation-ui`](../automation-ui/README.md) off, a click on an automation's row opens a tab that says no plugin provides the page. The card keeps working.
- The card is a panel of [`composer-ui`](../composer-ui/README.md), so it is off while `composer-ui` or [`conversation-ui`](../conversation-ui/README.md) is off.
