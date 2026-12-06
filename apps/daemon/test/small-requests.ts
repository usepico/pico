import { runDaemon } from "@pico/daemon";

runDaemon({ idleSeconds: 120, maxRequestBytes: 4096 });
