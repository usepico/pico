const provider = "plugins/models-next/src/provider.test.ts";
const guard = "plugins/models-next/src/retry-guard.test.ts";

export default [
  {
    id: "models-next: pi-ai retries a transient status itself",
    file: "plugins/models-next/src/retry-guard.ts",
    find: '      headers.set("x-should-retry", "false");\n',
    replace: "",
    catcher: {
      test: guard,
      title: "anthropic-messages: a 500 is transient, in pi-ai's own words, after one request",
    },
  },
  {
    id: "models-next: pi-ai retries a broken connection itself",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "    stopped = true;\n    own.abort();\n",
    replace: "    stopped = true;\n",
    catcher: {
      test: guard,
      title: "openai-responses: a refused connection is transient after one attempt",
    },
  },
  {
    id: "models-next: pi-ai sends a request again after a 2xx reply it found failed",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "    if (answered.has(request))\n",
    replace: "    if (Math.random() > 2)\n",
    catcher: {
      test: guard,
      title: "anthropic-messages: an empty reply is transient after one request",
    },
  },
  {
    id: "models-next: pi-ai retries a reply it cannot read",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "      if (event === undefined) return stop(",
    replace: "      if (event === undefined && Math.random() > 2) return stop(",
    catcher: {
      test: guard,
      title: "anthropic-messages: a reply that cannot be read is transient after one request",
    },
  },
  {
    id: "models-next: pi-ai retries a connection dropped mid-reply",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "          if (!interrupt.aborted && !stopped)\n            stop({",
    replace: "          if (Math.random() > 2)\n            stop({",
    catcher: {
      test: guard,
      title: "anthropic-messages: a connection dropped mid-reply is transient after one request",
    },
  },
  {
    id: "models-next: an interrupt leaves the request running",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "    signal: AbortSignal.any([interrupt, own.signal]),",
    replace: "    signal: own.signal,",
    catcher: {
      test: guard,
      title: "stops its request when it is interrupted, and answers nothing",
    },
  },
  {
    id: "models-next: an overflow reads as a refusal",
    file: "plugins/models-next/src/model-error.ts",
    find: '  if (AIError.isContextOverflow(failure, contextWindow)) return { _tag: "Overflow", message };\n',
    replace: "",
    catcher: {
      test: guard,
      title: "anthropic-messages: a prompt over the context window is an overflow",
    },
  },
  {
    id: "models-next: a retry hint is dropped",
    file: "plugins/models-next/src/model-error.ts",
    find: '    : { _tag: "Transient", message, after };',
    replace: '    : { _tag: "Transient", message };',
    catcher: {
      test: guard,
      title: "openai-responses: a 429 waits as long as retry-after says, after one request",
    },
  },
  {
    id: "models-next: any wait counts as short",
    file: "plugins/models-next/src/model-error.ts",
    find: "  return Duration.isGreaterThan(wait, longestWait)",
    replace: "  return false",
    catcher: {
      test: guard,
      title:
        "anthropic-messages: a 429 that asks for more than a minute is refused, naming the wait",
    },
  },
  {
    id: "models-next: a body pi-ai stops reading reads as a broken connection",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "          chunk = await reader.read();\n        } catch (error) {",
    replace:
      "          chunk = await reader.read();\n          if (chunk.done) controller.close();\n          else controller.enqueue(chunk.value);\n          return;\n        } catch (error) {",
    catcher: {
      test: guard,
      title: "answers a reply whose connection stays open after its last event",
    },
  },
  {
    id: "models-next: a refused encrypted reasoning replay reads as a transient failure",
    file: "plugins/models-next/src/retry-guard.ts",
    find: '  if (isOpenAIResponsesRefusedEncryptedReasoningError(error)) return { _tag: "Corrected" };\n',
    replace: "",
    catcher: {
      test: provider,
      title: "sends a request again without the encrypted reasoning the provider refused to replay",
    },
  },
  {
    id: "models-next: a request follows a transient failure",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "    if (seen !== undefined) return refuse();\n",
    replace: "",
    catcher: { test: guard, title: "openai-codex-responses: a 503 is transient after one request" },
  },
  {
    id: "models-next: the first failure's wait is lost",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "        ...(after === undefined ? {} : { after }),\n",
    replace: "",
    catcher: {
      test: guard,
      title:
        "openai-codex-responses: a 503 that a 401 would follow stays the call's failure, with its wait",
    },
  },
  {
    id: "models-next: pi-ai sleeps out the provider's wait before the guard refuses",
    file: "plugins/models-next/src/retry-guard.ts",
    find: '      for (const name of ["content-encoding", "content-length", ...waitHeaders])',
    replace: '      for (const name of ["content-encoding", "content-length"])',
    catcher: {
      test: guard,
      title:
        "openai-codex-responses: a 503 that a 401 would follow stays the call's failure, with its wait",
    },
  },
  {
    id: "models-next: a reply that fails for good reads as transient",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "      else if (found !== undefined) inBand ??= found.message;",
    replace: "      else if (found !== undefined) stop({ message: found.message });",
    catcher: {
      test: guard,
      title:
        "anthropic-messages: a reply that fails mid-stream for good is rejected after one request",
    },
  },
  {
    id: "models-next: pi-ai's local file lines reach pico.db",
    file: "plugins/models-next/src/model-error.ts",
    find: "  const message = stripRawHttpRequestDiagnostics(failure.errorMessage ?? failure.stopReason);",
    replace: "  const message = failure.errorMessage ?? failure.stopReason;",
    catcher: {
      test: provider,
      title:
        "openai-responses: keeps the key it sent out of a failure that echoes it, and drops pi-ai's local file lines",
    },
  },
  {
    id: "models-next: pi-ai records each request when PI_REQ_DEBUG is set",
    file: "plugins/models-next/src/transport.ts",
    find: "  return mark === undefined ? send : Object.assign(send, { [mark]: true });",
    replace: "  return send;",
    catcher: {
      test: provider,
      title: "writes no request recording when PI_REQ_DEBUG asks pi-ai for one",
    },
  },
  {
    id: "models-next: a direct Anthropic request skips the standard proxy",
    file: "plugins/models-next/src/transport.ts",
    find: '  const fallback = base === coworkFetch ? "standard" : undefined;',
    replace: "  const fallback = undefined;",
    catcher: {
      test: provider,
      title: "sends a direct Anthropic request through the standard proxy, as pi-ai does",
    },
  },
  {
    id: "models-next: a 409 fails for good",
    file: "plugins/models-next/src/model-error.ts",
    find: "    status === 409 ||\n",
    replace: "",
    catcher: {
      test: guard,
      title:
        "anthropic-messages: a 409 is transient and waits as long as retry-after says, after one request",
    },
  },
  {
    id: "models-next: a 401 after a 2xx reply ends the call as transient",
    file: "plugins/models-next/src/retry-guard.ts",
    find: "    if (!response.ok) {\n      answered.clear();\n      return response;\n    }",
    replace: "    if (!response.ok) return response;",
    catcher: {
      test: guard,
      title:
        "devin-agent: logs in again and sends with the next key after a 401, though the call's first login had a 2xx reply",
    },
  },
  {
    id: "models-next: the transport drops the extra CA pi-ai's transport adds",
    file: "plugins/models-next/src/transport.ts",
    find: "    if (extraCa !== undefined) sent = withExtraCaInit(sent, extraCa);\n",
    replace: "",
    catcher: {
      test: "plugins/models-next/src/transport.test.ts",
      title:
        "sends what pi-ai's own transport sends, for a Copilot model behind a proxy, with an extra CA",
    },
  },
  {
    id: "models-next: the transport sends a direct Anthropic request without Cowork",
    file: "plugins/models-next/src/transport.ts",
    find: '    (target.provider === "anthropic" && target.api === "anthropic-messages" ? coworkFetch : fetch);',
    replace: "    fetch;",
    catcher: {
      test: "plugins/models-next/src/transport.test.ts",
      title:
        "sends what pi-ai's own transport sends, for a direct Anthropic model behind a proxy, with an extra CA",
    },
  },
];
