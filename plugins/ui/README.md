# @usepico/ui

Tells a front-end which plugins have front-end code and serves that code by its sha256.

Owns: the term bundle, a plugin's front-end code file, which a front-end fetches by its sha256, and `Daemon`, the service through which that code calls pico/server.

Rules for other plugins:

- The daemon holds only where each bundle is; titles, layout and other UI data live in the bundles and on the device that runs them.
- A plugin's `./ui` export exports `layer`, built once per window with only `Daemon` provided, and `tabs`, the Features a user can open. It imports `@usepico/ui/client` and its own `api.ts`, and reaches pico/server only through `Daemon`.
