export default [
  {
    id: "S1's row 1014 is a run-start",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '{ seq: 1014, kind: "resume", data: `{}` }',
    replace: '{ seq: 1014, kind: "run-start", data: `{}` }',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's row 1003 saw a seq written as a string",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '"seen":1002,',
    replace: '"seen":"1002",',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's row 1010 is a Direct result",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '{"_tag":"Nested","call":"c2/1","parent":"c2","action":"read","input":{"path":"cups.log"},',
    replace: '{"_tag":"Direct","call":"c2/1",',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's row 1012 is a Reply",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '{"_tag":"Error","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1011,"error":{"_tag":"Transient","message":"429 Too Many Requests","after":2000}}',
    replace:
      '{"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1011,"content":[{"type":"text","text":"429 Too Many Requests"}],"stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's row 1012 is a Rejected model error",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '{"_tag":"Transient","message":"429 Too Many Requests","after":2000}',
    replace: '{"_tag":"Rejected","message":"429 Too Many Requests","status":429}',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's row 1015 outcome is a Success",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}',
    replace: '{"_tag":"Success","output":{"exitCode":0,"stdout":""}}',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
];
