# Paused sessions

A session that `pico/loop/states` says is paused, because pico started restricted and its run waits for your message, ends with "Paused. Send a message to go on." and a Stop button. Stop calls `pico/loop/interrupt`. When it fails, the line "Stopping failed: <reason>" shows below.

- The line shows once, at the end of the conversation, also when the model has answered nothing yet.
- An open steps row reads "Worked for" and the time up to its last entry, and still opens. It counts no more.
- The message field's button stays Send, so a message goes on with the run.
