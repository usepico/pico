import { maxRequestBytes } from "@pico/protocol";
import { runDaemon } from "@pico/daemon";

runDaemon({ idleSeconds: 8, maxRequestBytes });
