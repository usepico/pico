export const S1 = {
  session: {
    id: "01KDVDNA006WS0A7AS7VS1T4TR",
    parent_id: null,
    cwd: "~/.pico/work/01KDVDNA006WS0A7AS7VS1T4TR",
    created_at: 1767225600000,
  },
  entries: [
    {
      seq: 1001,
      kind: "input",
      data: `{"id":"01KDVDNAZ9GMVY4WD7SY5WWXHK","from":"pico/chat","text":"办公室的打印机突然打印不了了，怎么回事"}`,
    },
    { seq: 1002, kind: "run-start", data: `{}` },
    {
      seq: 1003,
      kind: "model-result",
      data: `{"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1002,"content":[{"type":"thinking","text":"…"},{"type":"call","id":"c1","action":"bash","input":{"command":"lpstat -p"}}],"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}`,
    },
    {
      seq: 1004,
      kind: "action-result",
      data: `{"_tag":"Direct","call":"c1","outcome":{"_tag":"Success","output":{"exitCode":0,"stdout":"printer Office_Laser disabled - unable to connect to printer"}}}`,
    },
    {
      seq: 1005,
      kind: "model-result",
      data: `{"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1004,"content":[{"type":"text","text":"打印机在队列里被停用了，可能是连不上打印机。"}],"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}`,
    },
    { seq: 1006, kind: "run-end", data: `{"_tag":"Done"}` },
    {
      seq: 1007,
      kind: "input",
      data: `{"id":"01KDVDNAZFKHP1DQ6EJXHTHPZS","from":"pico/chat","text":"这是打印机的管理页面，你帮我处理一下"}`,
    },
    { seq: 1008, kind: "run-start", data: `{}` },
    {
      seq: 1009,
      kind: "model-result",
      data: `{"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1008,"content":[{"type":"call","id":"c2","action":"repl","input":{"code":"await pico.call('read', {path: 'cups.log'})"}}],"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}`,
    },
    {
      seq: 1010,
      kind: "action-result",
      data: `{"_tag":"Nested","call":"c2/1","parent":"c2","action":"read","input":{"path":"cups.log"},"outcome":{"_tag":"Success","output":{"text":"connection refused","lines":1}}}`,
    },
    {
      seq: 1011,
      kind: "action-result",
      data: `{"_tag":"Direct","call":"c2","outcome":{"_tag":"Success","output":{"stdout":"connection refused"}}}`,
    },
    {
      seq: 1012,
      kind: "model-result",
      data: `{"_tag":"Error","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1011,"error":{"_tag":"Transient","message":"429 Too Many Requests","after":2000}}`,
    },
    {
      seq: 1013,
      kind: "model-result",
      data: `{"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1012,"content":[{"type":"call","id":"c3","action":"bash","input":{"command":"cupsenable Office_Laser"}}],"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}`,
    },
    { seq: 1014, kind: "resume", data: `{}` },
    {
      seq: 1015,
      kind: "action-result",
      data: `{"_tag":"Direct","call":"c3","outcome":{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}}`,
    },
    {
      seq: 1016,
      kind: "model-result",
      data: `{"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1015,"content":[{"type":"text","text":"打印机拒绝连接，……"}],"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}`,
    },
    { seq: 1017, kind: "run-end", data: `{"_tag":"Done"}` },
  ],
} as const;
