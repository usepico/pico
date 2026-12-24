// Preloaded into a daemon: answers each Codex request with an empty reply, and prints the client
// version it carries on stderr.
const done = { type: "response.completed", response: { id: "r", status: "completed" } };

globalThis.fetch = new Proxy(fetch, {
  apply: (target, self, given: Parameters<typeof fetch>) => {
    const [input, init] = given;
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://chatgpt.com/")) return Reflect.apply(target, self, given);
    process.stderr.write(`codex version ${new Headers(init?.headers).get("version")}\n`);
    const headers = { "content-type": "text/event-stream" };
    return Promise.resolve(new Response(`data: ${JSON.stringify(done)}\n\n`, { headers }));
  },
});
