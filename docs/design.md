# pico 设计

这份文档是 pico 的目标设计，由用户审定。这个仓库（`usepico/pico`）从空仓库开始按它构建 pico，代码按 PR 一步步落地。旧版 pico 在 `5u4/pico`，从那里移植的代码要符合这份设计，旧代码的写法不算先例。

修改这份文档要经过用户同意。实现中遇到文档没写到的地方，或者想做得和文档不一样，先停下来问用户：列出几种做法和各自的优劣，给出推荐。

讲数据的几节先给出真实的形状（SQL、TypeScript 类型、JSON 例子），再写规则。第 6 到 8 节用同一个 session `S1` 做例子。

## 1. pico 是什么

> pico is an extensible agent harness that runs on your machine. Everything pico does is a plugin
> built on two primitives: actions and hooks.

pico 是一个跑在你自己机器上的、可扩展的 agent harness。pico 的每一个功能都是插件，插件只用两种原语：action 和 hook。

## 2. 原则

- **插件优先。** 新功能先做成插件，只依赖 `@pico/plugin-api`。插件之间通过对方的 action 交互。
- **core 要小。** 只有 action 和 hook 都做不到时才改 core。改 core 前先问用户。
- **一个概念一个拥有者。** 每张表、每项设置、每个术语，都只属于一个包。别的包通过拥有者的 action 使用它。
- **删除测试。** 一层抽象只有在“删掉它，复杂度会扩散到调用方”时才保留。
- **不兼容过去。** pico 不兼容旧版本的自己：只有一个 `0001` migration，没有兼容旧数据的分支。替换一个实现时，同一个 PR 里迁移所有调用方，删掉旧的路径。
- **只做真正需要的。** 现在没有插件需要的 hook、选项和功能都不加。真有需要时，再在合适的位置加。

## 3. 分层

```tree
- packages
  - plugin-api: 插件和 core 之间的契约
  - core: 循环、action、hook、transcript
  - host: 组装插件、config、模型
  - protocol: daemon 和客户端之间的线上协议
- plugins/*: 所有功能
- apps
  - daemon: 进程、传输、relay、鉴权、重启
  - desktop / mobile: 外壳
  - cli: pico-agent 命令，pico 是它的别名
```

各层能 import 什么：

- **`plugin-api`**：不依赖其他 pico 包。它的每一个导出都是对插件作者的承诺。
- **`core`**：只依赖 `plugin-api`。
- **`host`**：依赖 `core` 和 `plugin-api`。它只做组装和策略，不放功能逻辑。
- **`protocol`**：只依赖 `plugin-api`。只有 daemon、外壳和 cli 会用它。
- **插件**：只 import `@pico/plugin-api` 和其他插件的 `/api` 入口。
- **`apps/*`**：依赖 `host` 和 `protocol`。客户端通过 action 使用功能。

### core 只负责四件事

1. **循环**：打开 session，建出 Context，调用模型，执行模型要的 action。
2. **action**：注册和调用 action，决定模型能调用哪些。
3. **hook**：按顺序运行 handler，handler 失败时跳过它。
4. **transcript**：把 session 和 entry 写进 `pico.db`，崩溃后恢复 run。

core 不知道 space、profile、标题、归档、图片、页面、job 和模型选择，也不读任何 config。

### `packages/contracts` 拆分后去哪

- ID 和内容类型（`SessionId`、`ActionName`、`ModelRef`、`Usage`、文字和图片内容）：`plugin-api`。
- 插件的设置表单：`plugin-api`。
- 线上协议（握手、协议版本、`call`、`subscribe`、上传、配对、插件包下载）：`protocol`。
- chat 的同步形状（turn、侧边栏、已读位置）：chat 插件。
- Profile：session 插件。
- markdown：display 插件。
- restart：daemon。
- Presentation：删掉，由插件提供的 action 详情组件代替（见第 19 节）。

拆完以后删掉 `packages/contracts`。

## 4. 谁拥有什么

- **标题**：title 插件。
- **space、归档、已读位置、turn**：chat 插件。space 是否单独做成插件，待定。
- **profile、`spawn_key`、子 session 和它们的汇报**：session 插件。
- **模型选择、模型角色（`[models]`）、调用模型**：模型 provider 插件 `pico/models`。
- **图片**：image 插件。
- **回复里的 HTML 页面**：page 插件。
- **job**：job 插件。
- **steering**：steering 插件。
- **压缩**：compaction 插件。
- **全库搜索**：search 插件。
- **历史和数据的回收**：插件。
- **config（`pico.toml`）**：host。
- **重启**：daemon。

core 只拥有 `pico.db` 里的两张表：`sessions` 和 `entries`。

## 5. 术语

这里只列 core 的术语。插件自己的术语写在插件目录的 `AGENTS.md` 里。

- **Action**：插件定义的、有名字的能力。分两种：query 只读，command 会写。pico 的代码、文档和界面一律说 action。
- **Tool**：模型 provider 把 action 交给模型时用的格式。这个词只出现在模型 provider 的代码里。
- **Hook**：循环里的一个位置，插件在这里改变一个值。core 有三个 hook：`context.init`、`context.entry`、`action.call`。每个 handler 接收一个值，返回一个同类型的值。`action.call` 的值是一个决定：`Proceed | Resolve`。
- **Event**：core 在事情进行中发出的内存通知，比如模型输出的流式片段。它可能丢失。不能丢的事实是 entry。
- **Session**：一段 agent 对话。子 session 有一个父 session。
- **Input**：唤醒 session 的那条 entry。它记录是哪个插件发的，core 不解读它。
- **Run**：session 被唤醒一次所跑的循环。它调用模型，执行模型要的 action，再调用模型，直到模型给出不带 action 调用的回复，或者 run 被中断。一个 run 里通常有几十次模型调用。
- **Entry**：`pico.db` 里 transcript 的一行，用全库递增的 `seq` 标识。entry 的 kind 只有 core 定义的 6 种。
- **Context**：一个打开的 session 在内存里的完整状态，可以直接交给模型 provider。core 和插件从 entry 一条条建出它。
- **打开的 session**（`OpenSession`）：core 在内存里保留的 session，里面有它的 Context。用到时打开，空闲 5 分钟后关闭。用户在界面上看一个 session 叫“查看”，不叫“打开”。
- **Core**：循环、action、hook 和 transcript。
- **Host**：把插件、config 和模型组装成一个运行中的 pico。
- **Plugin**：一组 action、hook handler、设置和 UI。

run 和 turn 的区别：run 属于 core，是一次唤醒。turn 属于 chat 插件，从一条用户输入开始，到下一条用户输入为止，可以包含好几个 run。比如你发一条消息，run 1 派出子 agent 后结束；子 agent 的报告回来唤醒 run 2，run 2 给出回复。界面上这是一个 turn。

## 6. pico.db

`pico.db` 只放 transcript，只有 core 写它。

```sql
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                                      -- ULID, chosen by the caller
  parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  cwd TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE entries (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,                    -- global, never reused
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                                       -- decoded by Effect Schema, no CHECK
  data TEXT NOT NULL,                                       -- JSON, one schema per kind
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX entries_session_seq ON entries (session_id, seq);
```

entry 的形状：

