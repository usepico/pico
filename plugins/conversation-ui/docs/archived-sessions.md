# Archived sessions

A session that `pico/loop/states` says is archived shows the panel "Archived. Sending a message unarchives it." above its message field. Its Unarchive button calls `pico/loop/archive` and starts no run. A failed call shows one line in the panel. The line goes when Unarchive is pressed again or when the session is no longer archived.

Opening a conversation never unarchives it.

The window keeps the archived ids. It shows a kept id only once pico has confirmed it. A session that was unarchived while the window was closed therefore shows no notice, unless the window opened while pico was away: it then shows the kept ids, which may be out of date.
