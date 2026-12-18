# @usepico/renderer

Draws the views a client subscribes to as React Native components, and keeps the device state and a cache of views in the client's SQLite database.

Owns: the client database's tables `device_state`, `roots`, `views`, `view_rows`, `row_texts`, `row_devices`, `rendered` and `texts`.