```ts
type Entry = { seq: Seq; session: SessionId; at: number } & (
  | { kind: "input"; data: { id: InputId; from: PluginId; text: string } }
  | { kind: "run-start"; data: {} }
  | { kind: "model-result"; data: ModelResult }
  | { kind: "action-result"; data: ActionResult }
  | { kind: "resume"; data: {} }
  | { kind: "run-end"; data: RunEnd }
);

type ModelResult =
  | {
      _tag: "Reply";
      model: ModelRef;
      seen: Seq; // newest entry this model call saw
      content: ReadonlyArray<Text | Thinking | CallPart>;
      stop: "end" | "length";
      usage: Usage;
      native?: Json; // provider-owned replay data; the core never reads it
    }
  | { _tag: "Error"; model: ModelRef; seen: Seq; error: ModelError };

type ModelRef = { provider: string; model: string; effort?: string };
type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
type ModelError =
  | { _tag: "Transient"; message: string; after?: number } // rate limit, 5xx, network
  | { _tag: "Overflow"; message: string } // the context is too long
  | { _tag: "Rejected"; message: string; status?: number }; // any other refusal
type CallPart = { type: "call"; id: CallId; action: ActionName; input: Json };

type ActionResult =
  | { _tag: "Direct"; call: CallId; outcome: Outcome }
  | {
      _tag: "Nested";
      call: CallId;
      parent: CallId;
      action: ActionName;
      input: Json;
      outcome: Outcome;
    };
type Outcome =
  | { _tag: "Success"; output: Json }
  | {
      _tag: "Failure";
      code: "failed" | "invalid" | "denied" | "skipped" | "interrupted";
      message: string;
    };

type RunEnd = { _tag: "Done" } | { _tag: "Interrupted" } | { _tag: "Failed"; error: string };
```

S1 在 `pico.db` 里的样子。你先问 Apple TV 为什么连不上 wifi，再发了一张路由器页面的截图。第二个 run 里遇到一次限流，还碰上一次 daemon 崩溃。

```text
sessions
  S1  parent_id=NULL  cwd=~/.pico/work/S1  created_at=1764200880000

entries
seq   kind           data
1001  input          {"id":"in_01","from":"pico/chat","text":"apple tv 的 wifi 突然接不上了，怎么回事"}
1002  run-start      {}
1003  model-result   {"_tag":"Reply","model":{"provider":"github-copilot","model":"claude-opus-5.5","effort":"high"},"seen":1002,
                      "content":[{"type":"thinking","text":"…"},{"type":"call","id":"c1","action":"bash","input":{"command":"networksetup -getairportnetwork en0"}}],
                      "stop":"end","usage":{"input":2,"output":314,"cacheRead":127908,"cacheWrite":1112}}
1004  action-result  {"_tag":"Direct","call":"c1","outcome":{"_tag":"Success","output":{"exitCode":0,"stdout":"You are not associated with an AirPort network."}}}
1005  model-result   {"_tag":"Reply",…,"seen":1004,"content":[{"type":"text","text":"Mac 本身也没连上 wifi，可能是路由器的问题。"}],…}
1006  run-end        {"_tag":"Done"}
1007  input          {"id":"in_02","from":"pico/chat","text":"这是路由器的页面，你帮我处理一下"}
1008  run-start      {}
1009  model-result   {"_tag":"Reply",…,"seen":1008,"content":[{"type":"call","id":"c2","action":"repl","input":{"code":"await pico.call('read', {path: 'wifi.log'})"}}],…}
1010  action-result  {"_tag":"Nested","call":"c2/1","parent":"c2","action":"read","input":{"path":"wifi.log"},"outcome":{"_tag":"Success","output":{"text":"auth timeout","lines":1}}}
1011  action-result  {"_tag":"Direct","call":"c2","outcome":{"_tag":"Success","output":{"stdout":"auth timeout"}}}
1012  model-result   {"_tag":"Error","model":{…},"seen":1011,"error":{"_tag":"Transient","message":"429 Too Many Requests","after":2000}}
1013  model-result   {"_tag":"Reply",…,"seen":1012,"content":[{"type":"call","id":"c3","action":"bash","input":{"command":"networksetup -setairportpower en0 off && networksetup -setairportpower en0 on"}}],…}
       （c3 执行时 daemon 崩溃）
1014  resume         {}
1015  action-result  {"_tag":"Direct","call":"c3","outcome":{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}}
1016  model-result   {"_tag":"Reply",…,"seen":1015,"content":[{"type":"text","text":"路由器报的是认证超时，……"}],…}
1017  run-end        {"_tag":"Done"}
```

规则：

- **只有 core 写。** 插件写进 transcript 的唯一入口是 `Sessions.send`，它追加一条 input。插件自己的数据放在插件自己的库里（第 7 节）。
- **只追加。** 唯一的例外是删除 session：core 在一个事务里删掉这个 session、它的子 session 和它们的 entry。
- **不用 `CHECK`。** kind 和 data 由 Effect Schema 在读写 `pico.db` 的边界解码。新增一种 kind 不需要 migration。`NOT NULL`、外键和 `STRICT` 保留。
- **`seq` 全库递增，不重用。** `AUTOINCREMENT` 保证删掉最新的行以后，seq 也不会被重新分配。SQLite 同一时间只有一个写事务，所以先提交的 entry 的 seq 一定更小，按 seq 往后读的游标不会漏。一个 session 内部的顺序就是 seq 的顺序，中间有空洞没关系。
- **run 没有 id 列。** 一个 session 同一时间只有一个 run，所以一条 run-start 到它后面那条 run-end 之间的 entry 都属于这个 run。run 的 id 就是它 run-start 的 seq。
- **input**：
  - `id` 是发送方生成的 ULID。同一个 id 重发，不会追加第二次。
  - `from` 由 core 填写，是调用 `Sessions.send` 的插件 id。你打的字经过 chat 插件，所以是 `pico/chat`。
  - 附件、斜杠命令的含义、“这是哪个 job 的报告”这类细节，存在发送它的插件的库里，用 `id` 关联。
- **model-result** 是 provider 返回的原始结果。它先写进 `pico.db`，插件才看得到它，所以插件改不了磁盘上的内容。
  - 失败的模型调用也是一条 entry（`Error`）。
  - `model` 记下是哪个模型给的这个结果。provider 回放历史时要用到它：思考数据由 provider 签名，绑定在模型上。
  - `seen` 是这次调用看到的最后一条 entry 的 seq。调用进行中到达的 input 的 seq 比它大，apply 时排在这条回复后面（第 8 节）。
  - `native` 放 provider 回放时要用的不透明数据，比如 OpenAI 加密的推理内容。
  - `usage` 只有 provider 给的 4 个数：没命中 cache 的输入、输出、cache 读、cache 写。费用由 provider 插件自己算、自己存。
- **action-result** 只存结构化的 `outcome`。给模型看的文字，在 apply 时由 action 的 `render` 生成（第 8 节）。
  - `Direct`：模型直接发起的调用。action 名字和 input 已经记在 model-result 里，这里只记结果。
  - `Nested`：在另一个调用里执行、名字由模型写的代码选定的调用，比如 repl 里的 `pico.call("read", ...)`。它自己带着 `parent`、`action` 和 `input`。模型读不到它，UI 展开父调用时显示它。
- **正在跑的调用没有 entry。** model-result 里有一个 call、还没有对应的 action-result，就说明它还在跑，或者 daemon 在它跑的时候崩溃了。界面上的“正在跑”是实时预览。
- **resume**：daemon 重启后接着跑一个没结束的 run 之前，先追加这一条。它不开始新的 run，所以 run-start 和 run-end 一一对应。
- **run-end** 是一个 union：`Done` 不带错误，只有 `Failed` 带错误。单个 action 失败记在它的 action-result 里，run 照样可以是 `Done`。
- **不存的东西**：系统提示、action 列表、插件数据。它们在打开 session 时由插件重新算出来，或者存在插件自己的库里。

把旧库的数据换算成这个形状，entry 的 JSON 从 1838 MB 降到约 1005 MB（实测）。主要原因是调用的 input 只存一份，给模型看的文字不再存。

## 7. 插件自己的库

