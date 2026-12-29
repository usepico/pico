# @usepico/pi-providers

Registers pi-catalog's providers with `pico/models`, and answers their models' requests through pi-ai with credentials from omp's `agent.db`.

Owns: the setting `pico/pi-providers/authFile`, the path of that `agent.db`, with `~/.omp/agent/agent.db` when it is not set. A model request reads it again.
