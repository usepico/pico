import { expect, it } from "vitest";
import { S1 } from "@pico/plugin-api/testing";

const model = `"model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"}`;
const end = `"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}`;

it("is the session and the 17 rows of design section 6, as pico.db stores them", () => {
  expect(S1).toStrictEqual({
    session: {
      id: "01KDVDNA006WS0A7AS7VS1T4TR",
      parent_id: null,
      cwd: "~/.pico/work/01KDVDNA006WS0A7AS7VS1T4TR",
      created_at: 1767225600000,
    },
    entries: [
      [
        1001,
        "input",
        `{"id":"01KDVDNAZ9GMVY4WD7SY5WWXHK","from":"pico/chat","text":"办公室的打印机突然打印不了了，怎么回事"}`,
      ],
      [1002, "run-start", `{}`],
      [
        1003,
        "model-result",
        `{"_tag":"Reply",${model},"seen":1002,"content":[{"type":"thinking","text":"…"},{"type":"call","id":"c1","action":"bash","input":{"command":"lpstat -p"}}],${end}}`,
      ],
      [
        1004,
        "action-result",
        `{"_tag":"Direct","call":"c1","outcome":{"_tag":"Success","output":{"exitCode":0,"stdout":"printer Office_Laser disabled - unable to connect to printer"}}}`,
      ],
      [
        1005,
        "model-result",
        `{"_tag":"Reply",${model},"seen":1004,"content":[{"type":"text","text":"打印机在队列里被停用了，可能是连不上打印机。"}],${end}}`,
      ],
      [1006, "run-end", `{"_tag":"Done"}`],
      [
        1007,
        "input",
        `{"id":"01KDVDNAZFKHP1DQ6EJXHTHPZS","from":"pico/chat","text":"这是打印机的管理页面，你帮我处理一下"}`,
      ],
      [1008, "run-start", `{}`],
      [
        1009,
        "model-result",
        `{"_tag":"Reply",${model},"seen":1008,"content":[{"type":"call","id":"c2","action":"repl","input":{"code":"await pico.call('read', {path: 'cups.log'})"}}],${end}}`,
      ],
      [
        1010,
        "action-result",
        `{"_tag":"Nested","call":"c2/1","parent":"c2","action":"read","input":{"path":"cups.log"},"outcome":{"_tag":"Success","output":{"text":"connection refused","lines":1}}}`,
      ],
      [
        1011,
        "action-result",
        `{"_tag":"Direct","call":"c2","outcome":{"_tag":"Success","output":{"stdout":"connection refused"}}}`,
      ],
      [
        1012,
        "model-result",
        `{"_tag":"Error",${model},"seen":1011,"error":{"_tag":"Transient","message":"429 Too Many Requests","after":2000}}`,
      ],
      [
        1013,
        "model-result",
        `{"_tag":"Reply",${model},"seen":1012,"content":[{"type":"call","id":"c3","action":"bash","input":{"command":"cupsenable Office_Laser"}}],${end}}`,
      ],
      [1014, "resume", `{}`],
      [
        1015,
        "action-result",
        `{"_tag":"Direct","call":"c3","outcome":{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}}`,
      ],
      [
        1016,
        "model-result",
        `{"_tag":"Reply",${model},"seen":1015,"content":[{"type":"text","text":"打印机拒绝连接，……"}],${end}}`,
      ],
      [1017, "run-end", `{"_tag":"Done"}`],
    ].map(([seq, kind, data]) => ({ seq, kind, data })),
  });
});