S1 在各插件的库里留下的数据：

```text
<data>/image/image.db
  images     id      session  input_id  call_id  path                 mime        width  height
             img_01  S1       in_02     NULL     files/7950e3a1….jpg  image/jpeg  1176   1568
<data>/image/files/7950e3a1….jpg             -- the file name is the content hash

<data>/models/models.db
  choices    session  provider        model            effort
             S1       github-copilot  claude-opus-5.5  high

<data>/title/title.db
  titles     session  text                   source
             S1       Apple TV WiFi 连接故障  model

<data>/chat/chat.db
  sessions   session  space   archived_at  read_seq
             S1       main    NULL         1017

<data>/agent-fold/agent-fold.db
  snapshots  seq   session  text
             1002  S1       <run 1 开始时 INDEX.md 的全文>
             1008  S1       <run 2 开始时 INDEX.md 的全文>

<data>/search/search.db
  cursor     seq 1017
  docs       FTS5 over input text and reply text, with session and seq
```

规则：

- **每个插件一个数据目录** `<data>/<插件名>/`，里面有它自己的 SQLite 文件。plugin-api 的 `PluginDb.open(migrations)` 统一处理 pragma 和 migration，并在每个写事务提交后让 `<插件名>` 这个 key 失效（第 16 节）。
- **卸载插件就是删掉它的目录。** `pico.db` 不受影响。
- **用 transcript 里的 id 关联数据**：session id、input id、call id 或 seq。
- **先写插件数据，再写它关联的 core entry。** 比如 chat 发一条带图的消息：先调用 `image_attach` 写图片那一行，再调用 `Sessions.send` 写 input。两步之间崩溃，只会留下一行没人用的图片记录。用同一个 input id 重发，也不会重复。
- **没有跨库事务。** 插件里按 session 存的数据要容忍 session 已经不存在，由插件自己清理。
- **回收是插件的策略。** 什么时候删历史、删哪些、图片文件什么时候删，都由插件决定。core 只提供“删除一个 session”。
- **所有资源都挂在插件的 Scope 上**，不留全局状态。

## 8. Context

```ts
interface Context {
  readonly session: { id: SessionId; parent?: SessionId; cwd: string };
  readonly model?: ModelRef; // set by a plugin; the core picks the provider by it
  readonly system: ReadonlyArray<{ key: string; text: string }>;
  readonly actions: ReadonlyArray<ActionSpec>;
  readonly messages: ReadonlyArray<Message>;
  readonly state: { readonly [plugin: PluginId]: unknown }; // plugin memory for this open; never sent
}

type ActionSpec = {
  name: ActionName;
  description: string;
  input: JsonSchema;
  expose: "eager" | "deferred";
};

type Message =
  | { role: "user"; seq: Seq; parts: ReadonlyArray<Part> }
  | {
      role: "assistant";
      seq: Seq;
      model: ModelRef;
      parts: ReadonlyArray<Text | Thinking | CallPart>;
      native?: Json;
    }
  | { role: "result"; seq: Seq; call: CallId; failed: boolean; parts: ReadonlyArray<Part> };

type Part = Text | { type: "image"; mime: string; data: Uint8Array };
```

S1 在写出 seq 1016 的那次模型调用之前，Context 是这样：

```jsonc
{
  "session": { "id": "S1", "cwd": "~/.pico/work/S1" },
  "model": { "provider": "github-copilot", "model": "claude-opus-5.5", "effort": "high" },
  "system": [
    { "key": "pico/base", "text": "You are pico…" },
    { "key": "pico/instructions", "text": "<file path=\"~/.pico/user/AGENTS.md\">…</file>" },
    { "key": "pico/skills", "text": "# Skills\n- whatsapp: …" },
    { "key": "pico/agent-fold", "text": "# Folded runs\n…" },
  ],
  "actions": [
    {
      "name": "bash",
      "expose": "eager",
      "description": "Run a command…",
      "input": { "type": "object" },
    },
    {
      "name": "job_list",
      "expose": "eager",
      "description": "List this session's jobs.",
      "input": { "type": "object" },
    },
  ],
  "messages": [
    {
      "role": "user",
      "seq": 1001,
      "parts": [{ "type": "text", "text": "apple tv 的 wifi 突然接不上了，怎么回事" }],
    },
    {
      "role": "assistant",
      "seq": 1005,
      "parts": [{ "type": "text", "text": "Mac 本身也没连上 wifi，可能是路由器的问题。" }],
    },
    {
      "role": "user",
      "seq": 1007,
      "parts": [
        { "type": "image", "mime": "image/jpeg", "data": "<bytes>" },
        { "type": "text", "text": "这是路由器的页面，你帮我处理一下" },
      ],
    },
    {
      "role": "user",
      "seq": 1008,
      "parts": [{ "type": "text", "text": "<session-index>…</session-index>" }],
    },
    {
      "role": "assistant",
      "seq": 1009,
      "parts": [{ "type": "call", "id": "c2", "action": "repl", "input": { "code": "…" } }],
    },
    {
      "role": "result",
      "seq": 1011,
      "call": "c2",
      "failed": false,
      "parts": [{ "type": "text", "text": "auth timeout" }],
    },
    {
      "role": "assistant",
      "seq": 1013,
      "parts": [{ "type": "call", "id": "c3", "action": "bash", "input": { "command": "…" } }],
    },
    {
      "role": "result",
      "seq": 1015,
      "call": "c3",
      "failed": true,
      "parts": [{ "type": "text", "text": "interrupted: pico restarted while this ran; …" }],
    },
  ],
  "state": { "pico/agent-fold": { "wake": 1008 }, "pico/instructions": { "dirs": [] } },
}
```

（assistant 消息里的 `model` 字段为了篇幅省略了。）

从例子里可以看出：

- seq 1003 和 1004 被 agent-fold 折叠掉了。run 1 只剩你的消息和最终回复。
- 截图是 image 插件放在 1007 那条消息前面的。
- 1008 是 agent-fold 在 run 2 开始时附上的 INDEX.md 快照。
- 1010（`Nested`）、1012（`Error`）、1014（`resume`）不产生消息。
- system 的顺序就是各插件 `context.init` 的执行顺序。

### 怎么建出来

```mermaid
flowchart TD
  G[用到 session] --> O{已打开?}
  O -->|否| R[读出全部 entry]
  R --> I[各插件 context.init]
  I --> F[逐条 apply]
  F --> C[(Context)]
  O -->|是| C
  N[追加 entry] --> W[写 pico.db]
  W --> E[apply 这一条]
  E --> C
```

- **打开**：从 `pico.db` 读出这个 session 的全部 entry。先建一个空的 Context：`session` 来自 `sessions` 表，`actions` 是注册表里 `expose` 不是 `never` 的全部 action，按名字排序。然后按 hook 顺序跑每个插件的 `context.init`，再按 seq 顺序对每条 entry 做一次 apply。
- **追加**：先写进 `pico.db`。session 正打开着的话，再对这一条做一次 apply。
- **apply**：core 先把这条 entry 转换成消息，然后按 hook 顺序跑每个插件的 `context.entry`。每个插件拿到前一个插件改完的 Context。

```ts
const apply = (context: Context, entry: Entry) =>
  Effect.reduce(hooks, coreApply(context, entry), (ctx, hook) =>
    hook.entry(ctx, entry).pipe(keepOnFailure(ctx)),
  );

const open = (row: SessionRow, entries: ReadonlyArray<Entry>) =>
  Effect.reduce(hooks, Context.empty(row, registry), (ctx, hook) =>
    hook.init(ctx).pipe(keepOnFailure(ctx)),
  ).pipe(Effect.flatMap((ctx) => Effect.reduce(entries, ctx, apply)));
```

