# @usepico/runtime

Runs the daemon, starts, stops and reports on a home's pico, and builds a release from a checkout, stages it and restarts the home's pico, all from the source in the release it is part of.

Owns: the command line behind `pico`, including `daemon --restricted`, which only pico-launcher passes, and `release.json`, which holds a release's version, and `logs/launcher.log` in the home, the output of the launcher and the daemon.
