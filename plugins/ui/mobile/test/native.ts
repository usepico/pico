// The native side of Capacitor's bridge in a test: what the iOS app injects into a web view before its page runs. Call it before
// anything imports @capacitor/core, which reads these globals once, when it loads.
export const installNative = (
  methods: Record<string, ReadonlyArray<string>>,
  answer: (plugin: string, method: string, options: unknown) => unknown,
) => {
  const calls: Array<{ plugin: string; method: string; options: unknown }> = [];
  const listeners = new Map<string, (payload: unknown) => void>();
  Object.assign(globalThis, {
    webkit: { messageHandlers: { bridge: {} } },
    Capacitor: {
      PluginHeaders: Object.entries(methods).map(([name, list]) => ({
        name,
        methods: list.map((method) => ({
          name: method,
          rtype: method === "addListener" ? "callback" : "promise",
        })),
      })),
      nativePromise: (plugin: string, method: string, options: unknown) => {
        calls.push({ plugin, method, options });
        return Promise.resolve(answer(plugin, method, options));
      },
      nativeCallback: (
        plugin: string,
        _method: string,
        options: { eventName: string },
        callback: (payload: unknown) => void,
      ) => {
        listeners.set(`${plugin}.${options.eventName}`, callback);
        return Promise.resolve(`${plugin}.${options.eventName}`);
      },
    },
  });
  return {
    calls,
    // The app tells a page something.
    tell: (plugin: string, event: string, payload: unknown = {}) =>
      listeners.get(`${plugin}.${event}`)?.(payload),
    heard: (plugin: string, event: string) => listeners.has(`${plugin}.${event}`),
  };
};