core 自己的转换：

- **input**：变成一条 user 消息。
- **model-result 的 `Reply`**：变成一条 assistant 消息。seq 比它的 `seen` 大的 user 消息（调用进行中到达的 input），挪到这条回复和它所有结果的后面。
- **model-result 的 `Error`**：不产生消息。
- **action-result 的 `Direct`**：变成一条 result 消息。
  - 成功时，文字来自 action 的 `render(output)`。没有 `render`、定义它的插件已关闭、或者旧的 output 按新 schema 解码失败时，用 output 的 JSON。
  - 失败时，文字是 `code: message`。
- **action-result 的 `Nested`、run-start、resume、run-end**：不产生消息。

规则：

- **同一次打开里，重放和实时追加的结果必须相同。** 两条路走的是同一个 apply。只有当时才知道的信息，要存进 entry（比如 `seen`）或插件自己的库（比如 agent-fold 的快照）。
- **context hook 可以写自己的库，但每条数据只写一次。** 用正在 apply 的 entry 做键：没有这一行，就算出来写进去；有，就直接读。比如 compaction 在 apply 一条 `Overflow` 时生成摘要，以这条的 seq 为键存下，以后每次打开都读出同一份摘要。
- **context hook 不能往 `pico.db` 追加 entry。** 追加的 entry 又会被 apply，重新打开时还会再追加一次。插件想让 session 继续工作，就在 hook 之外调用 `Sessions.send`。
- **打开时可以刷新的内容，从文件读；必须和当时一致的内容，存在插件的库里。** `AGENTS.md` 和 skills 每次打开都读最新的文件。INDEX.md 快照和压缩摘要存在插件的库里。
- **Context 是完整的。** provider 插件只把它翻译成请求格式，不再读任何库或文件。

## 9. 循环

```mermaid
flowchart TD
  W[追加 input] --> S[追加 run-start]
  S --> M[provider.call]
  M --> R[追加 model-result]
  R -->|Error 可重试| M
  R -->|Error 不可重试| F[run-end Failed]
  R -->|Reply 带调用| A[逐个执行 action]
  A --> X[追加 action-result]
  X --> M
  R -->|Reply 无调用| D[run-end Done]
```

```ts
const run = (id: SessionId) =>
  Effect.gen(function* () {
    while (true) {
      // The session is held open only for the model call and the append of its result.
      const step = yield* Sessions.withOpen(id, (s) =>
        s.stalls >= 5
          ? Effect.succeed({ _tag: "Stalled" } as const)
          : Providers.call(s.context).pipe(
              Effect.flatMap((result) =>
                append(s, { kind: "model-result", data: result }).pipe(
                  Effect.map((changed) => ({ _tag: "Result", result, changed }) as const),
                ),
              ),
            ),
      );
      if (step._tag === "Stalled")
        return yield* end(id, { _tag: "Failed", error: "no progress after 5 attempts" });
      const { result, changed } = step;
      if (result._tag === "Error") {
        if (result.error._tag === "Transient") {
          yield* Effect.sleep(backoff(result.error));
          continue;
        }
        if (changed) continue; // a plugin changed the request while applying the Error
        return yield* end(id, { _tag: "Failed", error: result.error.message });
      }
      const calls = callsOf(result);
      if (calls.length === 0) return yield* end(id, { _tag: "Done" });
      for (const call of calls) {
        const outcome = yield* Actions.invoke(modelCall(id, call), call.input);
        yield* appendTo(id, {
          kind: "action-result",
          data: { _tag: "Direct", call: call.id, outcome },
        });
      }
    }
  });
```

`changed` 表示 apply 这条 entry 时，有插件改了 `model`、`system`、`actions` 或 `messages`。core 只看对象是不是同一个，不做深比较。

规则：

- **唤醒**：唤醒 session 的唯一方式是追加一条 input。session 没有 run 在跑时，core 追加 run-start，开始一个 run。
- **一个 session 同一时间只有一个 run。**
- **run 中途到达的 input**，进入下一次模型调用的 Context。
- **一次回复里的多个调用按顺序执行**，一个结束再开始下一个。以后需要并行查询，可以做成一个 action。
- **继续工作**：想让 session 在 run 结束后继续，就追加一条 input。比如 job 插件在 job 结束时追加一条报告。
- **重试**：
  - `Transient`（限流、5xx、网络）：等一段时间后重试。provider 给了 `after` 就按它等。
  - apply 这条 `Error` 时有插件改了请求：马上重试。比如 compaction 遇到 `Overflow` 压缩了历史，request-repair 遇到 `Rejected` 修好了消息，或者某个插件把 `context.model` 换成了备用模型。
  - 其他情况：run 以 `Failed` 结束。
- **停滞上限**：从上一次进展（一条 `Reply` 或一条 action-result）算起，`resume` 和 `Error` 合计到 5 条，run 以 `Failed` 结束。这一条替代旧版的三个上限：临时错误重试、错误 hook 重试和崩溃恢复次数。

## 10. Hook

core 只有 3 个 hook：

```ts
interface ContextHook {
  readonly init: (context: Context) => Effect<Context>; // once per open, in hook order
  readonly entry: (context: Context, entry: Entry) => Effect<Context>; // once per entry per open
}

interface ActionCallFilter {
  readonly actions?: ReadonlyArray<ActionDef>;
  readonly by?: ReadonlyArray<Caller["_tag"]>;
  readonly root?: ReadonlyArray<Caller["_tag"]>;
}
type ActionCallHandler = (call: Call, input: Json) => Effect<Decision>;
type Decision = { _tag: "Proceed"; input: Json } | { _tag: "Resolve"; outcome: Outcome };

declare const Hooks: {
  context(hook: ContextHook): Effect<void>;
  actionCall: { on(filter: ActionCallFilter, handler: ActionCallHandler): Effect<void> };
};
```

- **`context.init`**：每次打开 session 时跑一次。插件在这里写自己的 system 段落、过滤 action、设置模型、初始化自己的 state。用到它的插件有 base、display、instructions（git 根目录到 cwd 的 `AGENTS.md`）、skills、workspace、action-discovery（deferred action 的目录）、agent-fold（规则）、session（按 profile 过滤 action）和 models（设置 `context.model`）。
- **`context.entry`**：每次打开时每条 entry 跑一次，之后每追加一条也跑一次。插件在这里改消息。用到它的插件有 image、instructions（子目录的 `AGENTS.md`）、agent-fold、compaction、request-repair 和斜杠命令。
- **`action.call`**：每次调用 action 之前跑，不管调用方是谁。用到它的插件有权限检查、steering、修复参数和缓存。

### 例子

instructions：打开时读 git 根目录到 cwd 的 `AGENTS.md`；某条结果第一次碰到一个带 `AGENTS.md` 的子目录时，把它附在这条结果后面。

```ts
const Seen = State.of("pico/instructions", Schema.Struct({ dirs: Schema.Array(Schema.String) }));

Hooks.context({
  init: (ctx) =>
    readChain(ctx.session.cwd).pipe(
      Effect.map((text) => Seen.set(System.put(ctx, "pico/instructions", text), { dirs: [] })),
    ),
  entry: (ctx, e) => {
    const dir = newDirOf(ctx, e, Seen.get(ctx).dirs); // a result touched a dir whose AGENTS.md is not attached yet
    return dir === undefined
      ? Effect.succeed(ctx)
      : readOne(dir).pipe(
          Effect.map((text) =>
            Seen.set(Messages.appendText(ctx, e.seq, text), { dirs: [...Seen.get(ctx).dirs, dir] }),
          ),
        );
  },
});
```

image：apply 一条 input 或一条结果时，把关联到它的图片放进那条消息。

