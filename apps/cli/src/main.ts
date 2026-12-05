#!/usr/bin/env -S bun --no-install
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import { teardown } from "./exit-code.ts";
import { picoAgent } from "./pico-agent.ts";

BunRuntime.runMain(picoAgent, { disableErrorReporting: true, teardown });
