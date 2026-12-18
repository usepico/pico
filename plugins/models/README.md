# @usepico/models

Sends one request to a model through pi-ai, with credentials from omp's `agent.db`, and checks a model against pi-catalog.

Owns: the setting `authFile`, which defaults to `~/.omp/agent/agent.db`, the credential copies in its data directory, and the terms model ref, message, reply and usage.
