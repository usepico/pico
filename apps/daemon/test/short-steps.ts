import * as Duration from "effect/Duration";
import { maxRequestBytes } from "@pico/protocol";
import { runDaemon } from "@pico/daemon";

runDaemon({
  idleSeconds: 120,
  maxRequestBytes,
  stepLimits: { importDeadline: Duration.millis(1500), setupTimeout: Duration.millis(1500) },
});
