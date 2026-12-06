import { maxRequestBytes } from "@pico/protocol";
import { runDaemon } from "./daemon.ts";

runDaemon({ idleSeconds: 120, maxRequestBytes });