```ts
Hooks.context({
  init: Effect.succeed,
  entry: (ctx, e) =>
    anchoredTo(db, ctx.session.id, e).pipe(
      // rows whose input_id or call_id matches this entry
      Effect.flatMap(Effect.forEach(readResized)),
      Effect.map((parts) => (parts.length === 0 ? ctx : Messages.prependParts(ctx, e.seq, parts))),
    ),
});
```

agent-fold：每个 run 开始时附上 INDEX.md 快照，run 以 `Done` 结束时只留下用户消息和最终回复。

```ts
const Fold = State.of("pico/agent-fold", Schema.Struct({ wake: Schema.optionalKey(Seq) }));

Hooks.context({
  init: (ctx) => Effect.succeed(Fold.set(System.put(ctx, "pico/agent-fold", RULES), {})),
  entry: (ctx, e) =>
    e.kind === "run-start"
      ? snapshotAt(db, e.seq).pipe(
          // written on the first apply, read on every later open
          Effect.map((text) =>
            Fold.set(Messages.push(ctx, userText(e.seq, text)), { wake: e.seq }),
          ),
        )
      : e.kind === "run-end" && e.data._tag === "Done"
        ? Effect.succeed(Messages.set(ctx, keepUserAndFinalReply(ctx.messages, Fold.get(ctx).wake)))
        : Effect.succeed(ctx),
});
```

compaction：遇到 `Overflow` 时压缩一次，只留下最近的消息。

```ts
Hooks.context({
  init: Effect.succeed,
  entry: (ctx, e) =>
    e.kind === "model-result" && e.data._tag === "Error" && e.data.error._tag === "Overflow"
      ? summaryAt(db, e.seq, ctx).pipe(
          // written on the first apply, read on every later open
          Effect.map(({ text, firstKept }) =>
            Messages.set(ctx, [
              userText(e.seq, text),
              ...ctx.messages.filter((m) => m.seq >= firstKept),
            ]),
          ),
        )
      : Effect.succeed(ctx),
});
```

models：打开时从自己的库读出这个 session 选的模型。换模型时，`models_select` 写进自己的库，再调用 `Sessions.close([id])`，下次打开就用新的模型。

```ts
Hooks.context({
  init: (ctx) => choiceOf(db, ctx.session.id).pipe(Effect.map((model) => ({ ...ctx, model }))),
  entry: (ctx) => Effect.succeed(ctx),
});
```

权限检查和 steering：

```ts
Hooks.actionCall.on({ actions: [Workspace.actions.bash], root: ["Model"] }, (_call, input) =>
  Effect.succeed(
    dangerous(input)
      ? Decision.resolve(Outcome.failure("denied", "refusing rm -rf outside the workspace"))
      : Decision.proceed(input),
  ),
);

Hooks.actionCall.on({ by: ["Model"] }, (call, input) =>
  inputSinceReply(call).pipe(
    // steering: a user or parent input arrived after the reply that asked for this call
    Effect.map((found) =>
      found
        ? Decision.resolve(Outcome.failure("skipped", "a new message arrived"))
        : Decision.proceed(input),
    ),
  ),
);
```

`State.of`、`System.put`、`Messages.set` 都是 plugin-api 里的普通辅助函数，core 本身没有这些概念。

### 规则

- **context hook 返回一个新的 Context。** 返回同一个对象表示没改。插件可以改任何部分：system、action 列表、消息、模型和自己的 state。core 只检查一件事：模型要调用的 action 必须同时在 `context.actions` 和注册表里，input 用注册表里的 schema 校验。
- **state**：一次打开期间，插件在两条 entry 之间要记住的东西，放在 `context.state[插件 id]` 里。provider 不会发送它。
- **prompt cache 是插件的责任。** core 只保证：同样的插件加上同样的 entry，建出同样的 Context。handler 按确定的顺序跑，`context.actions` 初始按名字排序。插件改了 system 或前面的消息，cache 会从改动处开始失效，这由写插件的人负责。每条 `Reply` 的 `usage.cacheRead` 可以用来算命中率。
- **`action.call` 第一个 `Resolve` 生效**，后面的 handler 不再运行。handler 拿到的总是 input，不是决定。所有 handler 跑完，结果仍是 `Proceed` 时，core 才执行 action，并且只执行一次。
- **失败和超时**：超时也算失败，超时时间由 core 统一设定。
  - context hook 失败：丢掉这个 handler 的改动，用它之前的 Context 继续，记一条日志。
  - `action.call` handler 失败：当作 `Proceed(当前 input)`，记一条日志。所以一个崩掉的权限插件会放行调用，这是插件的责任。
  - hook 失败不写进 transcript。
- **插件可以定义自己的 hook**，名字是 `<插件名>.<hook>`，排序和失败的规则相同。

### 排序

1. handler 默认按插件 id 排。
2. 顺序重要时，handler 声明 `before` 或 `after` 某个插件 id。core 做拓扑排序，没有约束的按插件 id 排，这样新加一个插件不会打乱已有的顺序。出现环时加载失败。
3. core 自己对 entry 的转换，总在所有 `context.entry` 之前。
4. 每个 hook 实际的执行顺序可以用 `plugins_hooks` 查看。

### 为什么不用包裹式 hook

包裹式 hook（`(value, next) => ...`）允许调用两次 `next`、提前返回而让 `next` 在后台继续跑、吞掉中断、执行了几次却只留一条记录。core 判断不了这些写法对不对。现在执行 action 和重试模型调用都由 core 负责，所以 transcript 只记录真正发生的事，重试三次就有三条记录。代价是做不了“包住整个调用”的事，比如在调用期间一直持有一把锁，或者同时问两个模型。

## 11. Action

### 定义

一个 action 分写在插件的两个文件里。`api.ts` 只放数据，别的插件 import 它来拿类型：

```ts
// plugins/job/src/api.ts
export const Job = Plugin.api("pico/job", {
  actions: {
    list: Action.query({
      description: "List this session's jobs.",
      expose: "eager", // eager | deferred (default) | never
      session: true, // the call must carry a session
      input: Schema.Struct({}),
      output: Schema.Array(JobView),
    }),
    cancel: Action.command({
      description:
        "Cancel one of this session's running jobs. Its report arrives as your next input.",
      expose: "eager",
      session: true,
      replaySafe: true, // commands only: may rerun after a crash
      input: Schema.Struct({ id: JobId }),
      output: JobView,
    }),
  },
});
// Job.actions.list.name is "job_list"; Job.actions.cancel.name is "job_cancel"
```

`index.ts` 放函数：

```ts
// plugins/job/src/index.ts
export default Plugin.define(Job, {
  setup: () =>
    Effect.gen(function* () {
      const db = yield* PluginDb.open(migrations);
      return {
        list: {
          run: (_input, call) => jobsOf(db, call.session), // SessionId, because session: true
          render: (jobs) => jobs.map((j) => `${j.id} ${j.state} ${j.title}`).join("\n"),
        },
        cancel: { run: ({ id }, call) => cancelJob(db, call.session, id) }, // no render: JSON text
      };
    }),
});
```

分页读取也是普通的 query，游标只是一个普通的 input 字段：

```ts
const actions = {
  "log-entries": Action.query({
    description: "Lines an execution logged, oldest first.",
    input: Schema.Struct({
      execution: ExecutionId,
      after: Schema.optionalKey(Schema.Int), // a plain input field; the core knows no cursor
      limit: Schema.optionalKey(Schema.Int),
    }),
    output: Schema.Array(LogEntry),
  }),
};
```

漏写一个 handler、名字和推出来的不一致、对没有声明 `session: true` 的 action 读 `call.session`，这三种错误编译器都会报出来。

### handler 拿到什么，返回什么

