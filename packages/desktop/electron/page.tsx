import { createRoot } from "react-dom/client";
import type { Bridge } from "../src/bridge.ts";
import { App } from "../src/page/app.tsx";

declare global {
  interface Window {
    readonly pico: Bridge;
  }
}

const element = document.getElementById("root");
if (element === null) throw new Error("index.html has no #root element");
createRoot(element).render(<App bridge={window.pico} />);
