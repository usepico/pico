# Archived sessions

A session that `pico/loop/states` says is archived shows the panel "Archived. Sending a message unarchives it." above its message field. Its Unarchive button calls `pico/loop/archive` and starts no run. A failed call shows one line in the panel, which stays until the session is unarchived by another route.

Opening a conversation never unarchives it.

The window keeps the archived ids. It shows a kept id only once pico has confirmed it, or has been found away. A session that was unarchived while the window was closed therefore shows no notice.