```ts
interface Call {
  readonly id: CallId;
  readonly action: ActionName;
  readonly session: SessionId; // SessionId | undefined when the spec has no session: true
  readonly by: Caller; // who chose this action name
  readonly root: Caller; // `by` of the outermost call in the chain
  readonly parent?: CallId; // set for a call made inside another call
}

type Caller = { _tag: "Model" } | { _tag: "Plugin"; id: PluginId } | { _tag: "Client" };

// a handler fails with this; a handler that omits code means "failed"
declare class ActionFailed {
  readonly message: string;
  readonly code?: FailureCode;
}
```

core 把结果统一成 `Outcome`（第 6 节）。每种 `code` 各有一个来源：

- **`failed`**：handler 自己失败，或者崩了。
- **`invalid`**：action 名字不存在、没有提供给模型、input 不合 schema，或者缺 session。
- **`denied`、`skipped`**：`action.call` 的 handler 返回 `Resolve`，比如权限检查、steering。
- **`interrupted`**：run 被中断，或者崩溃恢复时补写。

### 怎么执行一次调用

```mermaid
flowchart TD
  A[模型 / Delegate] --> B{在 context.actions?}
  B -->|否| I[Failure invalid]
  B -->|是| H[action.call]
  C[插件 / 客户端] --> H
  H -->|Resolve| O[Outcome]
  H -->|Proceed| D[解码 input]
  D --> X[执行一次]
  X --> O
  O -->|模型 / Delegate| W[追加 action-result]
  O -->|插件 / 客户端| R[直接返回]
```

```ts
const invoke = (call: Call, input: Json): Effect<Outcome> =>
  Effect.gen(function* () {
    const action = registry.get(call.action);
    if (action === undefined) return failure("invalid", `unknown action ${call.action}`);
    if (action.session && call.session === undefined)
      return failure("invalid", `${call.action} needs a session`);
    const decision = yield* decide(call, input); // action.call handlers; the first Resolve wins
    if (decision._tag === "Resolve") return decision.outcome;
    return yield* decode(action.input, decision.input).pipe(
      // bad input: invalid
      Effect.flatMap((decoded) => action.run(decoded, call)), // exactly once
      Effect.flatMap(encode(action.output)),
      Effect.map((output): Outcome => ({ _tag: "Success", output })),
      Effect.catch(toFailure), // ActionFailed: its code or "failed"; a defect: "failed" and a log line
    );
  });
```

input 在 `action.call` 之后才解码，所以修复参数的插件拿到的是原始 input，能把不合 schema 的参数修好。

### 谁调用，记不记录

- **模型**：`Reply` 里的一个 call。core 执行后追加一条 `Direct` 结果。
- **repl 和 `action_run`**：声明了 `delegates: true` 的 action 拿到 `Delegate`，可以按名字调用：`Delegate.call("read", { path })`，返回 `{ outcome, text }`。名字是模型写的，所以 `by` 是 `Model`，结果作为 `Nested` 追加，`parent` 是外层的调用。
- **插件**：`Actions.call(Job.actions.cancel, { id })`，带类型，返回 output 或者 `ActionFailed`。对方插件必须在 `requires` 里。不写进 transcript。
- **客户端**：RPC 的 `call` 和 `subscribe`（第 16 节），`by` 是 `Client`。不写进 transcript。

规则：

- **两种 action**：query 可以订阅、结果可以缓存、崩溃后可以重放。command 只能 `call`，只有声明了 `replaySafe` 才在崩溃后重放。
- **分页读取**：`after`、`limit` 是插件自己定义的 input 字段，core 不知道游标。带 `limit` 的分页 query 结果有上限，可以交给模型。
- **多余的字段默认拒收**，调用得到 `invalid`。
- **`expose`**：
  - `eager`：provider 把它作为 tool 定义发给模型。
  - `deferred`：action-discovery 把它列进 system，模型通过 `action_run` 调用。
  - `never`：只给插件和客户端用，不进 `context.actions`。
- **`Delegate` 只提供 `context.actions` 里不会再委托的 action**，所以模型选定名字的调用最多嵌套一层。
- **调用链**：插件自己的 `action.call` handler 不处理它自己发起的调用。插件之间互相调用的深度上限是 16。父调用返回以后还在跑的后台工作没有 `parent`，`root` 是发起它的插件。
- **`render` 只返回文字。** 要给模型看图片的 action（read、web fetch、浏览器截图）用 `call.id` 调用 `image_attach`，image 插件在 apply 这条结果时把图片放进 result 消息。

## 12. 打开的 session

```ts
// core private; the value in RcMap<SessionId, OpenSession>
interface OpenSession {
  context: Context;
  lastSeq: Seq; // newest entry already applied; an append at or below it is skipped
  stalls: number; // resume and Error entries since the last progress
  readonly hooks: ReadonlyArray<ContextHook>; // fixed for this open
  readonly queue: Semaphore; // appends apply one at a time, in seq order
}
```

插件能用的 session 接口：

```ts
declare const Sessions: {
  create(input: { id: SessionId; parent?: SessionId; cwd: string }): Effect<void>;
  send(session: SessionId, input: { id: InputId; text: string }): Effect<Seq>; // the core fills `from`
  interrupt(session: SessionId): Effect<void>;
  delete(session: SessionId): Effect<void>; // the session, its children, and their entries
  listOpen(): Effect<ReadonlyArray<{ id: SessionId; lastUsed: number }>>;
  close(ids: ReadonlyArray<SessionId>): Effect<void>;
};
```

规则：

- **打开的 session 放在一个 `RcMap` 里。**
- **只在模型调用期间持有。** 从调用模型到追加它的结果，core 持有这个 session，然后释放。空闲计时从释放时开始，所以它就是“距上一次模型调用的时间”。
- **空闲 5 分钟后关闭。** 5 分钟是 core 里的常数，不做成 config。它和实测的 cache 时长一致：距上次调用不到 5 分钟，cache 命中率是 99.8%；5 到 10 分钟只有 4.9%（实测，Copilot）。
- **关闭以后，下次用到时重新打开**，读到最新的文件。这时 provider 的 cache 本来也已经冷了。
- **插件重载时关闭全部 session**，别的什么都不做。下次打开用的就是新的这组插件。
- **插件可以关闭指定的 session**，比如换了模型、写了压缩摘要，或者想让 session 马上读到刚改的 `AGENTS.md`。正在调用模型的 session 被关闭时，这次调用照常用旧的 Context 跑完，下一次调用重新打开。
- **客户端读 transcript 不会打开 session。** 它们通过 `Transcript` 直接读 `pico.db`（第 17 节）。
- **没有内存上限。** `RcMap` 的 `capacity` 满了以后会让新的打开失败，而不是关闭旧的，所以不用它。旧库里，5 分钟内调用过模型的 session 峰值是 25 个（实测）。以后内存成了问题，再由插件通过 `Sessions.close` 管理。
- 打开很快：旧库最大的 32 MB session 读出并解析约 65 毫秒（实测）。

## 13. 失败、并发、崩溃恢复、中断

**hook 失败**：见第 10 节。

**并发**：

- 一个 session 同一时间只有一个 run。
- hook 不能等待一个 run 结束，否则会死锁。想开始新的工作，就在 hook 之外调用 `Sessions.send`。
- 对一个打开的 session 的追加，按 seq 顺序逐条 apply。

**崩溃恢复**：持久的只有 `pico.db` 和插件的库，内存里的都可以重建。S1 的 seq 1013 到 1015 就是一次恢复：

```text
1013  model-result   {"_tag":"Reply",…,"content":[{"type":"call","id":"c3","action":"bash",…}]}
       （c3 执行时 daemon 崩溃）
1014  resume         {}
1015  action-result  {"_tag":"Direct","call":"c3","outcome":{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}}
```

1. 启动时，core 找出最后一条 run-start 之后没有 run-end 的 session。
2. 对每个这样的 session，先追加一条 `resume`。停滞计数到 5，就追加 `run-end` `Failed`。
3. 看最后一条 `Reply` 里还没有结果的调用。调用是串行执行的，所以只有第一个可能已经开始：
   - 它是 query，或者是声明了 `replaySafe` 的 command：重新执行。
   - 否则追加一条 `interrupted` 结果，告诉模型“可能生效了，也可能没有”。
   - 后面的调用肯定没开始过，照常执行。
4. 如果崩溃发生在调用模型的时候，也就是最后一条不是带调用的 `Reply`，就重新调用模型。
5. 插件在启动时从自己的库恢复状态。

**中断**：

- `Sessions.interrupt` 中断当前 run：模型调用、action 调用和它们的子调用一起被中断。最后一条 `Reply` 里还没有结果的调用，各补一条 `interrupted` 结果，然后追加 `run-end` `Interrupted`。
- action 里分出去的工作随这次调用一起结束。要活得比调用更久，就做成 job。
- **stop 是插件的操作**：它中断 run，再调用 job 插件和 session 插件的 action，取消 job、停掉子 session。core 只看到中断。

**插件重载**用“先停后启”，同一时刻只有一个实例：

1. 中断旧实例正在进行的调用。模型发起的调用，结果写成 `interrupted`。
2. 关闭旧实例的 Scope。
3. 换代码时，从 `require.cache` 删掉这个插件所有的本地模块（key 是真实路径），再重新 import。
4. 启动新实例，关闭全部打开的 session。

在 Bun 1.4.4 上实测过：1000 次重载释放了 999 个旧实例，`?v=n` 的做法每次都泄漏。这不是 Bun 公开承诺的行为，升级 Bun 时要重新验证。

## 14. 依赖

- 插件在 manifest 的 `requires` 里声明依赖。类型从对方的 `/api` 入口导入，这个入口只放数据。
- 调用别的插件的 action 是硬依赖。core 在调用时检查：对方不在 `requires` 里，这次调用作为缺陷失败（`UndeclaredDependency`）。
- 可选的依赖用 `Actions.find(def)`，返回一个 Option。
- 监听别的插件定义的 hook，只需要 import 它的 `/api`，不算依赖。对方被关掉，这个 hook 就不再触发。
- 调用时仍然用 schema 校验 input 和 output。
- 启用哪些插件，由 config 一次算出来：哪些开着，哪些关着、为什么关（比如“需要 X”）。和当前状态比较后，只替换有变化的插件。关掉一个插件前，设置页提示哪些插件会跟着关。

## 15. Config 和热重载

- config 只有一层：全局的 `pico.toml`，由 host 拥有。没有 space 和 profile 层级的 config。
- 判断规则：会提交进 git 的用户意图是 config，写进 TOML；其他都是 state，存进插件自己的库。密钥存在单独的 auth 存储里。
- 运行中的修改走 host 的 action：`config_get`、`config_set`、`config_apply`、`plugins_list`、`plugins_hooks`、`plugins_enable`、`plugins_disable`。
- `config_set` 先用插件的 schema 校验，构建新的插件实例，成功后再写文件（保留注释、检查版本、原子替换）。
- 手改 `pico.toml` 后，重启或执行 `pico config apply` 才生效。apply 校验整个文件，有一处错就整体拒绝，只替换 config 有变化的插件。不监听文件。
- 文件在上次 apply 之后被手改过，`config_set` 失败，提示先 apply。
- 替换插件按第 13 节的“先停后启”进行。

## 16. RPC

```ts
// packages/protocol: the only two verbs the shells and the cli use
interface Rpc {
  call(action: ActionName, input: Json, options?: { session?: SessionId }): Effect<Outcome>;
  subscribe(
    action: ActionName,
    input: Json,
    options?: { session?: SessionId },
  ): Stream<Json, ActionFailed>; // queries only
}
```

automation 面板用这两种方式：

```mermaid
sequenceDiagram
  participant C as 客户端
  participant D as daemon
  C->>D: subscribe(automation_list)
  D-->>C: 当前列表
  C->>D: call(automation_pause)
  D-->>C: ok
  Note over D: automation.db 提交
  D-->>C: 新列表
  C->>D: Interrupt
```

- **`call`**：一问一答，可以调用任何 action。
- **`subscribe`**：只能订阅 query，订阅 command 得到 `invalid`。daemon 先推当前值；query 依赖的 key 失效后重新执行，值变了就推完整的新值。input 相同的订阅共享一次执行。
- **失效**：
  - 插件的库每提交一个写事务，`<插件名>` 失效。query 默认依赖自己插件的 key。
  - query 通过 `Transcript` 读一个 session，就依赖这个 session。core 往这个 session 追加 entry 时，它失效。
  - 只放在内存里的状态（比如流式预览）用 `Keys.changed` 手动失效。
  - 需要更细的粒度时，插件声明 `<插件名>.<key>`。
- **游标不归 core 管。** 订阅的 input 一直不变，所以带 `after` 的订阅，每次推的都是 `after` 之后的全部结果。谁来推进游标，待定。
- **取消订阅**：客户端中断这个流的 fiber。effect/rpc 会自动发送 `Interrupt`，服务端在约 1 毫秒内清理（实测）。连接断开也会清理。客户端被冻住但连接没断时不会清理，所以 daemon 要有自己的空闲超时。
- **服务端结束订阅**：比如你展开一个还在进行的折叠块，run 结束时，服务端推送最终值，然后关闭这个订阅。query 怎么告诉 daemon“这是最终值”，待定。
- 契约在 `plugin-api`，编码在 `protocol`，daemon 负责传输。

## 17. 读 transcript 和搜索

```ts
declare const Transcript: {
  read(session: SessionId, options?: { after?: Seq; limit?: number }): Effect<ReadonlyArray<Entry>>;
  // From the cursor saved in the plugin's own db, through every session, at least once.
  follow(name: string, handler: (entry: Entry) => Effect<void>): Effect<void, never, Scope>;
};
```

- **任何插件都能只读任何 session 的 transcript。** 写入只有 `Sessions.send` 一个入口。
- **`follow` 的游标是全库 seq**，存在插件自己的库里。handler 的写入和游标的更新放在同一个事务里，所以崩溃后不重复也不漏。handler 在事务之外做的事至少执行一次，要能重复执行。
- **不能丢的事实都是 entry。** 插件想知道“run 结束了”“来了一条 input”，就 follow transcript。比如 title 插件 follow 到 run-end 就生成标题，daemon 在中间崩溃也不会漏。
- **模型能不能读别的 session，由插件决定**：不把这个 action 交给模型（从 `context.actions` 去掉），或者在 `action.call` 里拒绝。

### 全库搜索

全库搜索是 `pico/search` 插件。core 不加索引，也不加搜索接口。

```text
<data>/search/search.db
  cursor  seq                                  -- last applied global seq
  docs    FTS5(text, tokenize='trigram')       -- input text and reply text, with session and seq
  texts   session, seq, text                   -- for queries shorter than 3 characters
```

- 插件 follow transcript，把 input 的文字和 `Reply` 的文字写进自己库里的 FTS5 表，游标和索引在同一个事务里更新。
- 对外只有一个 query：`search_query { query, limit }`，返回 session、seq 和一段高亮片段。模型和 UI 用同一个 action。
- 分词器用 `trigram`。默认的 `unicode61` 不切分中文，trigram 搜不到两个字的词，所以少于 3 个字符的查询改用文字表上的 `LIKE`。
- 索引坏了或者要改结构，就删掉 `search.db`，让游标归零重建，不需要 migration。
- session 被删除后，插件要容忍它已经不存在，自己清理对应的行。
- 在旧库上实测：只索引用户和回复的文字，共 14,928 行、2120 万字符，建索引 4.6 秒，`search.db` 99 MB。建好以后查询 0 到 1 毫秒；直接在 `pico.db` 的 JSON 上做子串匹配约 2.1 秒。

## 18. 客户端

- **通用缓存**：外壳的客户端运行时替所有插件缓存数据。query 的结果按 (action, input) 存，离线的 command 放进带幂等键的待发队列。打开页面先显示缓存，再由订阅更新。不用定时器轮询。
- **Effect UI**：插件 UI 用 Effect UI（https://ui.effect.website），版本固定在某个 commit。不先写 React 版本。它的 Query 对应订阅 query。
- **chat 是一个真正的插件**：数据只走 `call` 和 `subscribe`。space、归档、已读位置都是它的 action。
- **外壳**只负责加载插件、导航、设置、配对。
- **先做原型**：用 Effect UI 写 automation 面板，在桌面（Electron）和手机（native 宿主）上跑通，再写 chat。

## 19. 流式和 action 显示

**流式**：

- 流式显示模型的文字和思考过程。action 调用的参数不流式。
- provider 在生成时把片段交给 core，core 把它们作为 event `model.delta` 发出。它是可以丢的内存通知，插件改不了它。
- chat 插件累积这些片段，用一个 query 交给客户端，每一批片段用 `Keys.changed` 触发推送。重连时，这个 query 返回累积的全文。
- 写进 `pico.db` 的 model-result 替换预览。`Error` 也会清掉预览，所以重试前不会留着作废的半段文字。
- 片段攒一段时间再推，大约 50 到 100 毫秒，具体数字要实测。

**action 显示**：

```tree
- 模型的文字（一直可见，流式）
- Working · 1m 12s（默认折叠）
  - 思考过程
  - 一次 action 调用（点开看详情）
- 模型的文字
```

- 折叠时只显示“Working · 计时”，结束后显示“Worked for 计时”。折叠块不知道里面有什么。
- 取数单位是一个折叠块，默认什么都不取。展开时：run 已结束，就 `call` 一次并永久缓存；run 还在进行，就 `subscribe`，折叠起来就取消。
- 单个调用的详情，点开时再取，规则相同。
- 两次 action 调用之间模型说的话一直可见。
- run 失败、被中断、在等用户回答，这些不能藏在折叠里。单个 action 失败留在折叠里，带一个标记。
- 插件可以为自己的 action 提供一行摘要和一个详情组件。没有提供的，显示通用的 input 和结果视图。

## 20. 命名

- **插件 id**：`<scope>/<name>`，全小写 kebab。内置插件用 `pico/`。`<name>` 是目录名，包名是 `@pico/plugin-<name>`。
- **action**：`<name>_<verb>`，两部分都是 kebab，比如 `job_list`、`automation_log-entries`。模型 provider 不允许名字里有点。`read`、`write`、`edit`、`bash` 保留原名，不做特殊检查。
- **hook 和 event**：core 的是 `<阶段>.<动作>`，hook 有 `context.init`、`context.entry`、`action.call`，event 有 `model.delta`。插件的是 `<name>.<hook>`，比如 `compaction.summary-prompt`。不带版本后缀，不兼容的修改换一个新名字。
- **entry kind**：只有 core 的 6 种，用 kebab：`input`、`run-start`、`model-result`、`action-result`、`resume`、`run-end`。插件不定义 entry kind。
- **union 的 tag**：PascalCase，比如 `Direct`、`Proceed`、`Transient`。
- **失效 key**：`<name>.<key>`。
- **config 表头**：`[plugins."pico/automation"]`。
- **数据目录**：`<data>/<name>/`。
- **字段名**：action 的 input 和 output 字段、config 的键用 camelCase，因为它们是 TypeScript 的属性名。kebab 只用在当作字符串匹配的名字上。
- 名字原样写，不做大小写转换：写 `"log-entries"` 就生成 `automation_log-entries`，grep 搜得到。

### 插件目录

- 一个插件一个目录：`src/index.ts`、只放数据的 `src/api.ts`、`AGENTS.md`，测试放在代码旁边。
- 插件的术语和规则写在它自己的 `AGENTS.md` 里。

## 21. 测试

**规则**：

1. 只从公开接口测：插件的 action 和 hook，包的导出。不测私有函数，不断言内部调用顺序。
2. 每个新测试覆盖一条还没被覆盖的行为。先搜已有的测试，能扩展就扩展。类型系统保证的东西不测。
3. 优先用真实代码，其次用 fake。断言状态和输出，不断言“某个函数被调用过”。
4. plugin-api 和存储各有一套契约测试，真实实现和 fake 都跑。
5. 小测试不等真实时间，用 `TestClock`。
6. 修 bug 时，先让测试在修复前失败。期望值写成字面量。
7. 判断测试有没有价值看 mutation 分数，不看覆盖率。
8. 开发时只跑最窄的范围。全量测试在 shipyard 上跑。
9. 定期清理重复的测试。

**执行**：

- lint：测试只 import 被测模块的公开入口和 `plugin-api/testing`；禁止 `vi.mock`、`vi.spyOn`、`toHaveBeenCalled*`；小测试里禁止真实的 sleep 和 timeout。
- 本地 `bun run test` 默认只跑改动过的部分，并限制 worker 数。
- 测试套件：`pluginTest(plugin, script)`，配一个按脚本应答的假模型和内存数据库，再写几个好的范例。
- reviewer 检查“这个测试覆盖了哪条还没被覆盖的行为”。
- 每周一个 automation 找出永远不失败的测试和重复的测试，提出删除建议。

## 22. 仓库和迁移

- 新 pico 在 `usepico/pico` 里从空仓库开始构建。每个 PR squash 成一个 commit 合进 `main`，要经过用户批准。
- 移植旧代码的 PR，在描述里写清楚它来自 `5u4/pico` 的哪些路径和哪个 commit。
- 重写期间，旧仓库 `5u4/pico` 只接受 bug 修复。旧版 pico 照常运行，直到新版能替代它。
- 不兼容旧版本：新 pico 不读旧的 `pico.db`，所有 session 从零开始。旧库留一份备份，供以后研究。
- 移植一个模块时不搬它的旧测试，按第 21 节给新接口写测试。
- 从第一天起保留 typecheck、lint 和一小套冒烟测试：daemon 能启动；用假模型跑完一个 run；能调用一个 action；能加载一个插件 UI 包。
- 建议顺序：plugin-api → core（`pico.db`、Context、循环、action）→ host 和 daemon → RPC 和 `pico-agent` cli → 把产品概念搬进插件 → Effect UI 原型 → chat 插件 → `.agents/skills`（`pico-plugin`、`pico-test`）。

## 23. 待定

- space 归 chat 插件，还是单独做成一个插件。
- 插件的设置和密钥用什么 schema。
- 谁来推进订阅的游标：客户端运行时，还是 action 自己的 state。
- query 怎么告诉 daemon 一个值是最终值，好让服务端结束订阅。
- 正在跑的 action 怎么把进度交给 UI，比如 bash 跑到一半的输出。
- 插件怎么为自己的 action 提供摘要行和详情组件。
- 订阅每次重新执行都经过 `action.call`，开销没测过。
- 一个 action 并行发出多个子调用时，子调用的编号在崩溃重放时可能对不上。
- 流式预览的合并间隔和字节开销。
- Context 里的图片字节占多少内存。
- Effect 的 `EventLog` 模块和这套设计有没有关系。
