# pico 设计

这份文档是 pico 的目标设计，由用户审定。这个仓库（`usepico/pico`）从空仓库开始按它构建 pico，代码按 PR 一步步落地。旧版 pico 在 `5u4/pico`，从那里移植的代码要符合这份设计，旧代码的写法不算先例。

修改这份文档要经过用户同意。实现中遇到文档没写到的地方，或者想做得和文档不一样，先停下来问用户：列出几种做法和各自的优劣，给出推荐。

讲数据的几节先给出具体的形状，再写规则。代码里已有的形状只链接到定义它的文件和符号名，不抄代码；还没实现的写成草图，由实现它的 PR 换成链接。例子都用同一个 session `S1`（id 是 `01KDVDNA006WS0A7AS7VS1T4TR`），它在 `pico.db` 里的样子见第 6 节。例子里的消息、文件和数字都是编的。

## 1. pico 是什么

> pico is an extensible agent harness that runs on your machine. Everything pico does is a plugin
> built on two primitives: actions and hooks.

pico 是一个跑在你自己机器上的、可扩展的 agent harness。pico 的每一个功能都是 plugin，plugin 只用两种原语：action 和 hook。

## 2. 原则

- **plugin 优先。** 新功能先做成 plugin，只依赖 `@pico/plugin-api`。plugin 之间通过对方的 action 交互。
- **core 要小。** 只有 action 和 hook 都做不到时才改 core。改 core 前先问用户。
- **一个概念一个拥有者。** 每张表、每项设置、每个术语，都只属于一个包。别的包通过拥有者的 action 使用它。
- **删除测试。** 一层抽象只有在“删掉它，复杂度会扩散到调用方”时才保留。
- **不兼容过去。** pico 不兼容旧版本的自己：只有一个 `0001` migration，没有兼容旧数据的分支。替换一个实现时，同一个 PR 里迁移所有调用方，删掉旧的路径。
- **只做真正需要的。** 现在没有 plugin 需要的 hook、选项和功能都不加。真有需要时，再在合适的位置加。

## 3. 分层

> pico 正在迁移到微内核：新的 `packages/kernel-api` 和 `packages/kernel` 建在旧代码旁边，切换的 PR 再删掉 `core`、`plugin-api` 和 `plugins/models`。kernel 的目标设计见 [kernel.md](kernel.md)，这份文档里讲 core 的部分在切换前仍然描述正在运行的代码。

```tree
- packages
  - plugin-api: plugin 和 core 之间的契约
  - core: 循环、action、hook、transcript
  - host: 组装 plugin、config、模型
  - sqlite: 用 SQLite 存数据的 plugin 可以用的辅助包，不是契约
  - protocol: daemon 和客户端之间的线上协议
- plugins/*: 所有功能
- apps
  - daemon: 进程、传输、relay、鉴权
  - desktop / mobile: 外壳
  - cli: pico-agent 命令，pico 是它的别名
- crates
  - supervisor: 启动、停止、重启 daemon
```

各层能 import 什么：

- **`plugin-api`**：不依赖其他 pico 包。它的每一个导出都是对 plugin 作者的承诺。它只放和 core 打交道的东西：session、Context、action、hook，以及操作这些东西的 helper，比如 `State.of`、`System.put`、`Messages.set`。存储、migration 这类 plugin 自己的事不放进去。
- **`core`**：只依赖 `plugin-api`。
- **`host`**：依赖 `core` 和 `plugin-api`。它只做组装和策略，不放功能逻辑。
- **`protocol`**：只依赖 `plugin-api`。只有 daemon、外壳和 cli 会用它。它还放着读 supervisor 控制 socket 的客户端和 status 的 schema（第 15 节“客户端”），cli 和 `pico/daemon` 共用。
- **`sqlite`**：不依赖其他 pico 包。它打开调用方给的 plugin 数据目录里的 SQLite 文件，处理 pragma 和 migration。用别的存储的 plugin 不用它。
- **plugin**：在 pico 的包里，只 import `@pico/kernel-api`、`@pico/plugin-api`、`@pico/sqlite` 这类辅助包，以及其他 plugin 的 `/api` 入口。plugin 的测试和它 `test/` 下的测试辅助文件还可以 import `@pico/kernel`，在真的 kernel 上跑 plugin。
- **`apps/*`**：依赖 `host` 和 `protocol`。客户端通过 action 使用功能。`apps/daemon` 另外依赖 `plugin-api` 和内置 plugin 的主入口：它定义 `pico/pico` 和 `pico/daemon`（第 15 节），把内置 plugin 的列表交给 host。cli 每次调用都是一个新进程，不载入 core，也不载入 plugin 的代码。
- **`crates/supervisor`**：独立的 Rust 程序，不依赖任何 pico 包。cli 和 `pico/daemon` plugin 通过它的控制 socket 使用它（第 15 节）。

### core 只负责四件事

1. **循环**：载入 session，建出 Context，调用模型，执行模型要的 action。
2. **action**：注册和调用 action，决定模型能调用哪些。
3. **hook**：按顺序运行 handler，handler 失败时跳过它。
4. **transcript**：把 session 和 entry 写进 `pico.db`，崩溃或重启后恢复 run。

core 不知道 space、profile、标题、归档、图片、页面、job 和模型选择，也不读任何 config。

### `packages/contracts` 拆分后去哪

- ID 和内容类型（`SessionId`、`ActionName`、`ModelRef`、`Usage`、文字和图片内容）：`plugin-api`。
- plugin 的设置表单：`plugin-api`。
- 线上协议（握手、协议版本、`call`、`subscribe`、上传、配对、plugin 包下载）：`protocol`。
- chat 的同步形状（turn、侧边栏、已读位置）：chat plugin。
- Profile：session plugin，暂定（第 23 节）。
- markdown：display plugin。
- restart：supervisor 和 `pico/daemon` plugin。
- Presentation：删掉，由 plugin 提供的 action 详情组件代替（见第 19 节）。

拆完以后删掉 `packages/contracts`。

## 4. 谁拥有什么

- **标题**：title plugin。
- **space、归档、已读位置、turn**：chat plugin。space 是否单独做成 plugin，待定。
- **profile、`spawn_key`、子 session 和它们的汇报**：session plugin。profile 以后是否单独做成一个 plugin，待定。
- **模型选择、模型角色（`[plugins."pico/models"]`）、调用模型**：模型 provider plugin `pico/models`。
- **图片**：image plugin。
- **回复里的 HTML 页面**：page plugin。
- **job**：job plugin。
- **压缩**：compaction plugin。
- **全库搜索**：search plugin。
- **历史和数据的回收**：plugin。
- **config（`pico.toml`）**：host。`pico/pico`、设置页和 cli 经 host 自己的 `pico/config` 和 `pico/plugins` 读写它（第 15 节）。
- **daemon 进程的启动、停止和重启**：supervisor。`pico/daemon` plugin 把重启交给 UI 和 `pico/pico`。
- **模型操作 pico**（读和改 config、列出和开关 plugin、重启）：`pico/pico`，默认关，用户打开它以后模型才有这些 action（第 15 节）。
- **按规则拦下调用**：guard plugin。

core 只拥有 `pico.db` 里的三张表：`sessions`、`entries`，以及 Effect 的 Migrator 记录 migration 的 `effect_sql_migrations`。

## 5. 术语

这里只列 core 的术语。plugin 自己的术语写在 plugin 目录的 `AGENTS.md` 里。

- **Action**：plugin 定义的、有名字的能力。分两种：query 只读，command 会写。pico 里只有 action，没有 tool 这个概念。
- **Tool**：模型 provider 把 action 交给模型时用的格式。
- **Hook**：循环里的一个位置，plugin 在这里改变一个值。
- **Event**：core 在事情进行中发出的内存通知，比如模型输出的流式片段。它可能丢失。不能丢的事实是 entry。
- **Session**：一段 agent 对话。transcript 不记 session 之间的父子关系，需要它的 plugin（比如以后的 subagents）自己存（第 6 节）。
- **Input**：唤醒 session 的那条 entry。它记录是哪个 plugin 发的，core 不解读它。
- **Run**：session 被唤醒一次所跑的循环。它调用模型，执行模型要的 action，再调用模型，直到模型给出不带 action 调用的回复，或者 run 被中断。
- **Entry**：`pico.db` 里 transcript 的一行，用全库递增的 `seq` 标识。
- **Context**：一个 CachedSession 在内存里的完整状态，可以直接交给模型 provider。core 和 plugin 从 entry 一条条建出它。
- **CachedSession**：core 缓存在内存里的 session，里面有它的 Context。用到时载入，空闲 5 分钟后逐出。逐出不中断 run，也不丢数据。
- **Core**：循环、action、hook 和 transcript。
- **Host**：把 plugin、config 和模型组装成一个运行中的 pico。
- **Plugin**：一组 action、hook handler、设置和 UI。

## 6. pico.db

`pico.db` 只放 transcript，只有 core 写它。

> 新 kernel 上的 transcript 是 `pico/transcript` plugin（[plugins/transcript](../plugins/transcript)，action 见 [api.ts](../plugins/transcript/src/api.ts) 的 `TranscriptApi`），它把数据放在自己数据目录里的 `transcript.db`（[0001-transcript.ts](../plugins/transcript/src/migrations/0001-transcript.ts)）。它是通用的 entry 存储，不知道 input、run 和模型。和下面的 `pico.db` 比，有这些不同：
>
> - `sessions` 没有 `parent_id`，session 之间没有父子关系，需要的 plugin 自己存一张表；删除只删一个 session 和它的 entry。`list` 按 id 列出所有 session。
> - entry 有 `kind`、可选的 `key` 和任意 JSON 值的 `data`。transcript 不解读 `kind`。`key` 在一个 session 里唯一（`entries_session_key`），不带 key 的 entry 不受这个限制。transcript 不记 `from`，也不记 input id。
> - 写入只有 `write { session, entries, expect? }` 一个入口。一次写的 entry 要么全部写进去，要么一条都不写，按给出的顺序拿到递增的 seq。session 里已经有其中某条 entry 的 key 时，答 `Duplicate { key, seq }`，什么也不写，所以重发是安全的。带 `expect: { last }` 时，只有这个 session 最后一条 entry（任何 kind）的 seq 还等于 `last` 才写，`null` 表示 session 里还没有 entry；不等就答 `Conflict { last }`，什么也不写。不带 `expect` 就不看 session 里有什么。检查的顺序是 `NoSession`、`Duplicate`、`Conflict`：key 已经存在的写入永远写不进去，重发的一方一次调用就拿到确定的答案。
> - `read` 多了 `where`，现在只有 `{ _tag: "In", field: "kind", values }`，用 `entries_session_kind_seq` 索引；`field` 只能是列，不能是 `data` 里的 JSON 字段。`read` 返回 `{ entries, last }`，`last` 是这个 session 最后一条 entry 的 seq，不受 `where`、`after`、`before`、`order`、`limit` 影响，和 `entries` 出自同一个快照；session 没有 entry 或不存在时是 `null`。
> - 下面讲 run 的部分（run-start、model-result、action-result、resume、run-end、`entries_run_marks` 和“run 没有 id 列”的规则）在新 kernel 上归 `pico/loop`（[plugins/loop](../plugins/loop)，action 和 entry 的 schema 见 [api.ts](../plugins/loop/src/api.ts) 的 `LoopApi`）：entry 的 schema 和 run 的规则都由它定义。它的第一版不给模型工具，所以不写 action-result；模型用的 `model` 由 `create` 写成一条 key 为 `model` 的 entry，input 用 input id 作 key。它先 `read`，在自己的代码里判断，再带 `expect.last` 调用 `write`，答 `Conflict` 就重读、重新判断。`expect` 比较的是整个 session 最后一条 entry，不只是 run-start 和 run-end：一个 run 读完 session、正要写 run-end 时，如果中间来了一条 input，这次写必须冲突，不然这条 input 没有 run 处理。
>
> 第 6 步切换以前，正在运行的 core 仍按这一节使用 `pico.db`，数据在那一步搬进 `transcript.db`。

表和索引是 `sessions`、`entries`、`entries_session_seq`、`entries_run_marks`（[packages/core/src/migrations/0001-transcript.ts](../packages/core/src/migrations/0001-transcript.ts)）。

entry 的形状是 `Entry`、`ModelResult`、`ActionResult`、`RunEnd`（[packages/plugin-api/src/entry.ts](../packages/plugin-api/src/entry.ts)），里面用到 `ModelRef`、`Usage`、`ModelError`（[packages/plugin-api/src/model.ts](../packages/plugin-api/src/model.ts)），`CallPart`（[packages/plugin-api/src/content.ts](../packages/plugin-api/src/content.ts)）和 `Outcome`（[packages/plugin-api/src/call.ts](../packages/plugin-api/src/call.ts)）。

S1 在 `pico.db` 里的样子。你先问打印机为什么打印不了，再发了一张打印机管理页面的截图。第二个 run 里遇到一次限流，还碰上一次 daemon 崩溃。

```text
sessions
  01KDVDNA006WS0A7AS7VS1T4TR  cwd=~/.pico/work/01KDVDNA006WS0A7AS7VS1T4TR  created_at=1767225600000

entries
seq   kind           data
1001  input          {"id":"01KDVDNAZ9GMVY4WD7SY5WWXHK","from":"pico/chat","text":"办公室的打印机突然打印不了了，怎么回事"}
1002  run-start      {}
1003  model-result   {"_tag":"Reply","model":{"provider":"anthropic","model":"claude-sonnet-4.5","effort":"high"},"seen":1002,
                      "content":[{"type":"thinking","text":"…"},{"type":"call","id":"c1","action":"bash","input":{"command":"lpstat -p"}}],
                      "stop":"end","usage":{"input":12,"output":240,"cacheRead":18000,"cacheWrite":900}}
1004  action-result  {"_tag":"Direct","call":"c1","outcome":{"_tag":"Success","output":{"exitCode":0,"stdout":"printer Office_Laser disabled - unable to connect to printer"}}}
1005  model-result   {"_tag":"Reply",…,"seen":1004,"content":[{"type":"text","text":"打印机在队列里被停用了，可能是连不上打印机。"}],…}
1006  run-end        {"_tag":"Done"}
1007  input          {"id":"01KDVDNAZFKHP1DQ6EJXHTHPZS","from":"pico/chat","text":"这是打印机的管理页面，你帮我处理一下"}
1008  run-start      {}
1009  model-result   {"_tag":"Reply",…,"seen":1008,"content":[{"type":"call","id":"c2","action":"repl","input":{"code":"await pico.call('read', {path: 'cups.log'})"}}],…}
1010  action-result  {"_tag":"Nested","call":"c2/1","parent":"c2","action":"read","input":{"path":"cups.log"},"outcome":{"_tag":"Success","output":{"text":"connection refused","lines":1}}}
1011  action-result  {"_tag":"Direct","call":"c2","outcome":{"_tag":"Success","output":{"stdout":"connection refused"}}}
1012  model-result   {"_tag":"Error","model":{…},"seen":1011,"error":{"_tag":"Transient","message":"429 Too Many Requests","after":2000}}
1013  model-result   {"_tag":"Reply",…,"seen":1012,"content":[{"type":"call","id":"c3","action":"bash","input":{"command":"cupsenable Office_Laser"}}],…}
       （c3 执行时 daemon 崩溃）
1014  resume         {}
1015  action-result  {"_tag":"Direct","call":"c3","outcome":{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}}
1016  model-result   {"_tag":"Reply",…,"seen":1015,"content":[{"type":"text","text":"打印机拒绝连接，……"}],…}
1017  run-end        {"_tag":"Done"}
```

规则：

- **只有 core 写。** plugin 写进 transcript 的唯一入口是 `Sessions.send`，它追加一条 input。plugin 自己的数据放在 plugin 自己的库里（第 7 节）。
- **session 的 `id` 由调用方选**，是一个 ULID（`Sessions.create`，第 12 节）。
- **只追加。** 唯一的例外是删除 session：在一个事务里删掉这个 session 和它的 entry。旧 core 还会删掉它的子 session，`pico/transcript` 不会。
- **不用 `CHECK`。** `data` 是 JSON，每种 kind 一个 schema。kind 和 data 由 Effect Schema 在读写 `pico.db` 的边界解码。新增一种 kind 不需要 migration。`NOT NULL`、外键和 `STRICT` 保留。
- **已提交的 `seq` 全库递增，不重用。** `AUTOINCREMENT` 保证删掉最新的行以后，seq 也不会被重新分配。回滚的插入用过的 seq 可能被下一条 entry 用上；回滚的行谁也没读到过，所以没人看得出来。SQLite 同一时间只有一个写事务，所以先提交的 entry 的 seq 一定更小，按 seq 往后读的游标不会漏。一个 session 内部的顺序就是 seq 的顺序，中间有空洞没关系。
- **读不到没提交的行。** core 只用一个连接访问 `pico.db`，事务从开始到提交或回滚一直占着这个连接，所以别的 fiber 的读要等它结束才执行，读到的只有已经提交的行，回滚的行谁也读不到。
- **run 没有 id 列。** 一个 session 同一时间只有一个 run，所以一条 run-start 到它后面那条 run-end 之间的 entry 都属于这个 run。run 的 id 就是它 run-start 的 seq。
  - core 只在没有 run 在跑时追加 run-start。
  - 代价是一个 session 不能同时跑两个 run。要并行的工作放进另一个 session。
  - 查一个 run 的 entry 要按 seq 范围查，`entries_session_seq` 索引够用。
  - 查哪个 run 开着，只读这个 session 最后一条 run-start 或 run-end：`WHERE session_id = ? AND kind IN ('run-start', 'run-end') ORDER BY seq DESC LIMIT 1`。`entries_run_marks` 只收这两种 entry，所以这次查询不随 run 变长而变慢。查询要写出同样的 `kind IN (…)` 条件，SQLite 才会用这个索引。run 每写一条 entry 都要查一次（第 9 节）。
- **input**：
  - `id` 是发送方生成的 ULID。`Sessions.send` 在一个 `pico.db` 写事务里先查这个 id 写过没有：写过就返回那一条的 seq，不追加第二次，哪怕 text 不同。
  - `from` 由 core 填写，是调用 `Sessions.send` 的 plugin id。你打的字经过 chat plugin，所以是 `pico/chat`。
  - 附件、斜杠命令的含义、“这是哪个 job 的报告”这类细节，存在发送它的 plugin 的库里，用 `id` 关联。
- **model-result** 是 provider 返回的原始结果。它先写进 `pico.db`，plugin 才看得到它，所以 plugin 改不了磁盘上的内容。
  - 失败的模型调用也是一条 entry（`Error`）。它的 `error` 分三种：`Transient` 是限流、5xx 或网络错误，可以带 `after`，即建议等多少毫秒再试；`Overflow` 是 Context 太长；`Rejected` 是其他拒绝，可以带状态码 `status`。
  - `model` 记下是哪个模型给的这个结果。provider 回放历史时要用到它：思考数据由 provider 签名，绑定在模型上。
  - `seen` 是这次调用发出请求时，这个 session 最后 apply 的 entry 的 seq（CachedSession 的 `lastSeq`），由 core 记下。模型生成期间到达的 input，seq 比 `seen` 大、比这条回复小，模型没有看到它。apply 时把它排到这条回复和它的结果后面（第 8 节）。
  - `native` 放 provider 回放时要用的不透明数据，比如 OpenAI 加密的推理内容。core 从不读它。
  - `usage` 只有 provider 给的 4 个数：没命中 cache 的输入、输出、cache 读、cache 写。provider 没给的数写 0。费用由 provider plugin 自己算、自己存。
- **action-result** 只存结构化的 `outcome`。给模型看的文字，在 apply 时由 action 的 `render` 生成（第 8 节）。
  - `Direct`：模型直接发起的调用。action 名字和 input 已经记在 model-result 里，这里只记结果。
  - `Nested`：在另一个调用里执行、名字由模型写的代码选定的调用，比如 repl 里的 `pico.call("read", ...)`。它自己带着 `parent`、`action` 和 `input`。模型读不到它，UI 展开父调用时显示它。
- **正在跑的调用没有 entry。** model-result 里有一个 call、还没有对应的 action-result，就说明它还在跑，或者 daemon 在它跑的时候崩溃了。界面上的“正在跑”是实时预览。
- **resume**：daemon 重启后接着跑一个没结束的 run 之前，先追加这一条。它不开始新的 run，所以 run-start 和 run-end 一一对应。
- **run-end** 是一个 union：`Done` 不带错误，只有 `Failed` 带错误。单个 action 失败记在它的 action-result 里，run 照样可以是 `Done`。
- **不存的东西**：系统提示、action 列表、plugin 数据。它们在载入 session 时由 plugin 重新算出来，或者存在 plugin 自己的库里。

## 7. plugin 自己的库

- **每个 plugin 一个数据目录** `<data>/<name>/`，由 host 分配，plugin 用 plugin-api 的 `PluginData.dir` 拿到它。里面放什么、用什么存储，由 plugin 自己决定。
  - 用 SQLite 的 plugin 可以用 `@pico/sqlite`：`Sqlite.open(file, migrations)`（[packages/sqlite/src/database.ts](../packages/sqlite/src/database.ts)）打开 plugin 传进来的库文件 `file`，一般在 plugin 自己的数据目录里，比如 `` `${dir}/models.db` ``。文件名由 plugin 定，不取自目录名，所以 host 把目录叫什么都不影响。一个文件一个连接：同一个进程里，第一次打开的连接还在时再打开同一个文件是缺陷，`Sqlite.open` 拒绝，按文件的设备号和 inode 判断，所以经过符号链接或硬链接的另一个名字也算同一个文件（SQLite 给每个名字各开一个 `-wal`，两个连接可能弄坏这个库）；它设好和 `pico.db` 一样的 pragma（WAL、`synchronous = FULL`、外键），跑完 migration 才交给 plugin。第一个用它的是 `pico/models` 的 `models.db`；`pico/transcript` 的 `transcript.db` 也用它，打开后另外开了 `secure_delete`，删掉的 session 的文字不留在空闲页里；`delete` 删掉一个 session、提交以后，再在同一个连接上跑一次 `PRAGMA wal_checkpoint(TRUNCATE)`，清空 `-wal`，因为 SQLite 自动做的 checkpoint 是 PASSIVE，不会清掉 `-wal` 里留着这段文字的旧帧。库外有别的连接正在读时，这次 checkpoint 答 busy，`delete` 照样成功，这些帧等下一次 checkpoint 再清（[plugins/transcript/src/sessions.ts](../plugins/transcript/src/sessions.ts)）。
  - 想让界面实时看到数据变化的 plugin，自己写一个 stream query，在自己写完数据以后推出新值（第 16 节）。
- **卸载 plugin 就是删掉它的目录。** `pico.db` 不受影响。
- **用 transcript 里的 id 关联数据**：session id、input id、call id 或 seq。
- **先写 plugin 数据，再写它关联的 core entry。** 比如 chat 发一条带图的消息：先调用 `image_attach` 写图片那一行，再调用 `Sessions.send` 写 input。两步之间崩溃，只会留下一行没人用的图片记录。用同一个 input id 重发，也不会重复。
- **没有跨库事务。** plugin 里按 session 存的数据要容忍 session 已经不存在，由 plugin 自己清理。
- **回收是 plugin 的策略。** 什么时候删历史、删哪些、图片文件什么时候删，都由 plugin 决定。core 只提供“删除一个 session”。
- **所有资源都挂在 plugin 的 Scope 上**，不留全局状态。

## 8. Context

Context 的形状是 `Context`、`Message`（[packages/plugin-api/src/context.ts](../packages/plugin-api/src/context.ts)），里面用到 `ActionSpec`（[packages/plugin-api/src/action.ts](../packages/plugin-api/src/action.ts)）和 `Part`、`Text`、`Thinking`（[packages/plugin-api/src/content.ts](../packages/plugin-api/src/content.ts)）。

- `model` 由 plugin 设置，core 按它的 `provider` 选 provider（第 9 节）。
- `state` 是 plugin 在这次载入里的记忆，provider 不发送它（第 10 节“规则”）。

S1 在写出 seq 1016 的那次模型调用之前，Context 是这样：

```jsonc
{
  "session": {
    "id": "01KDVDNA006WS0A7AS7VS1T4TR",
    "cwd": "~/.pico/work/01KDVDNA006WS0A7AS7VS1T4TR",
  },
  "model": { "provider": "anthropic", "model": "claude-sonnet-4.5", "effort": "high" },
  "system": [
    { "key": "pico/base", "text": "You are pico…" },
    { "key": "pico/instructions", "text": "<file path=\"~/.pico/user/AGENTS.md\">…</file>" },
    { "key": "pico/skills", "text": "# Skills\n- pdf: …" },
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
      "parts": [{ "type": "text", "text": "办公室的打印机突然打印不了了，怎么回事" }],
    },
    {
      "role": "assistant",
      "seq": 1005,
      "parts": [{ "type": "text", "text": "打印机在队列里被停用了，可能是连不上打印机。" }],
    },
    {
      "role": "user",
      "seq": 1007,
      "parts": [
        { "type": "image", "mime": "image/png", "data": "<bytes>" },
        { "type": "text", "text": "这是打印机的管理页面，你帮我处理一下" },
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
      "parts": [{ "type": "text", "text": "connection refused" }],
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
  "state": {
    "pico/agent-fold": { "index": 1008 },
    "pico/instructions": { "chain": ["~/.pico/user"], "attached": {} },
  },
}
```

（assistant 消息里的 `model` 字段为了篇幅省略了。）

从例子里可以看出：

- run 2 开始时（1008），agent-fold 折叠了 run 1：删掉 1003 和 1004，也删掉 run 1 开始时附上的 INDEX.md 快照（1002），只剩你的消息和最终回复。
- 截图是 image plugin 放在 1007 那条消息前面的。
- 1008 是 agent-fold 在 run 2 开始时附上的新 INDEX.md 快照。
- 1010（`Nested`）、1012（`Error`）、1014（`resume`）不产生消息。
- system 的顺序就是各 plugin `context.init` 的执行顺序。

### 怎么建出来

```mermaid
flowchart TD
  G[用到 session] --> O{已载入?}
  O -->|否| R[读出全部 entry]
  R --> I[各 plugin context.init]
  I --> F[逐条 apply]
  F --> C[(Context)]
  O -->|是| E[读出 lastSeq 之后的 entry]
  E --> A[按 seq 补 apply]
  A --> C
  N[追加 entry] --> W[只写 pico.db]
  W -.->|下次取出时读到| E
```

- **载入**：从 `pico.db` 读出这个 session 的全部 entry。先建一个空的 Context：`session` 来自 `sessions` 表，`actions` 是注册表里 `expose` 不是 `never` 的全部 action，按名字排序。然后按 hook 顺序跑每个 plugin 的 `context.init`，再按 seq 顺序对每条 entry 做一次 apply，记下最后 apply 的 seq（`lastSeq`）。
- **追加**：只写进 `pico.db`。循环下一次取出这个 CachedSession 时，按 seq 从 `pico.db` 读出 `lastSeq` 之后的 entry，逐条 apply，然后才调用模型。所以 apply 的顺序一定是提交的顺序；载入期间提交的 entry，下一次取出时也会补上。持有 session 的那次模型调用，在释放前也这样补 apply 到它自己写的 model-result，用来判断 `changed`（第 9 节）。
- **apply**：core 先把这条 entry 转换成消息，然后按 hook 顺序跑每个 plugin 的 `context.entry`。每个 plugin 拿到前一个 plugin 改完的 Context。`context.init` 或 `context.entry` 的 handler 失败时，丢掉它的改动，用它之前的 Context 继续（第 10 节）。

载入和 apply 在 `contextBuilder`（[packages/core/src/session-context.ts](../packages/core/src/session-context.ts)），core 自己的转换在 `coreApply`（[packages/core/src/core-apply.ts](../packages/core/src/core-apply.ts)），按顺序跑 hook 在 `runInit`、`runEntry`（[packages/core/src/context-hooks.ts](../packages/core/src/context-hooks.ts)），取出时补 apply 在 `sessionCache`（[packages/core/src/session-cache.ts](../packages/core/src/session-cache.ts)）。

core 自己的转换：

- **input**：变成一条 user 消息，放在最后。例外：最后一条 assistant 消息的调用还没有全部出结果时，这条 user 消息排在这些结果后面，因为 provider 要求带调用的 assistant 消息后面紧跟它的全部结果。
- **model-result 的 `Reply`**：变成一条 assistant 消息。seq 比它的 `seen` 大的 user 消息是模型生成期间到达的，模型没看到它们，所以挪到这条回复和它的全部结果后面。
- **model-result 的 `Error`**：不产生消息。
- **action-result 的 `Direct`**：变成一条 result 消息。
  - 成功时，文字来自 action 的 `render(output)`。没有 `render`、定义它的 plugin 没有启用、或者旧的 output 按新 schema 解码失败时，用 output 的 JSON。
  - 失败时，文字是 `code: message`。
- **action-result 的 `Nested`、run-start、resume、run-end**：不产生消息。

`seen` 的例子：把 S1 改一下，假设 1012 限流之后、重试的那次模型调用还在生成时，你又发了一句话。

```text
1012  model-result   {"_tag":"Error",…,"error":{"_tag":"Transient",…}}
       （重试的模型调用开始，请求里最新的 entry 是 1012）
1013  input          {"id":"01KDVDNAZN71ES3RWHN8YMBPG7","from":"pico/chat","text":"顺便看看扫描仪还能不能用"}
1014  model-result   {"_tag":"Reply",…,"seen":1012,"content":[{"type":"call","id":"c3","action":"bash",…}]}
1015  action-result  {"_tag":"Direct","call":"c3","outcome":{"_tag":"Success","output":{"exitCode":0,"stdout":""}}}
```

- 如果按 seq 排，你的消息在这次回复前面，看起来像模型读过你的要求，却没理会，去重新启用了打印机。
- 1014 的 `seen` 是 1012，所以 core 知道模型没看到 1013，把它挪到后面：assistant@1014（调用 c3）、result@1015、user@1013。下一次模型调用看到的就是真实发生的顺序，接着处理你的新要求。
- 1013 不打断 c3。run 中途到达的 input 只进入下一次模型调用（第 9 节）。要停下，用中断。
- 1013 必须马上写进 `pico.db`，不能先压在内存里等模型调用结束：崩溃了不能丢，run 结束时也要靠它判断有没有等着的 input。所以需要 `seen` 记下模型当时看到了哪里。

规则：

- **同一次载入里，重放和实时追加的结果必须相同。** 两条路走的是同一个 apply。只有当时才知道的信息，要存进 entry（比如 `seen`）或 plugin 自己的库（比如 agent-fold 的快照）。这条保证以 handler 都成功为前提：一个 handler 这次失败、下次载入时成功，两次的 Context 就不同。这只影响 prompt cache 和模型以后看到的内容，transcript 不变。
- **context hook 可以写自己的库，但每条数据只写一次。** 用正在 apply 的 entry 做键：没有这一行，就算出来写进去；有，就直接读。比如 compaction 在 apply 一条 `Overflow` 时生成摘要，以这条的 seq 为键存下，以后每次载入都读出同一份摘要。被关掉的 run 的 fiber 可能还在跑 hook，同时下一个 run 在 apply 同一条 entry（第 13 节“并发”），两边都可能没读到这一行、都算一遍，所以写的时候用保留已有行的插入（比如以这条 entry 为键的 `INSERT ... ON CONFLICT DO NOTHING`），再把这一行读回来，每次 apply 都用第一个写进去的值。
- **context hook 不能往 `pico.db` 追加 entry。** 追加的 entry 又会被 apply，重新载入时还会再追加一次。plugin 想让 session 继续工作，就在 hook 之外调用 `Sessions.send`。
- **载入时可以刷新的内容，从文件读；必须和当时一致的内容，存在 plugin 的库里。** `AGENTS.md` 和 skills 每次载入都读最新的文件。INDEX.md 快照和压缩摘要存在 plugin 的库里。
- **Context 是完整的。** provider plugin 只把它翻译成请求格式，请求的内容不再取自别的库或文件。唯一的例外是凭证：`pico/models` 每次调用都读一遍 omp 的 `agent.db`，看它有没有变，只读不写（第 10 节和第 15 节）。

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
  D -->|有等着的 input| S
```

循环在 `runs`（[packages/core/src/runs.ts](../packages/core/src/runs.ts)），重试的等待和停滞上限在 `retryOf`、`stalledAt`（[packages/core/src/retry.ts](../packages/core/src/retry.ts)）。启动时的恢复先写一条 `resume` entry，再用同一个 `stalledAt` 判断有没有到停滞上限，这一步在 `resume`（[packages/core/src/recovery.ts](../packages/core/src/recovery.ts)）。

- **只在模型调用期间持有 session。** 循环从调用模型到追加它的 model-result 持有这个 CachedSession，执行 action 时不持有（第 12 节）。这次调用看到的 Context 和 `seen` 在持有时取出；之后执行这条回复里的调用时，检查“提供给模型的 action”用的也是这份 Context 的 `context.actions`。
- `changed` 表示 apply 这条 entry 时，有 plugin 改了 `model`、`system`、`actions` 或 `messages`。core 只看对象是不是同一个，不做深比较。
- `seen` 由 core 在发出请求前记下（CachedSession 的 `lastSeq`），不靠 provider 填。
- `end` 是 run 结束的唯一出口，只用一个写事务：先确认这个 run 还开着，再给最后一条 `Reply` 里还没有结果的调用各补一条 `interrupted` 结果，写 run-end，然后看有没有等着的 input，需要时写下一条 run-start。调用都在下一次模型调用之前执行完，所以只有最后一条 model-result 是 `Reply` 时才会有没有结果的调用；`end` 只读这条 model-result 和它之后的 entry，不解码整个 run，事务很短。任何一条结束的路，都不会留下没有结果的调用；崩溃也不会留下补了结果、却没有 run-end 的 run。
- **provider 注册**：provider plugin 在 setup 里用 `Providers.register(name, provider)` 登记自己。循环用 `callProvider`（[packages/core/src/providers.ts](../packages/core/src/providers.ts)）调用名字等于 `context.model.provider` 的那个 provider。两个开着的 plugin 登记同一个名字是冲突（`DuplicateProvider`），和 action 重名一样按第 14 节“冲突”处理：所有 setup 跑完以后，core 关掉冲突里的 plugin 目录，内置 plugin 和 host 的 plugin 留下。`pico/models` 是内置 plugin，它为 pi-catalog 随包带的离线目录里、至少有一个它支持的模型的 provider 各登记一个 provider（pi-catalog 19.4.7 的 86 个名字里有 77 个），这些名字都归它：登记了其中某个名字的 plugin 目录被关掉，原因是 `DuplicateProvider`，`pico/models` 照常开着。另外 9 个名字（比如 `cursor`、`antigravity-cli`、`gitlab-duo-agent`）的模型它都不支持（第 10 节），这些名字留给别的 provider plugin。plugin 最后没有开着，它登记的 provider 也不算。plugin 不能调用 provider：`Providers` 和 `Hooks` 一样只在 setup 里有，handler 拿不到它。循环以外要调用模型（比如 compaction 生成摘要），走 models plugin 的 action。
  - 接口是 `Providers`、`Provider`、`ProviderResult`（[packages/plugin-api/src/providers.ts](../packages/plugin-api/src/providers.ts)）。`Provider` 的 `call` 是一次模型调用，用登记它的 plugin 的服务运行。它返回 `ProviderResult`，也就是不带 `model` 和 `seen` 的 `Reply` 或 `Error`，这两个字段由 core 填。

规则：

- **唤醒**：唤醒 session 的唯一方式是追加一条 input。session 没有 run 在跑时，core 追加 run-start，开始一个 run。
- **一个 session 同一时间只有一个 run。** 有没有 run 在跑，看 `pico.db` 里这个 session 最后一条 run-start 或 run-end 是哪一种（`entries_run_marks` 索引），内存里不另记。写 input、没有 run 在跑时写 run-start，这两件事在一个 `pico.db` 写事务里做；`end` 在另一个写事务里做（见上）。SQLite 同一时间只有一个写事务，所以两个同时到达的 input 只会开始一个 run，run 结束的那一刻到达的 input 也不会被漏掉。这两个事务只包住几次读写库，不包住 apply 和模型调用。上一个进程留下没结束的 run 时，`send` 只写 input，由启动时的恢复接上（第 13 节）。
- **run 写库前确认自己还开着。** run 写的每一条 entry（model-result、模型发起的调用的 action-result、补的 `interrupted`、`resume`、run-end，以及 `end` 写的下一条 run-start），都在写它的那个事务里先确认：这个 session 最后一条 run-start 或 run-end，就是这个 run 的 run-start。确认不通过就什么也不写，这个 run 的 fiber 安静退出，不写 run-end。每一步开始（载入 Context、跑 hook 之前）、每次调用模型、每次执行一个调用之前，run 也这样确认一次，所以关掉的 run 不会再开始下一步：不再载入 Context 或跑 hook，不再调用模型，也不再执行还没开始的调用。中断和删除靠这一条：它们先在库里关掉 run，之后到的写入都会被拒绝，之后的步骤也不会开始（第 13 节）。
- **run 中途到达的 input**，进入下一次模型调用的 Context。它不打断正在跑的调用，也不跳过这次回复里还没执行的调用。这条 input 可能是补充、纠正，也可能是一件要一起做的新事，由模型判断。要停下正在做的事，用中断。
  - 模型要等手头的调用结束，才看到这条 input。要跑很久的工作交给 job，模型就能很快回来看新消息。
- **等着的 input**：seq 比最后一条 run-start 大、也比这条 run-start 之后最后一条 model-result 的 `seen` 大（没有这样的 model-result 就不看这一条）、后面没有 `Interrupted` run-end 的 input，就是还没有模型看到、也没有被中断取消的 input。run-start 之前到达的 input，都算被这个 run 收下了，不管它有没有调用过模型。所以一个在调用模型前就失败的 run（比如没有模型），不会因为同一条 input 一直重开。run 以 `Done` 或 `Failed` 结束时还有等着的 input，core 马上开始下一个 run。比如最后一次模型调用进行中你又发了一条消息。被中断的 run 不再处理中断前到达的 input。
- **一次回复里的多个调用按顺序执行**，一个结束再开始下一个。
  - 模型想并行，可以在 repl 里用 `Promise.all`。repl 里的子调用会并行执行。
  - 以后需要 core 并行执行，再加一个 hook：plugin 把一次回复里的调用分成几组，core 并行执行同一组里的调用。哪些调用能一起跑是策略，所以由 plugin 决定；执行仍然只由 core 来做。
- **继续工作**：想让 session 在 run 结束后继续，就追加一条 input。比如 job plugin 在 job 结束时追加一条报告。
- **重试**：
  - apply 这条 `Error` 时有 plugin 改了请求：马上重试。比如 compaction 遇到 `Overflow` 压缩了历史，request-repair 遇到 `Rejected` 修好了消息，或者某个 plugin 遇到限流把 `context.model` 换成了备用模型。这一条优先于下一条。
  - `Transient`（限流、5xx、网络）：等一段时间后重试。provider 给了 `after` 就按它等。
  - 其他情况：run 以 `Failed` 结束。
- **没有模型**：`context.model` 为空（比如 models plugin 关着，或者这个 session 没选过模型），run 以 `Failed` 结束。`pico/models` 的设置没写 `main`，或者任何一个角色（自定义的也算）写了目录里没有的模型或 effort，它就以 `BadSettings` 关着，于是每个 run 都这样结束（第 10 节）。
- **一次调用只发一个模型请求。** 重试只由 core 按上面的规则做，provider 自己不重试，也不换模型。`pico/models` 怎么挡住 pi-ai 自己的重试，见第 10 节。
- **停滞上限**：从上一次进展（一条 `Reply` 或一条 action-result）和这个 run 的 run-start 中较晚的那一条算起，`resume` 和 `Error` 合计到 5 条，run 以 `Failed` 结束。`resume` 接着跑同一个 run，不清零这个计数。所以停滞过一次的 session，下一个 run 仍会调用模型。这一条替代旧版的三个上限：临时错误重试、错误 hook 重试和崩溃恢复次数。

## 10. Hook

core 只有 3 个 hook：`context.init`、`context.entry` 和 `action.call`。plugin 注册 handler 的接口是 `Hooks`、`ContextHook`、`HandlerOptions`、`ActionCallHandler`、`Decision`（[packages/plugin-api/src/hooks.ts](../packages/plugin-api/src/hooks.ts)），`action.call` 的规则是 `Rule`、`Pointer`、`CallFacts`（[packages/plugin-api/src/rule.ts](../packages/plugin-api/src/rule.ts)）。plugin-api 把 `Rule` 同时导出成类型和递归的 Schema。

- **`context.init`**：每次载入 session 时跑一次。plugin 在这里写自己的 system 段落、过滤 action、设置模型、初始化自己的 state。用到它的 plugin 有 base、display、instructions（git 根目录到 cwd 的 `AGENTS.md`）、skills、workspace、action-discovery（deferred action 的目录）、agent-fold（规则）、session（按 profile 过滤 action）和 models（设置 `context.model`）。
- **`context.entry`**：每次载入时每条 entry 跑一次，之后每追加一条也跑一次。plugin 在这里改消息。用到它的 plugin 有 image、instructions（子目录的 `AGENTS.md`）、agent-fold、compaction、request-repair、斜杠命令和 `pico/daemon`（重启交给 supervisor 以后拦住下一次模型调用，第 15 节“重启”）。
- **`action.call`**：每次调用 action 之前跑，不管调用方是谁。用到它的 plugin 有 guard（按规则拦下调用）、修复参数和 `pico/daemon`（重启交给 supervisor 以后拦住旧 daemon 里模型和 plugin 发起的调用）。

### 例子

instructions：载入时读 git 根目录到 cwd 的 `AGENTS.md`，放进 system；某条结果第一次碰到一个带 `AGENTS.md` 的子目录时，把它附在这条结果后面。

```ts
const Docs = State.of(
  "pico/instructions",
  Schema.Struct({
    chain: Schema.Array(Schema.String), // dirs whose AGENTS.md is in the system prompt
    attached: Schema.Record(Schema.String, Seq), // subdir -> the message its AGENTS.md was appended to
  }),
  { chain: [], attached: {} }, // the value before the first set
);

Hooks.context({
  init: (ctx) =>
    readChain(ctx.session.cwd).pipe(
      // one { dir, text } per AGENTS.md found from the git root down to cwd
      Effect.map((found) =>
        Docs.set(System.put(ctx, "pico/instructions", found.map((f) => f.text).join("\n")), {
          chain: found.map((f) => f.dir),
          attached: {},
        }),
      ),
    ),
  entry: (ctx, e) =>
    // every dir of the paths a read or edit result touched, outermost first
    Effect.reduce(dirsTouchedBy(ctx, e), ctx, (acc, dir) => {
      const { chain, attached } = Docs.get(acc);
      const at = attached[dir];
      if (chain.includes(dir) || (at !== undefined && Messages.has(acc, at)))
        return Effect.succeed(acc);
      return readOne(dir).pipe(
        // undefined when the dir has no AGENTS.md
        Effect.map((text) =>
          text === undefined
            ? acc
            : Docs.set(Messages.appendText(acc, e.seq, text), {
                chain,
                attached: { ...attached, [dir]: e.seq },
              }),
        ),
      );
    }),
});
```

- `chain` 记下已经放进 system 的目录。没有它，读 cwd 里的文件时会把 cwd 的 `AGENTS.md` 再附一次。
- `attached` 记下子目录的 `AGENTS.md` 附在哪条消息上。agent-fold 折叠一个 run 时会删掉那条结果消息，附上的文字也跟着没了。`Messages.has` 发现那条消息不在了，下次碰到这个目录就重新附上。

image：apply 一条 input 或一条 `Direct` 结果时，把关联到它的图片放进那条消息。

```ts
Hooks.context({
  init: Effect.succeed,
  entry: (ctx, e) =>
    anchoredTo(db, ctx.session.id, e).pipe(
      // rows whose input_id is this input, or whose call_id is this call or one of its nested calls
      Effect.flatMap(Effect.forEach(readResized)),
      Effect.map((parts) => (parts.length === 0 ? ctx : Messages.prependParts(ctx, e.seq, parts))),
    ),
});
```

`Nested` 结果不产生消息，所以 repl 里 `read` 一张图，图片放进外层 repl 的结果消息。子调用的 id 以父调用的 id 开头（`c2/1` 属于 `c2`），image plugin 靠它找到父调用。

agent-fold：每个 run 开始时，折叠上一个 run，删掉旧的 INDEX.md 快照，再附上新的快照。

```ts
const Fold = State.of("pico/agent-fold", Schema.Struct({ index: Schema.optionalKey(Seq) }), {}); // seq of the INDEX message

Hooks.context(
  {
    init: (ctx) => Effect.succeed(System.put(ctx, "pico/agent-fold", RULES)),
    entry: (ctx, e) => {
      if (e.kind !== "run-start") return Effect.succeed(ctx);
      const { index } = Fold.get(ctx);
      const messages = index === undefined ? ctx.messages : foldLastRun(ctx.messages, index);
      return snapshotAt(ctx.session.id, e.seq).pipe(
        Effect.map((text) =>
          Fold.set(Messages.set(ctx, [...messages, userText(e.seq, text)]), { index: e.seq }),
        ),
      );
    },
  },
  { after: "*" },
);

// The messages after the old INDEX are the last run. Drop the old INDEX. When the run ended
// with a final reply (an assistant message without calls), keep only user messages and that reply.
const foldLastRun = (messages: ReadonlyArray<Message>, index: Seq): ReadonlyArray<Message> => {
  const at = messages.findIndex((m) => m.seq === index);
  // no old INDEX: compaction summarized everything before it, so every message left is the last run
  const before = at === -1 ? [] : messages.slice(0, at);
  const run = at === -1 ? messages : messages.slice(at + 1);
  const final = run.findLast((m) => m.role === "assistant");
  const done = final !== undefined && !final.parts.some((p) => p.type === "call");
  const kept = done
    ? run.flatMap((m) => (m === final ? [textOnly(m)] : m.role === "user" ? [m] : []))
    : run;
  return [...before, ...kept];
};
```

- 只在 run-start 时做事。这时上一个 run 已经结束，正在跑的 run 不受影响。其他 kind 的 entry 不用处理。
- 上一个 run 以最终回复结束，才折叠。run 被中断或失败时保留全部内容，否则模型会忘记它做到一半的事。
- context 里只留最新的一份 INDEX.md 快照。
- `snapshotAt` 第一次 apply 某条 run-start 时读 INDEX.md，以这条的 seq 为键写进自己的库；以后每次载入都读同一行，所以字节不变。run-start 写进去以后、快照写进去之前崩溃，快照就是下一次载入时的 INDEX.md，比 run 开始时晚一点，这可以接受。
- `{ after: "*" }` 让它排在所有 handler 后面，它看到的是其他 plugin 都改完的消息。

compaction：遇到 `Overflow` 时压缩一次，只留下最近的消息。

```ts
Hooks.context(
  {
    init: Effect.succeed,
    entry: (ctx, e) =>
      e.kind === "model-result" && e.data._tag === "Error" && e.data.error._tag === "Overflow"
        ? summaryAt(ctx, e.seq).pipe(
            Effect.map(({ text, firstKept }) => {
              const at = ctx.messages.findIndex((m) => m.seq === firstKept); // split by position, not by seq
              return Messages.set(ctx, [userText(e.seq, text), ...ctx.messages.slice(at)]);
            }),
          )
        : Effect.succeed(ctx),
  },
  { timeout: Duration.minutes(3) }, // summarizing calls the model
);

// compaction's own helper, not part of plugin-api: one summary per Overflow entry
const summaryAt = (ctx: Context, seq: Seq) =>
  Effect.gen(function* () {
    const stored = yield* summaries.get(ctx.session.id, seq); // compaction.db: (session, seq, text, first_kept)
    if (Option.isSome(stored)) return stored.value; // every later load reads the same row
    const firstKept = keepFrom(ctx.messages); // seq of a user message, so no call is cut from its results
    const older = ctx.messages.slice(
      0,
      ctx.messages.findIndex((m) => m.seq === firstKept),
    );
    const { text } = yield* Actions.call(Models.actions.complete, {
      model: "main", // a role or provider/model#effort; the answer names the model it used
      prompt: SUMMARY_PROMPT,
      messages: older,
    });
    yield* summaries.insert({ session: ctx.session.id, seq, text, firstKept });
    return { text, firstKept };
  });
```

- `summaryAt`、`keepFrom` 是 compaction 自己的函数。`summaryAt` 做的是“每条数据只写一次”：第一次 apply 这条 `Overflow` 时调用模型生成摘要，以这条的 seq 为键存进自己的库；以后每次载入都读出同一行，不再调用模型。
- 按位置切，不按 seq 切：模型生成期间到达的 user 消息被挪到了后面，它的 seq 比前面的消息小。重放时这条 entry 之前的 Context 和当时一样，所以同一个 seq 找到的位置也一样。
- 生成摘要要调用模型，所以 compaction 在 `requires` 里写 `pico/models`，handler 也声明了更长的超时。
- apply 改了消息，循环看到 `changed`，马上重试（第 9 节）。
- compaction 的库丢了，下次载入会重新生成摘要。这是它自己的数据，由它负责。

建在 kernel 上的新 `pico/models` 在 [plugins/models-next](../plugins/models-next)：它没有状态，只有一个 `reply` action，没有角色、`models.db`、`select` 和 `complete`，见 [kernel.md](kernel.md) 第 5 步。本节下面描述的是旧 core 上正在运行的 `plugins/models`。

models（[plugins/models](../plugins/models)，术语见它的 `AGENTS.md`）：`context.init` 从自己的 `models.db` 读出这个 session 的模型。第一次载入、库里还没有时，写入 `main` 角色此刻对应的模型，用保留已有行的插入再读回来（第 8 节“每条数据只写一次”），以后一直用它，所以改 `main` 不会换掉已有 session 的模型（`choices`，[plugins/models/src/choices.ts](../plugins/models/src/choices.ts)）。`models_select` 写进新的选择，再调用 `Sessions.evict([id])`，下次载入就用新的模型。库里存的是具体的模型，不是角色名。

- **角色**：`[plugins."pico/models".roles]` 里每一项是一个角色，值写成 `<provider>/<model>` 或 `<provider>/<model>#<effort>`，provider、模型和 effort 都按 pi-catalog 随包带的离线目录检查（[plugins/models/src/settings.ts](../plugins/models/src/settings.ts)）。`main` 必填；别的角色都可选，没设的角色就是 `main` 的模型，effort 也一样（`roleModel`，[plugins/models/src/roles.ts](../plugins/models/src/roles.ts)）。这条规则对每个带角色名进来的地方都一样：`models_complete`、`models_select`，以及以后别的 plugin 传进来的角色。`small` 不是声明过的角色，只是内置 plugin 之间的约定：想要便宜、快的模型做短小的后台调用时就要 `small`，用户设了 `roles.small` 就用它，没设就用 `main`。代价是 plugin 把角色名拼错时，会悄悄拿到 `main`。
- **写错的设置关掉整个 plugin**：没写 `main`，或者任何一个角色（自定义的也算）写了目录里没有的模型或 effort，`pico/models` 以 `BadSettings` 关掉，原因写出那一项（比如 `["roles"]["reviewer"]`）和那个名字，`pico-agent plugins status` 显示它。它关着，每个 run 都没有模型（第 9 节）。`models_complete` 和 `models_select` 的 input schema 也检查具体的模型（`provider/model#effort`），所以目录里没有的模型在 core 那里就以 `invalid` 被拒绝（`ModelChoice`，[plugins/models/src/model-name.ts](../plugins/models/src/model-name.ts)）。查目录要加载 pi-catalog，所以这个检查在解码时才经由 models 唯一的加载入口加载它（见下面“进程的环境变量”）；import `/api` 不加载 pi 的任何东西。
- **不支持的模型**：有些模型 pi-ai 发请求的方式守不住 pico 的规则，`unsupportedBecause`（[plugins/models/src/unsupported.ts](../plugins/models/src/unsupported.ts)）一张表列出它们和原因：api 是 `cursor-agent` 或 `gitlab-duo-agent` 的，pi-ai 用自己的 HTTP/2 连接或 WebSocket，不经过 models 交给它的 fetch，“只发一个请求”守不住；api 是 `antigravity-acp` 的，pi-ai 下载并运行 Antigravity CLI，它往自己的目录里写东西；pi-ai 没有对话请求的 api（`isBuiltinApi` 之外的，比如 `openai-embeddings`）；`google-vertex` 里 api 不是 `google-vertex` 的模型，pi-ai 用 Google 的 application default credentials 签名，不用 omp `agent.db` 里的登录。这样的模型和目录里没有的模型一样：角色写了它，plugin 关掉；action 的 input 写了它，`invalid`；session 存着它，调用以 `Rejected` 失败；消息都写出原因。测试检查 pi-ai 对表里后两类仍然是这样，前三类要连真的服务或者运行外部程序，没有测试，原因是读代码得来的。
- **一次调用**：把 Context 翻译成 pi-ai 的请求（[plugins/models/src/request.ts](../plugins/models/src/request.ts)），只有 `expose: "eager"` 的 action 作为 tool 发给模型；用 pi-ai 的完整结果，不流式；把回复翻译成 `Reply`（[plugins/models/src/reply.ts](../plugins/models/src/reply.ts)），失败翻译成 `ModelError`（[plugins/models/src/model-error.ts](../plugins/models/src/model-error.ts)）：Context 太长是 `Overflow`；pi-ai 判为临时的失败是 `Transient`，`after` 取 provider 给的重试提示，提示超过 1 分钟时改成 `Rejected`，消息写出要等多久；其他是 `Rejected`，带着状态码。
- **只发一个请求**：pi-ai 在好几处自己重发请求（provider 的循环、HTTP 辅助函数、网络重试、凭证轮换），都没有选项能关。`retryGuard`（[plugins/models/src/retry-guard.ts](../plugins/models/src/retry-guard.ts)）包住 pi-ai 用的 fetch，记下这次调用遇到的第一个临时失败：408、409、429 和 5xx 的回答，连接失败，回答读到一半断了，读不懂的回答，以及 pi-ai 在一个 2xx 回答之后向同一个路径再发请求。最后这一条不看线上格式：pi-ai 只在它认定 2xx 的回答失败了（空的、半截的、回答里报了错，不管是 SSE、NDJSON 还是别的格式）才这样重发，所以 guard 不必懂每一种格式。记下以后，这次调用后面的每个请求都被拒绝，models 自己的 AbortController 结束这次调用，记下的失败连同它的等待时间就是这次调用的失败，记成 `Transient`。临时状态码的回答加上 `x-should-retry: false`，大多数 pi-ai 路径认这个头，照常给失败分类，不再重发；回答里说要等多久的头（`retry-after` 这几个）留给 core，不交给 pi-ai，免得不认这个头的路径先睡完这段时间才被拒绝。连接失败和读不懂的回答马上结束调用；回答里的错误事件只记下，不结束：pi-ai 不重发的失败（比如请求本身被拒）仍按 pi-ai 的分类成为 `Rejected` 或 `Overflow`。明确的拒绝之后的重发照常发出：401 之后同一个凭证再发、换下一个凭证再发（Devin 这样先登录再发的，也重新登录），provider 拒绝了请求里某个字段以后不带它再发，以及拒绝回放加密推理以后不带它再发；2xx 以外、非临时的回答清掉“同一路径”的记录。一次调用最多一个请求遇到临时失败，重试只由 core 做。这是对 pi-ai 的变通；每个支持的 api 都有测试检查 503 和连不上各只发一个请求，两个主要 api 还测了空回答、409 和半截的回答，`x-should-retry` 那条的测试在 pi-ai 升级以后不认这个头时失败。
- **`native`** 是 models 自己的 JSON：pi-ai 回放这条回复要用的东西，即 pi-ai 的 content 块（带签名的思考、redacted thinking）、`providerPayload` 和 `requestControls`（[plugins/models/src/native.ts](../plugins/models/src/native.ts)）。回放时只交给写出它的那个模型：plugin 没改过 `parts` 时整条照原样回放；改过时只给没改的块带上它们的签名，`providerPayload` 不带。每个块都按它的类型检查 pi-ai 要读的字段，解码不了的 `native`（比如 pi-ai 升级以后，或者块缺了字段）当作没有，这条回复只按 `parts` 回放。
- **模型离开了目录**（pi-ai 升级）：`context.init` 照样用存着的模型；调用以 `Rejected` 失败，消息说出这个模型并指向 `models_select`，run 以 `Failed` 结束，不悄悄换成 `main`。
- **中断**：run 被中断时，这次调用的 HTTP 请求跟着中止，不写 model-result（第 13 节）。
- **凭证**（第 15 节）：密钥只从 omp 的 `agent.db` 来，环境变量里的不用（pi-ai 会把环境变量排在 omp 没有通过登录写下的密钥前面，也会在找不到存着的密钥时用它）；存着的密钥按字面用，不当作环境变量名。每次调用前读一遍 `agent.db` 和它的 `-wal`，按内容比较，变了就按第 15 节的办法重新读一份，所以在 omp 里新登录的 provider、在原地改写的密钥，下一次调用就能用。换成新的一份时，还在用旧的那一份的调用照常用完，旧的才关掉。pico 不替 omp 续期登录：过期或者被拒的登录让这次调用失败，消息让用户在 omp 里重新登录；一次被拒的续期只算在要它的那次调用头上。provider 以 401 拒绝、调用以 `Rejected` 结束时，消息也用 pico 的这句话（写出文件、provider 和 omp），状态码照留，不用 pi-ai 让人运行 omp 命令 `/login` 的那句；403 照用 pi-ai 的消息，因为 403 多半是套餐、模型策略或组织的限制，凭证本身有效，重新登录没有用。provider 在失败消息里原样带回发给它的凭证时，models 先把它们换成 `***`，再交给 core 写进 `pico.db`：交给 pi-ai 的每个密钥，这次调用每个请求里名字像凭证的头（按 pi-ai 自己脱敏用的规则：名字含 `key`、`token`、`secret`、`auth`、`credential` 或 `cookie`）的值，以及 JWT 形状的字符串（pi-ai 自己取来、放在请求体里发的令牌，比如 Devin 的）。pi-ai 把环境变量里的密钥排在 omp 没有通过登录写下的密钥前面，轮换时也是这样；models 在自己那一份里把每个存着的密钥都标成登录写下的，所以环境变量里有密钥时，pi-ai 也只在 `agent.db` 的密钥之间选和轮换。omp 用系统钥匙串里的主密钥封存（seal）的登录，pico 读不了，也不去读钥匙串：一个 provider 只有封存的登录时，调用失败，消息说明这一点（第 23 节）。`agent.db` 不是 SQLite 库、或者格式 pi-ai 读不了时，调用以 `Rejected` 失败，消息写出文件和原因（比如 `file is not a database`）。
- 有父 session 的 session 和别的 session 一样从 `main` 开始，以后由 session plugin 决定。session 删掉以后，它在 `models.db` 里的那一行留着，以后再清理（第 7 节）。
- **pi-ai 自己的文件**（[plugins/models/src/pi-files.ts](../plugins/models/src/pi-files.ts)）：pi-ai 把日志、被 provider 以 400 拒绝的完整请求（包括 provider 的错误消息，它可能带回密钥）、缓存的 Codex 版本写在 `~/.omp` 或 `$XDG_*_HOME/omp` 下。models 把 pi-utils 的这些目录都指到 `/dev/null` 下面，任何写入都失败，所以 pi-ai 什么文件也不写，400 的请求也不留存；pi-ai 在失败消息末尾加的本地文件那一行，models 去掉（[plugins/models/src/model-error.ts](../plugins/models/src/model-error.ts)）。环境变量 `PI_REQ_DEBUG=1` 让 pi-ai 把每个请求和回答写进工作目录；pi-ai 每个请求都重新读它，没有选项能关，所以 models 自己搭 pi-ai 的传输层（User-Agent、额外的 CA、代理；直连 Anthropic 时用 Cowork，并像 pi-ai 一样给它标准的代理变量），不带这份记录，再用 pi-ai 标记“已经搭好的传输层”的私有符号标上它，pi-ai 就不再套自己的一层（[plugins/models/src/transport.ts](../plugins/models/src/transport.ts)）。这是第二个变通：一个测试比较 models 的传输层和 pi-ai 自己的 `transportFetch` 对同一个请求交给 fetch 的东西（URL、方法、头、代理和 CA），覆盖 Copilot 和直连 Anthropic、带和不带代理和额外的 CA，pi-ai 升级改了自己的传输层时这个测试失败。pi-ai 发给 Codex 和 Claude 的 install id 读 omp 的 `~/.omp/install-id`；omp 没有时，pico 在内存里用一个新的，不替 omp 写。Codex 的客户端版本用 pi-ai 自带的那个，不去 npm 查最新版。
- **进程的环境变量**：pi-utils 加载时把 `~/.env` 和 omp 自己的 `.env` 文件抄进进程的环境变量，还删掉它认为不安全的变量，daemon 启动的每个进程都会继承这些改动；pi-utils 没有开关能停掉这一步。models 只在一个地方加载 pi-ai、pi-catalog 和 pi-utils：`pi`（[plugins/models/src/pi.ts](../plugins/models/src/pi.ts)），第一次用到时动态 import，import 之前记下环境变量，之后马上恢复原样。所以别处的 import 顺序不影响它，`pico/models` 关着时 daemon 也不加载 pi。第一次用到可能是启动时解码 models 的设置（查目录），也可能是 setup。改目录时临时改的环境变量，也都恢复。

guard：按设置里的规则拦下调用。每条规则注册一个 `action.call` handler，规则匹配就返回 `Block`。

它的定义就是 `guard`（[packages/plugin-api/test/examples.ts](../packages/plugin-api/test/examples.ts)），plugin-api 的类型检查会编译它。guard plugin 还没有实现，以后放在 `plugins/guard/`：`src/api.ts` 放 `Guard = Plugin.api("pico/guard", {})`，`src/index.ts` 默认导出这份 `Plugin.define(Guard, …)`。

规则写在 `pico.toml` 里，写法和 weir 的 config 一样：

```toml
[[plugins."pico/guard".rules]]
message = "Open a PR through shipyard instead of running git push."
match = { _tag = "And", rules = [
  { _tag = "Eq", target = "/action", is = "bash" },
  { _tag = "Eq", target = "/root/_tag", is = "Model" },
  { _tag = "Regex", target = "/input/command", regex = "\\bgit\\s+push\\b" },
] }

[[plugins."pico/guard".rules]]
message = "Ask the user to change automations."
match = { _tag = "And", rules = [
  { _tag = "Regex", target = "/action", regex = "^automation_" },
  { _tag = "Eq", target = "/kind", is = "command" },
  { _tag = "Eq", target = "/by/_tag", is = "Model" },
] }
```

- 第一条拦下模型发起的 `git push`。`root` 是调用链最外层的发起方，所以模型在 repl 里调用 bash 也会被拦下。
- 第二条只拦名字由模型选定的 automation command（`by` 是 `Model`）。模型调用 `shipyard_test` 时，shipyard 再调用 `automation_run`，`by` 是 `Plugin`（shipyard），不受影响；你在面板上点暂停，`by` 是 `Client`，也不受影响。
- 这类规则是工作流上的约定，不是安全边界：模型换一种写法就能绕过正则。
- guard 的 handler 在最后一组（`after: "*"`），所以它匹配的是其他 handler 改完以后的 input。改 input 的 handler 放在最前组或中间组。
- 设置里有一条规则写错，整个 guard 都不启动，所有规则一起失效。`pico daemon restart` 和 `pico daemon status` 会显示 guard 被关掉了和原因（第 15 节）。
- `pico.toml` 由 host 用 effect 自带的 TOML 解析器（`effect/encoding/Toml`）读。它按 TOML 1.1 解析，1.1 兼容 1.0。上面的例子也是合法的 TOML 1.0：换行都在数组里面，没有落在内联表的两个键之间（那种写法只有 1.1 允许）。

`State.of`、`System.put`、`Messages.set`、`Messages.has` 都是 plugin-api 里的普通辅助函数，core 本身没有这些概念。`State.of` 带一个初始值，这个 plugin 还没写过 state 时 `get` 返回它。

### 规则

- **context hook 返回一个新的 Context。** 返回同一个对象表示没改。plugin 可以改任何部分：system、action 列表、消息、模型和自己的 state。core 只检查一件事：模型要调用的 action 必须在发出这次请求的 Context 的 `context.actions` 里，也在注册表里，input 用注册表里的 schema 校验。
- **state**：一次载入期间，plugin 在两条 entry 之间要记住的东西，放在 `context.state[plugin id]` 里。provider 不会发送它。
- **prompt cache 是 plugin 的责任。** core 只保证：同样的 plugin 加上同样的 entry，建出同样的 Context。handler 按确定的顺序跑，`context.actions` 初始按名字排序。plugin 改了 system 或前面的消息，cache 会从改动处开始失效，这由写 plugin 的人负责。每条 `Reply` 的 `usage.cacheRead` 可以用来算命中率。
- **`action.call` 第一个 `Block` 生效**，后面的 handler 不再运行。handler 拿到的总是 input，不是决定。所有 handler 跑完，结果仍是 `Continue` 时，core 才执行 action，并且只执行一次。`Block` 变成一条 code 为 `denied` 的 `Failure`。
- **`action.call` 用规则选调用。** 规则是 plugin-api 里的 `Rule`，一个 tagged union，写法沿用 weir：`target` 是指向 `CallFacts` 的 JSON Pointer，比如 `/action`、`/by/_tag`、`/input/command`。`CallFacts` 是规则匹配的对象：这次调用本身（`action`、`by`、`root`、`parent`、`session`），action 的拥有者 `plugin` 和种类 `kind`，以及前面的 handler 改过之后的 `input`。
  - 每次调用时，core 按 handler 的顺序逐个匹配。匹配用的是前面的 handler 改过之后的 input。
  - 规则按名字指定 action，所以 plugin 可以指定它没有 import 的 action。名字不存在不报错，因为那个 plugin 可能没开。
  - 写错的规则在解码时就被拒绝，比如坏掉的正则、不是 JSON Pointer 的 target、不认识的 `_tag`。写在 `pico.toml` 里的规则，启动时就报错。
  - 匹配的细节照搬 weir：target 指向的值不存在时，`Eq` 和 `Regex` 都不匹配，`Exists` 为假；`Regex` 只匹配字符串。`Some` 和 `Every` 要求 target 是一个数组，内层规则的 target 相对于数组里的每个元素；空数组让 `Some` 为假、`Every` 为真。
- **失败和超时**：超时也算失败。每个 handler 都有超时。
  - core 的 3 个 hook 由 core 调用，不带 options：用 handler 注册时声明的 `timeout`，比如要调用模型的 compaction；没声明就用 core 的常数 10 秒，也就是 `hookTimeout`（[packages/core/src/hook-timeout.ts](../packages/core/src/hook-timeout.ts)）。
  - plugin 自己定义的 hook 由定义它的 plugin 用 `Hooks.run` 调用。调用方在 options 里给的 `timeout` 作用于每个 handler，优先于 handler 自己声明的。
  - context hook 失败：丢掉这个 handler 的改动，用它之前的 Context 继续，记一条日志。
  - `action.call` handler 失败：当作 `Continue(当前 input)`，记一条日志。所以一个崩掉的 guard 会放行调用，这是 plugin 的责任。
  - handler 被关机打断，不算失败。它跟着正在决定的那次调用一起停下。启动后这次调用按第 13 节恢复：能重放的重新走一遍 `action.call`，不能重放的得到 `interrupted`。所以重启不会让 guard 放行调用。
  - 等人工确认的 handler 不能靠超时兜底，因为超时会被当成 `Continue`，等于放行。它在自己的等待里用 `Effect.timeout`，到点返回 `Block`，并且注册时声明比这段等待更长的 `timeout`。
  - hook 失败不写进 transcript。
- **plugin 可以定义自己的 hook**，名字是 `<name>.<hook>`，由定义它的 plugin 用 `Hooks.run` 调用。排序和失败的规则相同。

### 排序

1. handler 默认按 plugin id 排。
2. 顺序重要时，handler 声明 `before` 或 `after` 某个 plugin id。core 做拓扑排序，没有约束的按 plugin id 排，这样新加一个 plugin 不会打乱已有的顺序。出现环时是冲突（`HookOrder`，`conflict` 是 `cycle`），按第 14 节“冲突”处理。同一个 plugin 注册的几个 handler，按注册的先后排。
3. `before: "*"` 的 handler 排在最前面一组，`after: "*"` 的排在最后一组，其他的在中间一组。组内仍按前两条排。一个 handler 的声明和组的顺序矛盾时（比如 `after: "*"` 又要 `before` 中间组的某个 plugin），是冲突（`HookOrder`，`conflict` 是 `wildcard`，指 `"*"` 定下的组），按第 14 节“冲突”处理。这两种冲突都在所有 setup 跑完以后才查得出来，因为 handler 在 setup 里注册（[packages/core/src/hook-order.ts](../packages/core/src/hook-order.ts) 的 `hookOrder`）。
4. core 自己对 entry 的转换，总在所有 `context.entry` 之前。
5. 每个 hook 实际的执行顺序可以用 `plugins_hooks` 查看。

### 为什么不用包裹式 hook

包裹式 hook（`(value, next) => ...`）允许调用两次 `next`、提前返回而让 `next` 在后台继续跑、吞掉中断、执行了几次却只留一条记录。core 判断不了这些写法对不对。现在执行 action 和重试模型调用都由 core 负责，所以 transcript 只记录真正发生的事，重试三次就有三条记录。代价是做不了“包住整个调用”的事，比如在调用期间一直持有一把锁，或者同时问两个模型。

## 11. Action

### 定义

一个 action 分写在 plugin 的两个文件里。`api.ts` 只放数据，别的 plugin import 它来拿类型：

```ts
// plugins/job/src/api.ts
export const Job = Plugin.api("pico/job", {
  actions: {
    list: Action.query({
      description: "List this session's jobs.",
      expose: "eager", // eager | deferred (default) | never
      session: true, // the call must carry a session
      output: Schema.Array(JobView), // no input: list takes none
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
    wait: Action.command({
      description:
        "Wait until one of this session's jobs ends, for at most `seconds` (default 600).",
      expose: "eager",
      session: true,
      replaySafe: true,
      input: Schema.Struct({ seconds: Schema.optionalKey(Schema.Int) }),
      output: Schema.Array(JobView), // the jobs that ended while it waited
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
      const db = yield* Sqlite.open(`${yield* PluginData.dir}/job.db`, migrations); // from @pico/sqlite, not plugin-api
      return {
        list: {
          run: (_input, call) => jobsOf(db, call.session), // SessionId, because session: true
          render: (jobs) => jobs.map((j) => `${j.id} ${j.state} ${j.title}`).join("\n"),
        },
        cancel: { run: ({ id }, call) => cancelJob(db, call.session, id) }, // no render: JSON text
        wait: {
          run: ({ seconds }, call) => waitForJobs(db, call.session, seconds ?? 600),
          timeout: ({ seconds }) => Duration.seconds((seconds ?? 600) + 30), // see below
        },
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

声明了 `stream: true` 的 query 是 stream query。它的 handler 返回 `Stream`，不返回 `Effect`，每一项都按 output schema 编码。只有客户端能订阅它（第 16 节），谁也不能 `call` 它：

```ts
// api.ts
const actions = {
  "log-tail": Action.query({
    description: "Lines an execution logs after `after`, then each new line as it arrives.",
    stream: true, // no expose, no timeout: it is never offered to the model and never times out
    input: Schema.Struct({ execution: ExecutionId, after: Schema.Int }),
    output: LogEntry,
  }),
};

// index.ts: run returns Stream<LogEntry, ActionFailed, HandlerServices>; no render, no timeout
"log-tail": { run: ({ execution, after }) => logLines(db, execution, after) },
```

stream query 写 `expose` 或 `timeout`，handler 写 `render` 或 `timeout`，stream query 的 handler 返回 `Effect`、普通 query 的 handler 返回 `Stream`，command 写 `stream`，plugin 用 `Actions.call` 或 `Actions.find` 调用 stream query，编译器都会报错。它的 `expose` 总是 `"never"`。编译器管不到手写的定义，所以 host 载入 plugin 时再查一遍：`stream: true` 的 action 不是 query，或者 `expose` 不是 `"never"`，这个 plugin 按 `Broken` 关掉，原因指出这个 action（第 14 节）。core 建 Context 时只按 `expose` 挑 action，有了这道检查，stream query 不会进 core 放进 `context.actions` 的 action。

一次调用默认的超时是 core 的常数。要等得久的 action 声明自己的超时：固定的时长是数据，写在 `api.ts` 的定义里（`timeout: Duration.minutes(30)`）；按 input 算的是函数，写在 `index.ts` 里，和 `run` 放在一起：

```ts
// plugins/job/src/index.ts
wait: {
  run: ({ seconds }, call) => waitForJobs(db, call.session, seconds ?? 600),
  timeout: ({ seconds }) => Duration.seconds((seconds ?? 600) + 30),
},
```

漏写一个 handler、名字和推出来的不一致、把没有声明 `session: true` 的 action 的 `call.session` 当成 `SessionId` 用，这三种错误编译器都会报出来。

action 的名字在要启动的 plugin 之间唯一。`Plugin.api` 允许用 `name` 写任何名字（比如 `read`，第 20 节），所以两个 plugin 可能定义同一个名字，一个 plugin 也可能定义两次。这是冲突（`DuplicateAction`），core 在任何 setup 之前查出来，按第 14 节“冲突”处理（[packages/core/src/plugin-set.ts](../packages/core/src/plugin-set.ts) 的 `setupOrder`）。

定义 action 的接口是 `Action`、`ActionDef`、`Handler`、`StreamSpec`（[packages/plugin-api/src/action.ts](../packages/plugin-api/src/action.ts)）和 `Plugin`（[packages/plugin-api/src/plugin.ts](../packages/plugin-api/src/plugin.ts)）。上面的 job、`log-entries` 和 `log-tail` 是还没实现的 plugin 的草图。

### handler 拿到什么，返回什么

形状是 `Call`、`Caller`、`ActionFailed`（[packages/plugin-api/src/call.ts](../packages/plugin-api/src/call.ts)）。

- `call.session` 跟着 action 定义里的 `session`：声明了 `session: true` 就是 `SessionId`，否则可能是 `undefined`。
- `by` 是选定这个 action 名字的一方，`root` 是调用链最外层那次调用的 `by`，`parent` 只在调用发生在另一个调用里面时才有。
- `Caller` 是 `Model` 时，带着要求这次调用的 model-result 的 seq（`reply`）和那条 model-result 的 `seen`。
- handler 用 `ActionFailed.failed(message)` 失败。`ActionFailed` 的 `reason` 是 `Failed`、`Invalid`、`Denied` 或 `Timeout`，各带一条消息，`ActionFailed` 的 `message` 就是 reason 的消息。
- 用 `Actions.call` 的调用方遇到 `Failure` 时拿到 `ActionFailed`，每种 code 对应一种 reason；`interrupted` 不变成 `ActionFailed`，而是中断调用方。这个转换在 `raised`（[packages/core/src/actions.ts](../packages/core/src/actions.ts)）。

core 把结果统一成 `Outcome`（第 6 节）。每种 `code` 各有一个来源：

- **`failed`**：handler 自己失败（`ActionFailed`），或者崩了。handler 只能产生这一种 code：它抛出的 `ActionFailed` 不管带哪种 reason，比如原样传出下游调用的 `Denied`，都记成 `failed`，消息不变。其他几种都来自 core 或 hook。
- **`invalid`**：action 名字不存在、没有提供给模型、input 不合 schema、缺 session、`call` 一个 stream query，或者 `subscribe` 一个不是 stream query 的 action。
- **`denied`**：`action.call` 的 handler 返回 `Block`，比如权限检查。
- **`interrupted`**：调用被中断，比如 run 被中断，或者 daemon 崩溃、重启后恢复时补写。
- **`timeout`**：调用超过了它的超时。

### 怎么执行一次调用

```mermaid
flowchart TD
  A[模型 / Delegate] --> B{在 context.actions?}
  B -->|否| I[Failure invalid]
  B -->|是| H[action.call]
  C[plugin / 客户端] --> H
  H -->|Block| O[Outcome]
  H -->|Continue| D[解码 input]
  D --> X[执行一次]
  X --> O
  O -->|模型 / Delegate| W[追加 action-result]
  O -->|plugin / 客户端| R[直接返回]
```

执行一次调用在 `invoke`（[packages/core/src/invoke.ts](../packages/core/src/invoke.ts)），按这个顺序：

1. 模型和 `Delegate` 发起的调用先查名字：名字不存在是 `invalid`（`unknown action …`），不在这次请求的 `context.actions` 里也是 `invalid`（`… was not offered to the model`）。这一步在 `offeredEntry`（[packages/core/src/named-call.ts](../packages/core/src/named-call.ts)）。plugin 和客户端的调用只查这个 action 有没有注册，不查有没有提供给模型。
2. stream query 和缺 session 的调用得到 `invalid`。
3. 按顺序跑 `action.call` 的 handler，第一个 `Block` 生效，结果是 `denied`。这一步在 `decide`（[packages/core/src/action-call.ts](../packages/core/src/action-call.ts)）。
4. 用 action 的 input schema 解码规则改写后的 input，不合 schema 是 `invalid`。
5. 按下面“规则”里的超时执行 handler，只执行一次。超时是 `timeout`。
6. 用 output schema 编码 handler 的结果，得到 `Success`。handler 失败（`ActionFailed`）、崩溃或者 output 编码失败，都是 `failed`；崩溃和编码失败还写一条日志。
7. 模型发起的调用把结果追加成一条 `Direct` action-result。`Delegate` 发起的调用追加成一条 `Nested`，但有不写 entry 的情况，比如外层不是模型发起的调用、名字是空字符串或 input 不是 JSON、结果是 `interrupted`（包括 run 已经关了），全部列在下面“Delegate”的规则里。两种写入都先确认 run 还开着（第 9 节），确认不通过就不写。plugin 和客户端的调用直接拿到结果，不写 entry。从 handler 结束到结果写进 `pico.db`，停止碰不到它（第 13 节）。

input 在 `action.call` 之后才解码，所以修复参数的 plugin 拿到的是原始 input，能把不合 schema 的参数修好。

### 谁调用，记不记录

- **模型**：`Reply` 里的一个 call。core 执行后追加一条 `Direct` 结果。
- **repl 和 `action_run`**：声明了 `delegates: true` 的 action 的 handler 拿到 `Delegate`，可以按名字调用：`Delegate.call("read", { path })`，返回 `{ outcome, text }`。名字是模型写的，所以 `by` 和 `root` 都是外层调用的 `Model`（同一个 `reply` 和 `seen`），`parent` 是外层的调用，结果作为 `Nested` 追加。规则见下面的“Delegate”。
  - 模型选定名字的调用，不管是 tool call、`action_run` 还是代码里的调用，都用同一个名字和同一份 input，走同一次查找和同一条执行路径，被调用的 action 得到同样的结果和同样的文字。模型没有第二种调用写法要学。
  - 名字不存在时，消息后面附上最多 3 个最接近的、提供给模型的名字，比如 `unknown action web/fetch; closest offered: web_fetch`。比较前先把 `/`、`-` 这类分隔符都当成 `_`，去掉多出来的 plugin 前缀（`pico/session_spawn` 最接近 `session_spawn`）；没有足够接近的名字时不附。名字按这个规则写成 `_` 分隔以后超过 128 个字符，也不附：这样再长的名字也不会让比较占住 daemon。
  - `action_run` 是 action-discovery 的普通 action，声明 `delegates: true`，core 和 provider 都不认识这个名字。只转发的委托 action（例如 `action_run`）声明 `timeout: Duration.infinity`：它自己不设上限，被调用的 action 按它自己的超时结束。
- **plugin**：`Actions.call(Job.actions.cancel, { id }, { session })`，带类型，返回 output 或者 `ActionFailed`。action 声明了 `session: true` 时，类型要求调用方给 `session`。对方 plugin 必须在 `requires` 里。不写进 transcript。plugin 不能调用 stream query，也没有 `Actions.subscribe`：类型不接受 stream query，绕过类型调用得到 `invalid`。
- **客户端**：RPC 的 `call` 和 `subscribe`（第 16 节），`by` 和 `root` 都是 `Client`，没有 `parent`。不检查有没有提供给模型，`expose: "never"` 的 action 也能调用。名字不存在时，消息后面附上最多 3 个最接近的名字，比如 `unknown action plugns_list; closest: plugins_list`：比较规则和上面模型调用的相同，候选是所有已注册的 action。不写进 transcript。

调用方可以带一个 `CallOptions`（[packages/plugin-api/src/call.ts](../packages/plugin-api/src/call.ts)），现在只有 `timeout`。plugin 的 `Actions.call`、handler 里的 `Delegate.call` 和客户端的 RPC `call` 都收它。它的 `timeout` 优先于被调用的 action 自己声明的超时和 core 的默认值（下面的“超时”）。以后要加的选项也放进它，第一个候选是离线待发队列的幂等键（第 23 节）。

规则：

- **两种 action**：query 用 `call` 调用，结果可以缓存，崩溃后可以重放；stream query 是声明了 `stream: true` 的 query，只能由客户端 `subscribe`（第 16 节）。command 只能 `call`，只有声明了 `replaySafe` 才在崩溃后重放。
- **分页读取**：`after`、`limit` 是 plugin 自己定义的 input 字段，core 不知道游标。带 `limit` 的分页 query 结果有上限，可以交给模型。
- **多余的字段默认拒收**，调用得到 `invalid`。
- **不收 input 的 action 不写 `input`。** 这时它的 input 是空的 JSON 对象：`{}` 以外的值，包括带字段的对象、字符串、数字和数组，都得到 `invalid`，handler 不执行。消息说出多出来的字段，比如 `job_list rejects its input: it takes no fields, and it got verbose`。提供给模型的 schema 是 `{"type":"object","additionalProperties":false}`。
  - `input` 的 JSON Schema 根上必须是 `"type": "object"`，因为 provider 要求 tool 的参数是对象。`Plugin.api` 在定义时拒绝别的 input，消息说出根上有什么，比如 `"$ref"`（`Schema.Class` 和带 `identifier` 的 Struct 都是这样）、`"anyOf"` 或者 `"type": "string"`。写 `input: Schema.Struct({})` 编译就报错：空的 Struct 接受任何不是 `null` 的值，转成 JSON Schema 也不是对象。
- **超时**：每次调用都有超时，按一条顺序取：调用方在 `CallOptions` 里给的；没给就用 action 自己声明的；都没有就用 core 的常数 10 分钟。hook handler 的超时按同一条顺序取：调用方给的、handler 自己声明的、core 的常数 10 秒（第 10 节）。
  - 超时只计 action 执行的时间，从 input 解码以后开始，到 handler 结束为止。handler fork 出去的 fiber 之后的清理不算在内：core 等它们清理完，不设期限，结果仍是 handler 结束时的结果。`action.call` 做决定的时间，由每个 handler 自己的超时限制（第 10 节）。
  - 模型发起的调用没有 options，用 action 自己声明的。想让模型控制超时，action 就把它做成一个 input 字段，比如 `job_wait` 的 `seconds`。
  - 超时后 core 中断这次执行，结果是 `timeout`，消息告诉模型它可能生效了，也可能没有。
- **`expose`**：
  - `eager`：provider 把它作为 tool 定义发给模型。
  - `deferred`：action-discovery 把它列进 system，模型通过 `action_run` 调用。
  - `never`：只给 plugin 和客户端用，不进 `context.actions`。
- **`Delegate` 只提供外层调用那次请求的 `context.actions` 里、不会再委托的 action**，所以模型选定名字的调用最多嵌套一层。
- **声明了 `delegates: true` 的 action 不能声明 `replaySafe`。** 重放会让它里面已经执行过的子调用再执行一次。崩溃时它照常得到 `interrupted`。
- **调用链**：plugin 自己的 `action.call` handler 不处理它自己发起的调用。plugin 之间互相调用的深度上限是 16。父调用返回以后还在跑的后台工作没有 `parent`，`root` 是发起它的 plugin。子调用活不过父调用：父调用超时或者被中断，它里面的子调用跟着结束。所以 `Delegate.call` 给的超时比父调用剩下的时间长时，以父调用为准。
- **`render` 只返回文字。** 要给模型看图片的 action（read、web fetch、浏览器截图）用 `call.id` 调用 `image_attach`，image plugin 在 apply 这条结果时把图片放进 result 消息。

### Delegate

core 执行一个声明了 `delegates: true` 的 action 时，为这一次调用建一个 `Delegate`，交给它的 handler。别的 handler、hook、setup 和 `afterStartup` 的工作都拿不到 `Delegate`，在这些地方消费的 `Transcript.tail` 也一样：类型里没有它，运行时强行取也是找不到服务。`tail` 的流不需要 `Delegate`，也不提供它，流里的代码只拿得到消费它的 fiber 本来就有的服务。

接口是 `Delegate`、`DelegateShape`（[packages/plugin-api/src/delegate.ts](../packages/plugin-api/src/delegate.ts)），core 为每次调用建它的地方是 `delegates`（[packages/core/src/delegate.ts](../packages/core/src/delegate.ts)）。下面 repl 的例子是还没实现的 plugin 的草图。

```ts
// the handler of repl_run (delegates: true); the model called it as c2
const run = ({ code }) =>
  Effect.gen(function* () {
    const { outcome, text } = yield* Delegate.call("read", { path: "cups.log" });
    // appended: {"_tag":"Nested","call":"c2/1","parent":"c2","action":"read","input":{"path":"cups.log"},"outcome":…}
    // text: what the model would read for this outcome as a Direct result
  });
```

规则：

- **只在模型发起的调用里能用。** 委托 action 被 plugin、客户端或 `afterStartup` 的工作调用时（包括 plugin 在模型发起的调用里面调用它），没有那次模型请求，也就没有提供给模型的 action 和要写的 run。它的 handler 照常执行，但每次 `Delegate.call` 都得到 `invalid`（`Delegate needs a call the model made`）：不跑 `action.call`，不执行子调用，也不写 entry。
- **执行**：
  1. 名字是空字符串，或者 input 不是 JSON，这次调用存不进 `pico.db`：得到 `invalid`，什么也不执行，不写 entry。input 只读一次，复制成普通的 JSON 再检查，之后的执行和记录都用这份副本，所以 Proxy 或 getter 第二次读到别的值也没有影响。读的时候抛错（比如 Proxy 的 trap 抛错）也算不是 JSON。
  2. 子调用的 id 是 `<parent>/<n>`，比如 `c2/1`。`n` 和这个调用的其他子调用（handler 用 `Actions.call` 发起的调用）共用一个计数器，所以 id 不会重复，但可能跳号：handler 先发起一次 `Actions.call`，它的第一个 `Delegate.call` 就是 `c2/2`。
  3. 先确认 run 还开着（第 9 节）。关了就得到 `interrupted`：不跑 `action.call`，不执行，不写 entry。
  4. 名字不存在，是 `invalid`（`unknown action …`，附上最接近的名字，见上面的“谁调用，记不记录”，候选只有能从代码里调用的 action）。不在外层那次请求的 `context.actions` 里，是 `invalid`（`… was not offered to the model`）。提供给了模型、但自己也委托的 action，是 `invalid`（`… cannot be called from inside another call: it calls actions by name itself; call the action you want by its own name`），因为模型常常把 `action_run` 包进 repl 的代码里。这几种都不跑 `action.call`。
  5. 之后和其他调用走同一条执行路径（`action.call`、解码 input、执行一次）。超时按上面的顺序取：`Delegate.call` 的 `CallOptions`，action 自己声明的，core 的 10 分钟；同时不超过父调用剩下的时间。
- **记录**：
  - `Delegate.call` 的结果写一条 `Nested`，`invalid` 和 `denied` 也写，和 `Direct` 一样，比如第 4 步的几种 `invalid`。两类结果不写。一类是还没分到子调用 id（第 2 步）就被拒绝的 `invalid`：不在模型发起的调用里（上面“只在模型发起的调用里能用”），或者名字为空、input 不是 JSON（上面第 1 步）。另一类是 `interrupted`：run 已经关了（上面第 3 步），子调用被父调用切断（见下面“父调用结束，子调用跟着结束”），或者子调用的 handler 中断了自己。另外，写入被拒绝时什么结果都不写（见下面“写入被拒绝时”那一条）。
  - `Nested` 里的 `input` 是 `Delegate.call` 开始时那份 input 的副本。之后调用方改自己的对象，或者子调用的 handler 改它解码出来的 input，记录都不变。
  - 写入和 `Direct` 结果走同一个写库检查（第 9 节）。子调用的 handler 结束以后，到结果写进 `pico.db` 为止，这一段停止碰不到（output 的编码也在这一段里），关机时也会写完，不管 `Delegate.call` 是在哪个 fiber 里发起的（第 13 节）。
  - 写入被拒绝时（run 已经被中断，或者 session 已经被删除），什么也不写，`Delegate.call` 照样返回算出的结果和文字。
  - `Delegate.call` 写完才返回，所以 handler 等过的子调用的 `Nested` 排在父调用的 `Direct` 前面。除此之外不保证顺序，也没有代码依赖顺序。
- **父调用结束，子调用跟着结束。** 父调用返回、超时、被中断或者关机时 handler 还没结束的子调用，以及父调用结束以后才发起的 `Delegate.call`，结果都是 `interrupted`（`… ended with its parent call …`），不写 entry。handler 已经结束的子调用不算被切断：它的结果照常写 `Nested`，`Delegate.call` 也返回这个结果。父调用的 handler 一结束就算返回，子调用也在同一刻被切断，不等 handler fork 出去的 fiber 清理完，也不等 core 编码它的 output、写它的 `Direct`。从外面来的结束（超时到点、`Sessions.interrupt` 或 `delete`、关机）一到，父调用就算结束，不等它的 handler 清理完，所以 handler 在另一个 fiber 里发起的 `Delegate.call` 也在这一刻停下。handler 用 `Actions.call` 发起的调用不在这一刻停下：在另一个 fiber 里发起的，会跑过父调用的清理，到 handler 结束、它 fork 出去的 fiber 也清理完时才结束。handler 中断自己和返回一样，等它自己的清理跑完、handler 结束才算结束，这期间跑完的子调用照常写 `Nested`。handler 清理时用 `Actions.call` 发起的调用不会被切断：它们仍是这个调用的子调用，`parent` 和 root `Model` 不变，`action.call` 照样按 root `Model` 判断。core 分不清父调用是超时还是关机，而关机时只能写 handler 已经结束的调用的结果；父调用自己的 `Direct` 结果已经记下它是怎么结束的。所以子调用实际的期限是两者中较早的那个：先到它自己的超时，等它的 handler 清理完，结果是 `timeout`，写 `Nested`；它自己的超时已经到点、但清理完之前父调用先结束，或者先到父调用的期限，结果都是 `interrupted`，不写。
- **返回的文字**：`text` 是模型把这个结果当作 `Direct` 结果时读到的文字：成功时是 action 的 `render`，没有就是 output 的 JSON；失败时是 `code: message`。repl 可以直接打印它。
- **并行**：一个 handler 可以同时发起几个 `Delegate.call`，比如 repl 里的 `Promise.all`。每个都有自己的子调用 id 和自己的一条 `Nested`。

## 12. CachedSession

core 私有的 `CachedSession`、`sessionCache`（[packages/core/src/session-cache.ts](../packages/core/src/session-cache.ts)）里放着 `lastUsed`（见下面“规则”）和建出来的 `Built`（[packages/core/src/session-context.ts](../packages/core/src/session-context.ts)）：

- `context`：这个 session 的 Context。
- `lastSeq`：最后 apply 的 entry 的 seq。每次取出时，先从 `pico.db` 读出比它大的 entry，按顺序 apply（第 8 节）。
- `stalls`：从上一次进展（一条 `Reply` 或一条 action-result）和这个 run 的 run-start 中较晚的那一条算起，`resume` 和 `Error` 的条数（第 9 节“停滞上限”）。apply run-start 时清零，所以停滞过的 run 之后的新 run 从 0 开始。
- `reply`：最后一条 `Reply` 的 seq 和它每个调用的 action 名字。apply 结果时用它找 action 的 `render`，把结果放在这条回复后面。

plugin 能用的 session 接口是 `Sessions`、`SessionExists`、`ParentNotFound`、`SessionNotFound`（[packages/plugin-api/src/sessions.ts](../packages/plugin-api/src/sessions.ts)）。`send` 返回这条 input 的 seq，`from` 由 core 填（第 6 节）；`delete` 删掉这个 session、它的子 session 和它们的 entry（第 13 节；`pico/transcript` 的 `delete` 只删一个 session，第 6 节）；`evict` 只把它们从内存里移走，正在跑的 run 照常跑。

规则：

- **CachedSession 放在 `sessionCache` 的一个 `RcMap` 里**，键是 session id。里面的东西都能从 `pico.db` 和 plugin 的库重新算出来，丢掉不会丢数据。
- **只在模型调用期间持有。** 从调用模型到追加它的结果，core 持有这个 session，然后释放。空闲计时从释放时开始，所以它就是“距上一次模型调用的时间”。
- **空闲 5 分钟后逐出。** 5 分钟是 core 里的常数，不做成 config。它和实测的 cache 时长一致：距上次调用不到 5 分钟，cache 命中率是 99.8%；5 到 10 分钟只有 4.9%（实测，Copilot）。
- **`cached` 里的 `lastUsed`** 是这个 session 最后一次释放时 `Clock` 的毫秒时间戳，正在持有的 session 报上一次释放的时间，从没释放过的（包括正在载入的）报开始载入的时间；`cached` 读它时不取出 session，所以列出不会延长空闲计时。
- **逐出以后，下次用到时重新载入**，读到最新的文件。这时 provider 的 cache 通常也已经冷了。
- **daemon 重启时内存清空**，相当于全部逐出。一个 daemon 进程里的 plugin 不变（第 15 节），所以 CachedSession 不用记下载入时用了哪些 hook。
- **plugin 可以逐出指定的 session**，比如换了模型、写了压缩摘要，或者想让 session 马上读到刚改的 `AGENTS.md`。
- **逐出只是从内存里移走，不中断 run。** 正在调用模型的，这次调用用旧的 Context 跑完，结果照常写进 `pico.db`，也 apply 到它手上这份旧的 CachedSession，所以循环照样能判断 `changed`（比如 compaction 处理 `Overflow`）。这份旧的用完就丢掉。下一次调用模型时，core 发现 session 不在 `sessionCache` 里，就重新载入，从 `pico.db` 建出 Context（包括刚写进去的结果），run 接着往下走。
- **客户端读 transcript 不会载入 session。** 它们通过 `Transcript` 直接读 `pico.db`（第 17 节）。
- **没有内存上限。** `RcMap` 的 `capacity` 满了以后会让新的载入失败，而不是逐出旧的，所以不用它。旧库里，5 分钟内调用过模型的 session 峰值是 25 个（实测）。以后内存成了问题，再由 plugin 通过 `Sessions.evict` 管理。
- 载入很快：旧库最大的 32 MB session 读出并解析约 65 毫秒（实测）。

## 13. 失败、并发、恢复、中断和关机

**hook 失败**：见第 10 节。

**并发**：

- 一个 session 同一时间只有一个 run。什么时候开始和结束 run，见第 9 节。
- hook 不能等待一个 run 结束，否则会死锁。想开始新的工作，就在 hook 之外调用 `Sessions.send`。
- 追加只写 `pico.db`；循环下一次取出这个 CachedSession 时，按 seq 补 apply（第 8 节）。
- 被关掉的 run 的 fiber 还没退出时（比如它的 hook 还在跑），它和下一个 run 用同一份 CachedSession。补 apply 的结果只有比缓存里的新（`lastSeq` 更大）才替换它，所以晚结束的旧 run 不会让缓存倒退，之后的模型调用也不会把已经 apply 过的 entry 再交给 hook 一遍。

**崩溃和重启后的恢复**：持久的只有 `pico.db` 和 plugin 的库，内存里的都可以重建。重启走同一条路（见下面的“关机”）。S1 的 seq 1013 到 1015 就是一次恢复：

```text
1013  model-result   {"_tag":"Reply",…,"content":[{"type":"call","id":"c3","action":"bash",…}]}
       （c3 执行时 daemon 崩溃）
1014  resume         {}
1015  action-result  {"_tag":"Direct","call":"c3","outcome":{"_tag":"Failure","code":"interrupted","message":"pico restarted while this ran; it may or may not have taken effect"}}
```

1. 启动时，host 先 import `<home>/user/plugins/` 里的每个 plugin 目录，关着的也 import（第 20 节），core 再按顺序跑每个启用的 plugin 的 setup。daemon 每开始一步就打印一行启动进度（第 15 节“就绪”）。setup 只做五件事：打开自己的数据并恢复状态，注册 hook（guard 在这里注册规则），用 `Providers.register` 注册 provider，用 `Lifecycle.afterStartup` 登记启动后才跑的工作，返回 handler。setup 不能调用 action，也不能发 input：它拿不到 `Actions` 和 `Sessions`，类型和运行时都是这样。需要调用 action 的后台工作，用 `Lifecycle.afterStartup` 登记，所有 setup 都返回以后才开始。释放资源用 Scope 的 finalizer，关机时按 setup 的反序执行，依赖别人的 plugin 先关。setup 失败或者超过 1 分钟的 plugin（第 15 节），core 把它关掉，在另起的 fiber 里关它的 scope，跑它已经登记的 finalizer；超时的 setup 先被中断，不理会中断的在原来的 fiber 里接着跑完。启动不等这些 fiber，接着 setup 下一个 plugin；关机等它们（见下面“关机”）。启动本身被停下时（比如启动时收到 SIGTERM），正在跑的 setup 也先被中断，不理会中断的同样接着跑完，关机也等它。所有 setup 返回以后，core 查 provider 名字和 hook 顺序的冲突（第 14 节“冲突”），关掉让步的 plugin，再按 `Requires` 关掉依赖它们、已经开着的 plugin，直到没有冲突。这些 plugin 的 setup 已经跑完，core 删掉它们的 action，它们的 hook 和 provider 不算进启动的那一组，然后按 setup 的反序逐个停下它们（依赖别人的先停）（[packages/core/src/load.ts](../packages/core/src/load.ts) 的 `load`）：每停一个是一步启动进度 `stopping <id>`，core 关它的 scope，最多等 1 分钟，和一次 setup 的上限一样（第 15 节）。到时还没关完的接着在另起的 fiber 里关，core 记一条警告，开始停下一个，关机等它。这时依赖它的 plugin 还没关完，它依赖的 plugin 已经开始关，这一对的先后不再保证。这些 plugin 登记的 `Lifecycle.afterStartup` 的工作不会开始：scope 一开始关就算关了，`forkIn` 不在关了的 scope 里开始 fiber。这一步完成以前，core 不恢复 run，daemon 也不接受 RPC。
2. 所有 setup 返回以后，core 在一个事务里找出最后一条 run-start 之后没有 run-end 的 session，按第 3 到 5 步接着跑。找的时候别的事务都提交不了，被接上的 run 也要等它找完才能写库，所以只会接上上一个进程留下的 run，不会接上恢复期间刚开始的 run（比如被接上的调用给一个还没找到的 session 发了 input）。各 session 同时恢复，互不等待，也和 `afterStartup` 的工作同时进行。不会有“没有 run 在跑、但有等着的 input”的 session：`send` 把 input 和 run-start 写在同一个事务里，`end` 在写 run-end 的同一个事务里检查等着的 input，中断又取消了它之前到达的 input（第 9 节）。所以崩溃只会留下没结束的 run，不会留下没人接的 input。
3. 对每个这样的 session，先追加一条 `resume`。这条 `resume` 也算进停滞计数（第 9 节）；计数到 5，就结束这个 run（`Failed`）。结束时和其他结束一样，先给没有结果的调用补 `interrupted`（第 9 节的 `end`）。
4. 最后一条 `Reply` 里还有没有结果的调用时，逐个给它们一条结果，全部有了结果才调用模型。调用是串行执行的，所以只有第一个可能已经开始：
   - 它是 query，或者是声明了 `replaySafe` 的 command：重新执行。能不能重放，按启动时注册表里的声明判断；plugin 升级恰好改了这个声明时，按新的声明处理。
   - 否则追加一条 `interrupted` 结果，告诉模型“可能生效了，也可能没有”。定义它的 plugin 没有启用时，不知道它能不能重放，按不能重放处理。
   - 后面的调用肯定没开始过，照常按第 11 节执行。检查“提供给模型的 action”用的是载入后的 `context.actions`，所以 action 已经不存在、不再提供给模型、或者 input 不合新的 schema 时，结果是 `invalid`。
5. 没有待处理的调用以后：
   - 最后一条 model-result 是不带调用的 `Reply`：run 已经答完，只是 run-end 没写进去，追加 `run-end` `Done`。
   - 其他情况（最后一条 `Reply` 的调用都有了结果、最后一条 model-result 是 `Error`、或者这个 run 还没有 model-result）：崩溃发生在调用模型之前或之中，重新调用模型。`Error` 和 `resume` 都算进停滞计数，所以不会无限重试。

**中断**：

- `Sessions.interrupt` 先在库里关掉 run，再停 fiber。它在一个 `pico.db` 写事务里，给最后一条 `Reply` 里没有结果的调用补 `interrupted`，追加 `run-end` `Interrupted`。提交以后，它中断这个 run 的 fiber，等 fiber 退出再返回；这段等待可以被中断，所以两个 run 互相中断也不会死锁。
  - 提交以后发来的 input 看到没有 run 在跑，马上开始新的 run。提交以前到达的 input 被取消（第 9 节“等着的 input”）。`end` 刚为一条等着的 input 开始的 run，如果紧接着被中断，那条 input 也一样被取消。
  - run 的 fiber 被中断以后，它的写入都会被拒绝（第 9 节），所以晚到的模型结果和 action 结果都不会写进去，那个调用记成 `interrupted`。不理会中断的 action 可能和下一个 run 短暂重叠。
  - 中断一提交就落盘：之后崩溃，恢复也不会把这个 run 接着跑下去。
  - 没有 run 在跑时，中断什么也不做。库里开着、但已经没有 fiber 的 run（比如 `end` 写库失败留下的），中断照样能关掉，不用重启。
  - run 的 fiber 在打开这个 run 的那个事务里登记，所以之后提交的中断或删除一定能找到它。fiber 做的第一件事是确认这个 run 还开着（第 9 节），这次读库要等这个事务结束，所以 run-start 提交之前，run 什么也不做。这个事务回滚时（比如 `send` 被中断，或者 COMMIT 失败），登记的 fiber 在载入 session、跑任何 hook 之前就发现库里没有它的 run-start，安静退出；之后的 `send` 重用同一个 seq 时，新 run 的登记会中断它。
- action 里分出去的工作随这次调用一起结束。要活得比调用更久，就做成 job。
- **stop 是 plugin 的操作**：它中断 run，再调用 job plugin 和 session plugin 的 action，取消 job、停掉子 session。core 只看到中断。
- **删除 session**：`Sessions.delete` 在一个事务里删掉这个 session、它所有子 session 和它们的 entry，在同一个事务里把它们移出 `sessionCache`，并记下这些 session 的 run 的 fiber，这一步不可中断。提交以后，它只中断记下的这些 fiber，并等它们退出。旧 run 的 run-start 已经删掉，它们之后的写入都会被拒绝。删除一提交就用同一个 id 重建的 session，载入的是自己的记录，它的 run 也不在记下的 fiber 里，所以它只有自己的记录，模型也看不到旧 session 的内容，它的 run 不会被这次删除停掉。之后对被删 session 的 `send` 失败。plugin 数据怎么处理，见第 17 节。
- **在自己的 run 里中断或删除自己**：在 session S 的 run 里执行的调用（action、它触发的 hook、provider，以及从它们分出去的 fiber）中断 S，或删除 S 或 S 的祖先，效果和你按停止一样：库里先关掉 run，这个调用自己的结果记成 `interrupted`（删除时这些行直接删掉）。这个调用从不中断、也不等自己所在的 run 的 fiber，所以不会卡住：它照常返回，run 在下一步之前（写库、载入 Context、调用模型或执行下一个调用）发现自己已经关了，安静退出。core 靠 run 的 fiber 上一个 core 私有的引用（session 和 run-start）认出这种调用；引用跟着从 run 分出去的 fiber 走，`afterStartup` 的工作不带它。plugin 把 run 里分出的工作放进自己的 scope 时，引用也跟着走：这样的工作在同一个 run 还开着时中断自己的 session，会被当作自己中断自己，run 的 fiber 不会被中断：正在进行的那一步（一次模型调用或一个调用）会做完，run 在下一步之前停下。
  - 经 `Delegate` 发起的子调用这样关掉自己的 run 时，它的 `Nested` 写入被拒绝，`Delegate.call` 照样把结果交给 handler。同一个 handler 之后的 `Delegate.call` 发现 run 已经关了，得到 `interrupted`，什么也不执行（第 11 节“Delegate”）。

**关机**：daemon 收到 supervisor 的 SIGTERM 时，不再开始新的工作，停掉所有 fiber，然后退出。启动时按上面的恢复处理。所以重启和崩溃走同一条路，没有第二套逻辑。

- 拒绝新工作是 daemon 的事，按这个顺序：先停 RPC，新来的连接请求得到 503，已经打开的连接上也不再读请求；再断开所有连接，正在进行的客户端调用和订阅都被中断，客户端得到连接错误（第 16 节）；listener 关掉以后删掉 `daemon.json`；然后关 host，也就是下面 core 的关机；最后释放 home 锁，以 0 退出（第 15 节“进程”）。所以 core 关机时，不会再有客户端的请求到达 handler。SIGINT（开发时在终端按 Ctrl-C）走同一条路。

- 关机时 run 只会写一种 entry：关机停到它之前就已经结束的调用的结果。调用结束指它的 handler 结束了：返回、失败、中断自己，或者超时后清理完。handler fork 出去的 fiber 在这之后才清理，不改变结局；core 等它们清理完再往下走，所以关机也等它们。每个调用的结局只定一次，看哪件事先发生：handler 结束，还是 core 停下这个调用（关机、中断、删除，或者父调用结束）。handler 先结束的，从它结束到结果写进 `pico.db` 这一段，core 在另起的 fiber 里做，停止碰不到它：core 编码 output、算出结果、写 `Direct` 或 `Nested`，关机等它写完；run 在库里还开着，所以写入检查让它通过。关机先停下所有 run 的 fiber，再等每个 handler 已经结束、core 还没做完这一段的调用，不管它是在哪个 fiber 里发起的（比如 handler 用 `Effect.forkDetach` 起的 fiber 里的 `Delegate.call`），最后才关 plugin 和 `pico.db`。run 的 fiber 停下时，模型发起的调用和它们经 `Delegate` 发起的子调用都已经定了结局，所以这之后不会再有要写的结果。output 的编码在这一段里，schema 自己打开可中断的区域，停止也进不去：schema 里的编码转换不结束，关机就一直等它，和不理会中断的 handler 一样。core 先停下的，按还在跑的调用处理，之后 handler 怎么结束都不改变：模型直接发起的调用不写 `Direct`，启动后按上面的恢复处理；子调用得到 `interrupted`，不写 `Nested`。除此之外不写任何 entry：不补 `interrupted`，也不写 run-end。这和中断不同。
- setup 失败或超时的 plugin，和停下时超过 1 分钟的 plugin，启动时 core 没等完的清理（第 1 步），关机时要等：core 按 setup 的反序关掉开着的 plugin 以后，等这些 plugin 的 scope 关完、还在跑的 setup 也结束，才关 `pico.db`。还在跑的 setup 是被中断、但不理会中断的 setup：超时被中断的，和启动被停下时正在跑的。core 从 fork 一个 setup 起就把它算进关机要等的 fiber，所以启动在哪一步被停下，关机都等它。关机不中断它们，只等；它们结束以前，`pico.db` 一直开着。一个永远不结束的清理让关机一直等，和不理会中断的 handler 一样；daemon 自己不设上限，由 supervisor 在 SIGTERM 之后的停止宽限过了用 SIGKILL 结束 daemon。
- plugin 在关机时（比如在它的 finalizer 里）发的 input 照样连同 run-start 写进去，但不再开始 run，由下次启动时的恢复接上。
- 还开着的 `Transcript.tail` 以中断结束，不管它在哪个 fiber 里消费。core 先中断 tail 正在进行的读（包括在等 `pico.db` 连接的读），等它们停下再关 `pico.db`，所以之后 tail 不再读它（第 17 节）。
- plugin 和客户端发起的调用不写进 transcript。关机时 handler 还没结束的，直接中断：plugin 调用方跟着一起停下，客户端得到连接错误（第 16 节）。handler 已经结束的，关机等 core 编码完它的 output 再往下走，同样不写 entry。
- 正在进行的模型调用直接放弃，启动后重新调用。文件没变时，重建出的 Context 字节相同，5 分钟内 prompt cache 照样能命中（推测，由字节确定推出）。
- 后台进程随 daemon 一起结束。怎么报告这些 job，由 job plugin 决定。

## 14. 依赖

- plugin 在 manifest 的 `requires` 里声明依赖。类型从对方的 `/api` 入口导入，这个入口只放数据。
- 调用别的 plugin 的 action 是硬依赖。core 在调用时检查：对方不在 `requires` 里，这次调用作为缺陷失败（`UndeclaredDependency`）。
- 可选的依赖写在 manifest 的 `optional` 里，用 `Actions.find(def)` 调用，对方没开时返回 None。`Actions.find` 在 handler 或 `afterStartup` 的工作里调用，不在 setup 里调用。对方关掉，不会连带关掉自己。
- 监听别的 plugin 定义的 hook，只需要 import 它的 `/api`，不算依赖。对方被关掉，这个 hook 就不再触发。
- 调用时仍然用 schema 校验 input 和 output。
- 启用哪些 plugin，在启动时一次算出来。一个 daemon 进程里这组 plugin 不变。
  - host 先算五种关掉的原因：`pico.toml` 里这个 plugin 的表写了 `enabled = false`，或者表里没写 `enabled`、plugin 声明了默认关（`Disabled`，用 `by` 记来源：`Config` 是 `pico.toml` 关的，`Default` 是默认关）；设置不合它的 settings schema（`BadSettings`）；没有能用的 plugin（`Broken`），比如目录里的模块 import 失败，import 超过 1 分钟没完成，默认导出或者内置 plugin 的定义不是 core 能用的 `Plugin.define(...)` 的值，或者目录名不等于 id 的 `<name>`；plugin 目录和内置 plugin 或 host 自己的 plugin 有同一个 id（`DuplicateId`）或同一个 `<name>`（`SharedName`），见下一条。被 host 关掉的 plugin 不交给 core。
  - **同一个 id 或 `<name>` 时，内置 plugin 和 host 自己的 plugin 留下**，冲突里的 plugin 目录关掉，daemon 照常启动（[packages/host/src/plugin-conflict.ts](../packages/host/src/plugin-conflict.ts) 的 `idClashes` 和 `nameClashes`）。这样升级 pico 加进一个内置 plugin 时，旧的 plugin 目录顶不掉它。
    - 同一个 id：一组是 host 自己的两个 plugin，加上找到的每个读出了 id 的 plugin，不管开不开；目录名不等于 `<name>` 的目录不算（第 20 节）。组里有内置 plugin 或 host 的 plugin 时，组里能用的 plugin 目录都以 `DuplicateId` 关掉，不管它的表怎么写：`[plugins."<id>"]` 这张表归内置或 host 的那个 plugin，开它也开不起这个目录。`config_get`、`config_set`、`plugins_enable` 和 `plugins_disable` 按这个 id 找到的也是内置或 host 的那个（[packages/host/src/known-plugin.ts](../packages/host/src/known-plugin.ts) 的 `knownPlugins`）。
    - 同一个 `<name>`：一组是 host 自己的两个 plugin，加上 host 算完别的原因以后还要启动的 plugin。这一步在 core 算 `Requires` 之前，所以 core 之后会关掉的 plugin 也算在内。组里有内置 plugin 或 host 的 plugin 时，组里的 plugin 目录以 `SharedName` 关掉。表里关着的目录和关着的内置 plugin 不在组里：内置的那个关着时，同 `<name>` 的目录照常启动。
    - 两个原因都带着组里别的 plugin，每个写成状态表里那样的来源（`Host`、`Builtin` 或 `Directory`）加 id；`SharedName` 还带着那个 `<name>`。`requires` 写的是 id，core 按 id 找（[packages/core/src/load.ts](../packages/core/src/load.ts) 的 `load`）：同 id 时这个 id 归内置或 host 的那个 plugin，依赖它的 plugin 跟着那个 plugin 开或关；只同 `<name>` 时，关掉的目录有它自己的 id，依赖这个 id 的 plugin 由 core 按 `Requires` 关掉。
    - 一组里有两个或更多内置 plugin 或 host 的 plugin 时，没有谁该让，这是 daemon 的缺陷：启动以缺陷结束，daemon 以 1 退出，和读不出 id 的内置 plugin 一样（第 20 节）。两个 plugin 目录不会同 id 或同 `<name>`（第 20 节），所以同 id 或同 `<name>` 的冲突里总有一个内置 plugin 或 host 的 plugin 留下。
  - core 再算另外几种：`requires` 里的 plugin 没开（`Requires`），setup 失败（`SetupFailed`），setup 超过 1 分钟（`SetupTimedOut`），和下一条的四种冲突。一个 plugin 只带一个原因，是最先关掉它的那一个。
  - **冲突**：core 查四种冲突。任何 setup 之前查两种：两个 plugin 定义同一个 action 名字，或者一个 plugin 定义了两次（`DuplicateAction`，第 11 节）；`requires` 成环（`RequiresCycle`）。所有 setup 跑完以后查另外两种（第 13 节第 1 步）：两个开着的 plugin 登记同一个 provider 名字（`DuplicateProvider`，第 9 节）；hook 的顺序没法满足（`HookOrder`，第 10 节“排序”）。
    - **谁让步**：host 交给 core 的每个 plugin 带着它让不让步（[packages/core/src/plugin.ts](../packages/core/src/plugin.ts) 的 `Enabled` 的 `yields`）：plugin 目录让步，内置 plugin 和 host 的 plugin 不让步。core 不知道 plugin 从哪来，只看 `yields`，所以规则只在 core 一处（[packages/core/src/conflict.ts](../packages/core/src/conflict.ts) 的 `turnedOff`）。这照 systemd 的做法：事务里出现 ordering cycle 时，它删掉环上不要紧的 job，环上全是要紧的 job 时整个事务失败。
    - 一个冲突里让步的 plugin 都关掉，不让步的留下。冲突里只有 plugin 目录时，它们都关掉：pico 分不清用户要的是哪一个。比如两个目录都定义 `read`，两个都关掉；一个目录定义了 `daemon_status`，这个目录关掉，`pico/daemon` 照常开着，`daemon_status` 还是它的。
    - 不让步的 plugin 之间仍然冲突时，没有谁该让，这是 daemon 的缺陷：启动以缺陷结束，daemon 以 1 退出，stderr 写出冲突，比如 `<action> is defined by both <id> and <id>`。比如内置 plugin 之间、内置和 host 的 plugin 之间定义同一个 action，或者环上没有 plugin 目录。交给 core 的两个 plugin 同 id（`<id> is enabled twice`）也是缺陷：host 交给 core 的 id 各不相同（见上一条）。
    - 一种查完再查下一种，被关掉的 plugin 不再参加之后的检查。同名的两种（action 名字、provider 名字）里，先处理有不让步的 plugin 参加的冲突：比如一个目录定义的一个 action 和内置 plugin 重名、另一个 action 和另一个目录重名，它因为前一个冲突关掉，另一个目录照常开着（[packages/core/src/conflict.ts](../packages/core/src/conflict.ts) 的 `firstClaim`）。顺序的两种（`requires` 成环、hook 顺序）不分先后，core 按固定的顺序找，先找到哪个先处理哪个。`requires` 环上一个 plugin 关掉，环上别的 plugin 都按 `Requires` 跟着关，所以先处理哪个环只改原因，不改关掉哪些。hook 顺序不一样：两个目录的 handler 互相成环、其中一个又和内置 plugin 成环时，core 可能先找到前一个环，把两个目录都关掉，虽然只关后一个环里的那个目录就够了。setup 之前的两种检查看交给 core 的全部 plugin，这时 `Requires` 还没算，所以之后会因为 `Requires` 关掉的 plugin 也参加。
    - 关掉的 plugin 带着冲突的名字和冲突里别的 plugin 的 id（`plugins`）：`DuplicateAction` 带 `action`，`DuplicateProvider` 带 `provider`，`HookOrder` 带 `hook`（`action.call` 或 `context`）和 `conflict`（`cycle` 或 `wildcard`）。`RequiresCycle` 的 `plugins` 从这个 plugin 依赖的那个开始，按 `requires` 排，所以“自己、`plugins`、自己”就是这个环，像 Cargo 和 systemd 报环时写出的路径。只和自己冲突时（两次定义同一个 action、两次登记同一个 provider、依赖自己、自己的 handler 顺序矛盾），`plugins` 是空的。依赖它们的 plugin 按 `Requires` 跟着关，setup 跑完以后才查出的冲突也一样。
  - 这三个 1 分钟的上限各管一步：import 一个 plugin 目录、setup 一个 plugin、停下一个 setup 以后被冲突关掉的 plugin（第 13 节第 1 步）。一次启动里卡住几步，就绪就晚几分钟，但 supervisor 不会因此杀掉 daemon：每一步开始时 daemon 报一行启动进度，supervisor 从最后一行进度重新算就绪超时（第 15 节“就绪”）。
  - host 把两边合成一张表：每个内置 plugin 一行，带 id 和状态；找到的每个 plugin 目录一行，带目录、id（`Broken` 的目录可能读不出 id）和状态。关着的 plugin 恰好带一个原因。一个 plugin 同时有几个 host 的原因时，`Broken` 优先，其次 `DuplicateId`，然后 `Disabled`，然后 `BadSettings`；`SharedName` 只给本来要启动的 plugin。`Disabled` 排在 `BadSettings` 前面这一条，只在 host 读得出开关时适用：`[plugins."<id>"]` 不是表，或者 `enabled` 不是 `true` 或 `false`，host 分不清用户要开还是要关，所以不管 plugin 默认开不开，都报 `BadSettings` 而不报 `Disabled`，原因指出写错的那一项；`Broken` 和 `DuplicateId` 照样排在它前面。按默认值报 `Disabled` 会把 `"pico/browser" = true` 这种写错藏起来。
  - 关掉一个 plugin 前，设置页提示哪些 plugin 会跟着关。

## 15. 进程、重启和 config

```mermaid
flowchart TD
  A[pico-agent daemon start / stop] -->|launchctl bootstrap / bootout| L[登录项 LaunchAgent]
  L -->|启动, 崩溃后重启| S[pico-supervisor]
  C[pico-agent daemon restart / status] -->|控制 socket| S
  S -->|启动, SIGTERM, 读 stdout 和 stderr| D[daemon]
```

### 进程

- **supervisor 管 daemon 进程。** 它是 `crates/supervisor` 里的 Rust 程序 `pico-supervisor`，不 import 任何 pico 包。命令行是 `pico-supervisor run --home <home> [计时参数] -- <daemon 的命令>`（[crates/supervisor/src/main.rs](../crates/supervisor/src/main.rs)），状态机是 [crates/supervisor/src/supervisor.rs](../crates/supervisor/src/supervisor.rs) 里的 `Supervisor`。编译出 daemon 之前，daemon 的命令是 `<bun 的绝对路径> --no-install <checkout>/apps/daemon/src/main.ts --home <home>`。supervisor 给 daemon 设好 `PICO_HOME`，它的 stdin 是空的。
- **装好的 daemon 永远跑在 supervisor 下**，由登录项启动。测试和开发可以直接运行 daemon（`bun run daemon`），P2 和 P3 的测试就是这样；这时没有 supervisor，daemon 崩溃了没人重启它。
- **登录项**：只有 macOS 有，是 `gui/<uid>` 域里的一个 LaunchAgent，登录时启动一个 home 的 supervisor。`pico-agent daemon start` 写它、`stop` 删它（第 18 节）。Linux 和 Windows 还没有登录项。plist 由 [apps/cli/src/launch-agent.ts](../apps/cli/src/launch-agent.ts) 的 `launchAgent` 生成：
  - 标签是 `dev.pico.agent.supervisor.<home 真实路径的 sha256 的前 12 个十六进制字符>`（第 20 节），文件是 `~/Library/LaunchAgents/<标签>.plist`。
  - 它运行 `pico-agent` 所在 checkout 的 `target/release/pico-supervisor`（`bun run build:supervisor` 编出来），工作目录是这个 checkout，不复制进 home。checkout 要在本地磁盘上：launchd 启动的进程读网络卷上的文件（比如 ovnfs 的 checkout）时，macOS 弹出网络卷权限的询问，进程卡在打开自己的可执行文件上，一直等到有人回答（实测）。
  - `start` 不留下一启动就退出的登录项（[apps/cli/src/login-item-supervisor.ts](../apps/cli/src/login-item-supervisor.ts)）：它从第一次问 supervisor 起最多等 15 秒，最后一次请求到时就截断，所以“15 秒内没有回答”的消息在 15 秒左右出来；每次问过就看一次 `launchctl print` 的 `runs` 和 `pid`，只收 pid 和 launchd 跑着的那个相同的 supervisor 的回答：冻住的、不是 launchd 启动的 supervisor 在 `start` 等的时候恢复过来回答，不算登录项起来了。它等的那次运行在有 supervisor 回答之前就结束了（`launchctl print` 每启动一次 job 把 `runs` 加一），`start` 就 `bootout` 这个 job、删掉 plist，以 1 结束，并打印那次运行写进 `launchd.log` 的最后几行。比如手动启动、又被冻住的 supervisor 拿着 home 锁时，launchd 启动的 supervisor 以 1 退出，`launchd.log` 里写着拿着锁的那个的 pid；不这样做的话，launchd 每 10 秒重启它一次。
  - `RunAtLoad` 为真。`KeepAlive` 是 `{SuccessfulExit = false}`：supervisor 崩溃或被杀死时 launchd 重启它，收到 SIGTERM 后以 0 退出的 supervisor 不重启。`ExitTimeOut` 是 20 秒，比停止宽限的 10 秒长，所以 `bootout` 时 supervisor 来得及 SIGKILL 卡住的 daemon；没有这一项，launchd 5 秒后就 SIGKILL supervisor（实测）。`ProcessType` 是 `Interactive`。环境变量有 `HOME`、`PICO_HOME` 和一个找得到 bun 的 `PATH`，`PATH` 里每个目录只出现一次，bun 所在的目录在最前面。stdout 和 stderr 写进 `<home>/state/supervisor/launchd.log`。不设 `AbandonProcessGroup`。
- **进程组**：daemon 留在 supervisor 的进程组里。supervisor 收到 SIGTERM 或 SIGINT 时，先给 daemon 发 SIGTERM，最多等停止宽限（10 秒），还没退出就 SIGKILL，然后删掉自己的 `control.json`（只删还写着自己 token 的那份），以 0 退出。重启正在停 daemon 时收到，它不重新计时，照那次 SIGTERM 的期限 SIGKILL。停的这段时间里，控制请求马上得到 503，回答是 `{"error": "the supervisor is stopping", "reason": "stopping"}`。cli 以 69 结束，按 `reason` 认出它（不比对文字），自己写出 `the supervisor is stopping`：不给下一步，`restart` 也不代替 `start`，因为这个 supervisor 还在，只是正在退出。supervisor 死掉时（比如被 `kill -9`），launchd 给它进程组里剩下的进程发 SIGTERM，daemon 关机退出，launchd 再按 `KeepAlive` 重启 supervisor，新的 supervisor 启动新的 daemon，不留孤儿进程。launchd 两次启动之间至少隔 10 秒：跑了 10 秒以上的 supervisor 被杀后马上重启（实测 0.6 秒），刚启动就被杀的要等到 10 秒（实测 10.1 秒）。
- **已知的缺口**：launchd 只给剩下的进程发 SIGTERM，不发 SIGKILL，所以不理会 SIGTERM 或者被冻住的 daemon 在 supervisor 崩溃后活下来；手动启动、不在 launchd 下的 supervisor 被 `kill -9` 时，它的 daemon 也留下来。这时下一个 daemon 拿不到 home 锁，以 1 退出，supervisor 按失败退避，`pico-agent daemon status` 显示的 stderr 末尾写着 `another daemon holds <home>; the last daemon.json there names pid <pid>`。用户停掉那个进程，再运行 `pico-agent daemon restart`。
- **控制 socket** 只监听 `127.0.0.1` 的随机端口（[crates/supervisor/src/control.rs](../crates/supervisor/src/control.rs)）。端口、token 和 supervisor 的 pid 写在 `<home>/state/supervisor/control.json`，权限 0600。token 是 32 个随机字节，每次启动换一个；请求用 `Authorization: Bearer <token>` 带上它，比较的时间和内容无关，没带或带错得到 401；带 `Origin` 头的请求（浏览器发的）得到 403。它只提供 `GET /status` 和 `POST /restart`，别的路径得到 404。启动和停止 supervisor 本身是 launchd 的事，照 `brew services` 的做法由 `pico-agent daemon start|stop` 驱动（第 18 节），所以控制 socket 没有 `start` 和 `stop`。supervisor 按到达的顺序一个一个处理控制请求。它同时最多接 8 个连接，多出来的马上关掉；每个请求从接受连接起 2 秒内要到齐，否则得到 400，所以慢慢发字节的客户端占不住线程。
- **就绪**：daemon 的 stdout 出现就绪行 `pico-daemon ready <url>`，这次启动就成功了。daemon 要等每个 plugin 都 import 完、setup 完才打印就绪行（[apps/daemon/src/daemon.ts](../apps/daemon/src/daemon.ts)），而 host import 一个 plugin 目录（[packages/host/src/plugin-dirs.ts](../packages/host/src/plugin-dirs.ts) 的 `defaultImportDeadline`）和 core setup 一个 plugin、停下一个 setup 以后被冲突关掉的 plugin（[packages/core/src/load.ts](../packages/core/src/load.ts) 的 `defaultSetupTimeout`，两者共用）各有 1 分钟的上限（第 14 节），所以一次启动可能远超 90 秒。supervisor 按启动进度计时：
  - **启动进度**：daemon 每开始一步启动，就在 stdout 打印一行 `pico-daemon booting <步骤>`（[apps/daemon/src/boot-step-line.ts](../apps/daemon/src/boot-step-line.ts) 的 `bootStepLine`）。步骤依次是 import 每个 plugin 目录 `importing plugin directory <目录>`（关着的也算，第 20 节），检查 plugin 的设置 `checking plugin settings`，打开并迁移 `pico.db` 的 `opening pico.db`，每个 plugin 的 setup `setting up <id>`（host 自己的 `pico/config`、`pico/plugins` 和内置 plugin 也算；因为 `requires` 没开或者 setup 之前就查出冲突而不 setup 的 plugin 没有这一行），按 setup 的反序停下每个 setup 以后被冲突关掉的 plugin `stopping <id>`（第 13 节第 1 步；没有这样的 plugin 就没有这一行），恢复没结束的 run `recovering interrupted runs`，最后开始 `Lifecycle.afterStartup` 登记的后台工作 `starting background work`。步骤照 systemd 的 `STATUS=`（`Processing requests...`、`Reloading configuration...`）写成一个进行时短语，不带期限的数字。一行只有一个步骤：目录名里的控制字符、双引号和反斜杠照 systemd 的 `cescape` 写成 C 的转义：`\n`、`\t` 这类有字母的写字母，`\"` 和 `\\` 前面加反斜杠，别的控制字符按 UTF-8 字节写成八进制（`\001`），所以目录名拆不成两行，也伪造不出就绪行。进度行只有步骤、目录和 plugin id，不带 token，也不带 plugin 的设置。
  - **谁报步骤**：core 和 host 不碰 stdout。它们把步骤作为一个类型交出来（[packages/core/src/boot-step.ts](../packages/core/src/boot-step.ts) 和 [packages/host/src/boot-step.ts](../packages/host/src/boot-step.ts) 的 `BootStep`）：daemon 经 `Host.layer` 的 `onBootStep` 传进一个函数，host 把它再传给 `Core.layer`，daemon 把步骤写成一行再打印。不传 `onBootStep` 时什么都不报。
  - **哪些事算步骤**：从第一行进度到就绪行之间，每件可能卡住的事都在某一步里，所以超时的原因不会写出一个已经做完的步骤。停下一个被冲突关掉的 plugin 也是一步，因为它的 finalizer 可能卡住：这一步有自己的 1 分钟上限，也有自己的一行进度，所以前一个 setup 用了快 1 分钟、紧接着一个 finalizer 卡住，supervisor 也不会杀掉 daemon；finalizer 同步卡住事件循环时，超时的原因写出 `stopping <id>`。最后一步 `starting background work` 一直算到就绪行：后台工作和被接上的 run 从这时起与启动的其余部分同时跑，daemon 自己再建状态表，在内存里生成 token，同步地在 `127.0.0.1` 上绑一个端口，在 `pico.db` 刚迁移过的 state 目录里写一个小文件 `daemon.json`，然后打印就绪行。监听和写 `daemon.json` 不单独算一步：它们本身很难卡住，这时更可能卡住的是同时跑着的后台工作，再加一步（比如 `starting the listener`）会把后台工作卡住说成监听卡住。所以文件系统卡住了 `daemon.json` 的写入时，原因也是 `starting background work`。第一行进度之前的事（拿 home 锁、读 `pico.toml`、共享模块、列出并 stat plugin 目录）也不算步骤：这时 status 没有步骤，超时的原因也不提步骤。plugin 的代码同步卡住事件循环时（比如一个从不让出的循环），哪一步都走不下去，host 和 core 的 1 分钟上限也到不了：supervisor 在最后一行进度之后一个就绪超时杀掉 daemon，原因写的是那时正在进行的一步。这一步不一定是卡住它的 plugin 的：一个 plugin 在 setup 里分出去的 fiber 可以在别的 plugin 的 setup 时卡住；后台工作或被接上的 run 卡住时，原因是 `starting background work` 或 `recovering interrupted runs`。
  - **期限**：就绪期限是这次启动和最后一行进度中较晚的那个，加上就绪超时，默认 90 秒（[crates/supervisor/src/policy.rs](../crates/supervisor/src/policy.rs) 的 `Timing`，在 [crates/supervisor/src/supervisor.rs](../crates/supervisor/src/supervisor.rs) 的 `ready_deadline` 里算）。这是 systemd 的 `EXTEND_TIMEOUT_USEC` 的做法：每一步把期限往后推一个超时，整个启动没有总的上限（实测 systemd 255：每步推 5 秒、4 步共 12 秒的服务起来了；第二步之后卡住的服务在第二步后 5 秒被杀）。90 秒是 systemd 的 `DefaultTimeoutStartSec`，够一步的 1 分钟上限加余量。所以卡住几个 plugin 的 import、setup 或停下，daemon 都能起来，那些 plugin 关着、带着各自的原因。期限到了还没有就绪行，supervisor SIGKILL daemon，算一次失败。
  - **怎么算一行**：supervisor 把 `<步骤>` 当成不透明的文字，像 systemd 对待 `STATUS=`，它不认识 pico 的步骤。一行里最早出现的 `pico-daemon booting ` 或 `pico-daemon ready ` 算数，它后面到行尾的文字（只去掉换行符，空格照留）是步骤或 url（[crates/supervisor/src/daemon.rs](../crates/supervisor/src/daemon.rs) 的 `StdoutLine`）。daemon 自己的行总以前缀开头，所以 plugin 先打印了没换行的文字，daemon 的下一行接在它后面，也照样认得出；超过 64 KB 的一行切成几段读，supervisor 跨段接着找，前缀切在两段之间也不丢。找到前缀以后，它只留前缀后面的头 64 KB，这一行余下的部分到换行为止都不看：plugin id 或目录名再长，daemon 的这一行也认得出，status 和超时原因里的步骤截在 64 KB，supervisor 的内存不随行长增长，余下部分里像前缀的文字也不算数。目录名里的 `pico-daemon ready ` 在 booting 前缀之后，所以不算就绪行。一行按读 stdout 的线程交出它的时间算：期限之前交出的进度行推后期限，期限之后交出的就绪行不算。读 stdout 的线程和控制 socket 交出行和请求时都要拿同一把锁（[crates/supervisor/src/inbox.rs](../crates/supervisor/src/inbox.rs) 的 `Inbox`），拿着锁记下时间、排进队列。supervisor 每一轮拿着这把锁读当前时间、取空队列，放开锁以后按顺序处理取到的，再用这个时间判断期限。只有就绪期限用这个时间：停 daemon 的宽限、退避和 daemon 跑了多久都用处理完这一轮以后的当前时间，所以处理花的时间不会从 SIGTERM 之后的宽限里扣掉。所以队列总按记下的时间排好，判断期限时，这个时间以前交出的都已经处理过，期限前交出的一行不会输掉；读到了还没交出的一行，交出的时间在这次判断之后，留到下一轮。supervisor 拿着锁只取空队列，不停涌来的行也挡不住判断。一次启动只认自己的管道：上一次启动留下的子进程还在往旧管道写的进度行，不推后这一次的期限。
  - **plugin 也能写 stdout**：plugin 的代码跑在 daemon 进程里，能打印像进度行或就绪行的文字，就绪行一直如此。一行里 plugin 打印的前缀在 daemon 的前缀之前时，算的是 plugin 的：假的就绪行让 supervisor 报告 daemon 在 plugin 写的 url 上就绪；假的进度行推后期限，也换掉 status 显示的步骤和超时原因写出的步骤。只有 daemon 自己的步骤经过转义，plugin 写的文字照原样进 status、超时原因和终端，控制字符也一样（比如以 `\r\n` 结尾的一行留下的 `\r`），和 status 里 stderr 的末尾一样。pico 不防这一点：plugin 是受信任的进程内代码；不管 plugin 打印什么，每一步仍受 host 和 core 自己的 1 分钟上限约束；一行假的进度只能推迟 supervisor 杀掉一个事件循环被 plugin 卡死的 daemon。
- **崩溃和退避**（[crates/supervisor/src/policy.rs](../crates/supervisor/src/policy.rs)，沿用旧版 supervisor 的策略）：supervisor 没要求的退出都算失败，退出码 0 也算；就绪前退出和就绪超时也算。连续失败时，下次启动前依次等 1、2、4 秒……最多 60 秒；daemon 连续跑满 60 秒后再失败，从 1 秒重新算。5 分钟内失败 3 次是崩溃循环，status 标出它，退避照常。计时都能用 `run` 的参数改短，测试就这样做。
- **退出码 78 不重试**：daemon 以 78 退出（`BadConfig`）时，supervisor 不再启动它，状态变成 `stopped`，带着原因，等 `restart`。
- **重启**：重启请求先得到回复，回复里是这次要启动的 launch 的编号。supervisor 写完回复、关掉自己这一半连接，等客户端关掉连接，最多等 1 秒，然后才给 daemon 发 SIGTERM。像 `fetch` 这样的客户端读完回复就关连接，所以请求重启自己的 daemon 在 SIGTERM 之前已经拿到回复。1 秒内不关连接的客户端可能还没读到回复就收到 SIGTERM，这时按下面“重启”一节的规则，这次调用启动后得到 `interrupted`。这 1 秒属于 `stopping` 状态，supervisor 不停下来等它：status 照常马上回答，supervisor 收到 SIGTERM 或 SIGINT 时也不等这 1 秒，马上停 daemon。停止宽限从发出 SIGTERM 算起，到了 daemon 还没退出就 SIGKILL；daemon 退出后再启动新的。重启进行中又来一个重启，回复同一个编号，不多重启一次。daemon 处在 `backoff` 或 `stopped` 时，重启马上启动它。重启清零失败计数，supervisor 要求的退出不算失败。
- **启动诊断**：daemon 不另开通道。supervisor 按段读 daemon 的 stdout 和 stderr：一段读到换行为止，最长 64 KB，更长的行和不换行的输出切成几段，所以一行再长也撑不大 supervisor 的内存；找进度行和就绪行时 supervisor 把几段接回一行（见上面“怎么算一行”）。每一段写进 `daemon.log`（[crates/supervisor/src/daemon_log.rs](../crates/supervisor/src/daemon_log.rs)；daemon 跑着时也一样，再写一段会超过 10 MB 时先把它换成 `daemon.log.1`，只留一份，所以 `daemon.log` 不超过 10 MB）。一个 supervisor 的所有启动共用这一个写入者，所以上一次启动留下的子进程还拿着管道在写时，两次启动的输出也一起算进这 10 MB。supervisor 还留着当前这次启动 stderr 的最后 20 段（最多 4 KB）。一次启动失败（就绪前退出、超时、78、就绪后崩溃）时，原因和这段 stderr 成为 status 的 `lastFailure`。所以 daemon 起不来时，`pico-agent daemon status` 也显示出错的 `pico.toml` 行，或者拿着 home 锁的那个 daemon 的 pid。
- **status** 是一个 camelCase 的 JSON：`state`（`starting`、`up`、`stopping`、`backoff` 或 `stopped`）、`launch`（当前或最后一次启动的编号）、daemon 的 `pid`、`bootStep`（`starting` 时是最后一行启动进度去掉前缀的文字，还没有进度行时和别的状态下是 null；和 systemd 的 `StatusText` 一样不带时长）、`url`、`uptimeMs`、`nextLaunchInMs`、`restarts`、`lastExit`、`crashesInWindow`、`crashLoop`、`lastFailure`（`launch`、`reason`、`stderr`）、`supervisorPid`、`home`、`daemonArgv`、`readyTimeoutMs` 和 `stopGraceMs`，从不带 token。就绪超时的 `lastFailure.reason` 写出最后一步，比如 `start timed out after 90000 ms at boot step "setting up acme/beta"; killed it`；没有进度行时是 `start timed out after 90000 ms without a ready line; killed it`。它的 schema 是 `@pico/protocol` 的 `SupervisorStatus`（[packages/protocol/src/supervisor-status.ts](../packages/protocol/src/supervisor-status.ts)），cli 和 `daemon_status` 都用它解码。
- **实例锁**：supervisor 在 `<home>/state/supervisor/supervisor.lock` 上拿一把独占文件锁，一直拿到退出。拿不到时，stderr 写出 `did not start: another supervisor runs on <home>`（读得到 `control.json` 时带上它记的 pid），以 1 退出。过期的 `control.json`（端口没人监听，或者被别的程序占了）不挡新的 supervisor：锁是另一个文件，新的 supervisor 启动时覆盖 `control.json`。启动时建不出 supervisor 的目录、锁不了 `supervisor.lock`、打不开 `daemon.log` 或者写不了 `control.json` 时，stderr 写出 `did not start: cannot <动作> <文件>: <系统给的原因>`，以 1 退出。`daemon.log` 在写 `control.json` 之前打开，所以打不开它时不留下 `control.json`。
- **客户端**：
  - `pico-agent daemon restart|status` 直接连 supervisor 的控制 socket，不经过 daemon，所以 daemon 卡住或没起来时也能用（第 18 节）。
  - 读控制 socket 的客户端在 `@pico/protocol`（[packages/protocol/src/supervisor-client.ts](../packages/protocol/src/supervisor-client.ts)），cli 和 `pico/daemon` 共用它：`supervisorStatus`、`supervisorAnswer` 和 `requestRestart`，没有 supervisor 回答时都以 `NoSupervisor` 失败，它带着 home 和原因，消息由这两样得出。`control.json` 的 schema 不导出。请求带着 token，所以原因里只有客户端自己写的文字：回答不是期望的状态码时，原因写出状态码；回答的 `reason` 是 `stopping` 时，客户端再加上 `the supervisor is stopping`。回答里别的文字（比如 `error`）不进原因：控制端口上可能是别的程序，它能把 token 写进回答，原因又会进模型看到的失败和 `pico.db`。cli 再按原因加上自己的下一步，退出码也由 cli 定。
  - `pico/daemon` 是 `apps/daemon` 定义的内置 plugin（[apps/daemon/src/daemon-plugin.ts](../apps/daemon/src/daemon-plugin.ts) 的 `Daemon` 和 `daemonPlugin`），和别的 plugin 一样默认开。它提供 `daemon_status`（query）和 `daemon_restart`（command，不可重放），都是 `expose: "never"`，模型看不到。`daemon_status` 的回答是 supervisor 的 status（`Supervised`），或者没有 supervisor 回答和原因（`Unsupervised`，带 `NoSupervisor` 的 `reason` 和消息），不算失败：`systemctl status` 和 `brew services info` 也把没在跑的服务报成一种状态。`daemon_restart` 见下面“重启”。两个都不带 token 回答。
  - `daemon_stop` 等有调用方时再做，比如外壳。那时还要定下：从 daemon 里面 stop 时，这次调用的结果怎么记下。`start` 不是 action，因为那时 daemon 不在。
- **daemon 进程**：`bun --no-install apps/daemon/src/main.ts [--home <dir>]`，也就是 `bun run daemon`。`--no-install` 让 Bun 不替 plugin 安装缺的包。
  - **home**：`--home` 给的目录，没有就用环境变量 `PICO_HOME`，都没有时是 `~/.pico-next`。切换到新 pico 以前不用 `~/.pico`，那是旧版 pico 的。daemon 和 `pico-agent`（第 18 节）用同一条规则 `resolveHome`（[packages/protocol/src/home.ts](../packages/protocol/src/home.ts)），各自解析自己的参数。
  - **home 锁**：daemon 先在 `<home>/state/daemon.lock` 上拿一把独占锁（SQLite 的 `locking_mode = EXCLUSIVE` 加 `BEGIN EXCLUSIVE`），再建 host，一直拿到退出。锁是操作系统的文件锁，进程死了就自动放开，崩溃不留下要清理的东西。daemon 把锁的句柄放在一个 scope 里，由它的 finalizer 关闭，所以句柄一直有引用：没有引用的 SQLite 句柄会被垃圾回收关掉，锁也就跟着放开了。锁被别的 daemon 拿着时启动失败：退出码 1，stderr 写出“另一个 daemon 拿着这个 home”，读得到 `daemon.json` 时再写出它记的 pid。这个 pid 不一定是拿着锁的那个：被 `kill -9` 的 daemon 留下的 `daemon.json` 记着死掉的 pid，直到下一个 daemon 启动完重写它，所以 stderr 只说这是最后一份 `daemon.json` 记的 pid。启动失败时不打印就绪行，也不写 `daemon.json`。两个同时启动的 daemon 只有一个拿得到锁，所以不会有两个 daemon 打开同一个 `pico.db`。
  - **先启动，后监听**：所有 setup 返回以后（第 13 节第 1 步），daemon 才在 `127.0.0.1` 上监听一个随机端口（端口 0），从不用固定端口，也不监听别的地址。
  - **token**：每次启动生成一个新的随机 token，32 个字节，来自密码学安全的随机源，写成 base64url。客户端每个连接都要带上它（第 16 节）。
  - **`daemon.json`**：开始监听以后，daemon 把 `{ pid, port, token, protocolVersion }` 写进 `<home>/state/daemon.json`，权限 0600。写法和 `pico.toml` 一样：在旁边独占创建一个临时文件，再改名过去，所以读的人不会读到写了一半的文件，这个路径上的符号链接也不会被写穿。正常关机时，listener 关掉以后删掉它，但只删还写着自己 token 的那份。崩溃留下的文件是过期的，下次启动会覆盖它。客户端读它时检查每个值：`pid` 和 `protocolVersion` 是正整数，`port` 是 1 到 65535 的整数，`token` 是 43 个 base64url 字符（daemon 写的就是 32 个随机字节的 base64url，不带 `=`）；多出的键忽略，和 `Initialize` 一样，新版 daemon 多写一个键，旧版客户端照样读得懂。文件读不了、坏了、连不上或者 token 被拒绝，客户端都当连不上 daemon，并说出原因（第 16 节“连接”）。`@pico/protocol` 导出这个文件的 schema、读它的函数和连接函数（第 16 节）。
  - **就绪行**：`daemon.json` 写好以后，daemon 在 stdout 打印一行 `pico-daemon ready ws://127.0.0.1:<port>/rpc`，不带 token。它前面是每一步的启动进度行（见上面“就绪”）。这和旧版 daemon 的就绪行相同，旧版 supervisor 按前缀 `pico-daemon ready` 匹配。日志都写到 stderr。
  - **退出码**：SIGTERM 或 SIGINT 关机后是 0；关机时有 plugin 死掉（比如它的 finalizer 出了缺陷），退出码是 1，stderr 写出 `pico-daemon: <原因>`；只有中断的关机 stderr 没有这一行。`pico.toml` 解析不了（`BadConfig`）是 78（sysexits 的 `EX_CONFIG`），要用户改文件，supervisor 不重试；plugin 目录参加的冲突都不让启动失败，只关掉冲突里的目录：和内置 plugin 或 host 的 plugin 同 id 或同 `<name>`，以及 core 查出的 action 重名、`requires` 成环、provider 重名和 hook 顺序矛盾（第 14 节）。所以用户的 plugin 不会让 daemon 起不来。其他启动失败（比如 `DatabaseTooNew`、`HostPluginOff`、没有 plugin 目录参加的冲突（内置 plugin 之间、内置和 host 的 plugin 之间，这是 daemon 的缺陷）、home 建不出来、home 锁被拿着、参数不对）是 1。启动失败时 stderr 写出原因，不打印就绪行，也不写 `daemon.json`。

### 重启

- **改动只在重启后生效**：改 `pico.toml`、开关 plugin、换 plugin 代码、升级 pico。没有热重载。一个 daemon 进程里的 plugin 从启动到退出不变，注册表、hook 顺序、`action.call` 的规则都只在启动时算一次。
- **重启就是关机加启动。** 关机只写完已经返回的调用的结果，不写别的 entry（第 13 节）。启动走第 13 节的恢复：可以重放的调用重跑，不能重放的补 `interrupted`，模型接着跑。每次恢复写一条 `resume`，算进停滞计数。
- **代价**：
  - 后台进程随 daemon 结束。
  - 大约 2 秒不可用，客户端要重连。旧版只有一条启动记录：从启动到就绪 2039 毫秒（实测，一个样本）。
  - 正在进行的模型调用要重发。
- **模型只能经过 `pico/pico` 重启 pico**：`pico_restart`（[apps/daemon/src/pico-plugin.ts](../apps/daemon/src/pico-plugin.ts)）用 `Actions.call` 调用 `daemon_restart`，不会陷入循环：
  - supervisor 收下重启请求就回复，然后才发 SIGTERM。handler 收到回复就返回成功，意思是“重启已经开始”。这条结果在关机前写进 `pico.db`（第 13 节不可中断的那一段）。
  - **重启已经交给 supervisor 以后，旧 daemon 不再开始新的工作。** supervisor 回复以后，`pico/daemon` 在 `action.call` 里拦住旧 daemon 里模型和 plugin 发起的每一个调用（它的规则匹配调用链的 `root` 不是 `Client` 的调用），在 `context.entry` 里拦住每一次模型调用（apply 刚写进的结果时），直到关机停下它们（[apps/daemon/src/restart-hold.ts](../apps/daemon/src/restart-hold.ts) 的 `restartHold`）。被拦住的一步没有开始，启动后按第 13 节的恢复处理：下一次模型调用在新 daemon 里发出；一次回复里的第二个 `pico_restart` 不可重放，得到 `interrupted`，所以只重启一次。客户端发起的调用不拦：人这时按停止，停止马上生效，run 不会在新 daemon 里接着跑。
    - **拦多久**：supervisor 回复了却一直不发 SIGTERM（比如回复后被冻住）时，拦截从回复起 5 秒后放开，run 在旧 daemon 里接着跑。关机开始以后，拦截不再按这 5 秒放开，一直拦到关机等完发起重启的 run（见下一条），再过 1 秒才放开。这时 core 已经停下所有 run，还会走到拦截处的只有 plugin 关闭时发起的调用（比如 `afterStartup` 的工作结束时调用的 action），它们最多多等 1 秒。
    - **拦不住的**：`before: "*"` 的 hook 在同一组里按 plugin id 排（第 10 节“排序”），id 排在 `pico/daemon` 前面的 plugin 的 hook 先跑。这样的 hook 经 action 做的事被拦住，它自己的代码照常跑完。core 没有排在所有 hook 前面的位置，`apps/daemon` 拦不住这段代码。
  - **关机等发起重启的 run。** SIGTERM 也可能在 handler 收到回复之前到达，这时关机会抢先停下这次调用，它就没有结果。所以 `daemon_restart` 从发出请求起记下发起它的 run：`pico_restart` 传给它的 session，和模型发出这个调用的那条回复的 seq。关机在关 host 之前等这些 run 走到拦截处，最多 5 秒（[apps/daemon/src/daemon.ts](../apps/daemon/src/daemon.ts)）。走到拦截处的是这个 session 的调用或模型调用，或者同一条回复下的调用（比如别的 plugin 的 hook 为下一个调用发起的调用）；这时 `pico_restart` 的结果已经写进 `pico.db`。只有 supervisor 回复以后走到的才算：回复之前，别的 plugin 的后台工作也可能在这个 session 里发起调用，那时结果还没有写下。5 秒没等到时，daemon 记一条警告 `waiting for the run that asked for the restart timed out after 5s; closing the host`。比如 run 卡在一个排在前面的 `context.entry` hook 里，等它发起的、被拦住的调用：结果已经写下，重启慢 5 秒。又比如用户在回复之前中断了这个 run：这次调用记成 `interrupted`，不会再重启一次。
  - run 在新的 daemon 里接着跑。
  - **没有 supervisor 回答时**（比如 daemon 是 `bun run daemon` 启动的），`daemon_restart` 以 `failed` 结束，消息按 `NoSupervisor` 的 `reason` 写，最后一句是读者能做的事：没有 supervisor 回答时，写出原因，说明 pico 只能经过一个回答的 supervisor 重启自己（没有 supervisor 和 supervisor 冻住时都成立），请用户重启 pico；supervisor 回答 503 说它正在停时，说明 supervisor 正在停、会关掉 pico，pico 下次启动时读 `pico.toml`，这个 run 那时接着跑。cli 的文字不变，还是 `NoSupervisor` 的消息加上 cli 自己的下一步。`daemon_restart` 从不自己启动 supervisor，没有 supervisor 时 daemon 照常运行。控制 socket 的每个请求最多等 3 秒，所以它不会卡住调用。
- **没有“等安全时再重启”。** 重启马上执行。UI 在确认框里列出会受影响的 session 和 job。以后需要时再加选项。
- **重启前先查 `pico.toml`。** `pico-agent daemon restart` 和 `daemon_restart` 先用 host 启动时读 `pico.toml` 的同一份代码检查它（`@pico/host/api` 的 `picoTomlText` 和 `parsedToml`，[packages/host/src/api/pico-toml.ts](../packages/host/src/api/pico-toml.ts)）：启动会以 78 拒绝的（语法错误、`plugins` 不是表）和文件读不了，都拒绝重启，没有这个文件不算错。cli 打印原因，有行号时打印出错的行并指出列；`daemon_restart` 以 `failed` 结束，消息里有原因，有行号时带上那一行。检查之后文件又被改坏，启动时照样会发现（见下面 config 的最后一条）。`pico-agent daemon start` 不先查：它前面没有在跑的 daemon 要保护，`systemctl start` 和 `brew services start` 也不查。`pico.toml` 有错时，新 daemon 以 78 退出，`start` 以 1 结束并打印 status 的内容，登录项留着，supervisor 停在 `stopped` 等 `restart`；改好以后运行 `pico-agent daemon restart` 就起来。
- **`pico-agent daemon restart` 等新 daemon 就绪**，再打印该开却没开的 plugin 和原因（第 18 节）。cli 等的是 supervisor 对这次启动的结论：就绪、失败或停下，自己不另设上限。supervisor 用停止宽限和就绪超时限住每个阶段，就绪超时每一步启动进度都重新算（见上面“就绪”），所以一次一直报进度的启动多久，cli 就等多久。这照 `systemctl start` 的做法：它等 job 的结果，自己不计时（实测 systemd 255：一个 12 秒才就绪、每一步都延长启动超时的服务，`systemctl start` 等了 12 秒，以 0 结束）。等的时候 supervisor 停了（比如另一个终端运行了 `pico-agent daemon stop`），cli 下一次问 status 就马上以 69 结束，写出没有 supervisor 回答的原因，不给下一步：supervisor 停的时候先回答 503，停完删掉 `control.json`，新的 supervisor 要等旧的放开 home 锁才能启动，所以两者之间有一段没有 supervisor 回答，每 100 毫秒一次的询问一般会落在这段里（实测：`restart` 等着一次启动时 supervisor 收到 SIGTERM，cli 在 0.3 秒内以 69 结束，原因是 supervisor 正在停的 503；SIGTERM 后马上启动的另一个 supervisor 拿不到 home 锁，没有启动）。只有接下请求却一直不回答的 supervisor（比如冻住了）才让 cli 等满 3 秒再以 69 结束。Ctrl-C 以 130 结束。cli 没赶上这段空档时（比如替换的那段时间里 cli 被暂停或者机器睡着了），下一次回答 status 的已经是另一个 supervisor。cli 按 `control.json` 里的 token 认 supervisor，token 每次启动 supervisor 都换，所以新 supervisor 用回旧的 pid 也认得出。这时 cli 改等新 supervisor 当前这次启动的结论：新 supervisor 起的 daemon 都在这次重启之后，也就是重启过了。这照 `kubectl rollout status` 的做法：不指定 revision 时它看对象当前的 rollout，等的时候来了新的 rollout，它就等新的。新 daemon 启动失败时，打印 `pico-agent daemon status` 会显示的内容。
- **没有 supervisor 可重启时，`restart` 就是 `start`**：在 macOS 上，没有 supervisor 回答、这个 home 的登录项也没加载时，`pico-agent daemon restart` 做 `pico-agent daemon start` 做的事。这照 `brew services restart` 的做法，它需要时先停，再启动，并登记成登录时启动；systemd 的 `restart` 也会启动没在跑的服务。有 supervisor 回答时总是经过控制 socket 重启，登录项在不在都一样，所以开发和测试里手动启动的 supervisor 照样能重启。登录项加载了却没有 supervisor 回答（supervisor 卡住或崩溃）时，`restart` 不碰它，以 69 结束。

### config

- config 只有一层：全局的 `<home>/user/pico.toml`，由 host 拥有。没有 space 和 profile 层级的 config。
- **格式**：每个 plugin 的设置写在它自己的表 `[plugins."<id>"]` 里。

  ```toml
  [plugins."pico/automation"]
  maxRuns = 3

  [plugins."pico/web"]
  enabled = false
  ```

  - plugin 在 `Plugin.define` 里用 `defaultEnabled` 声明自己默认开不开，不写就是开。表里写了 `enabled`，按 `enabled`；没写，按 `defaultEnabled`；表或者 `enabled` 写错时见下面。内置的和 `<home>/user/plugins/` 里的一样。默认关的 plugin，表里只写设置、没写 `enabled = true` 时仍然关着，不给警告。默认关是正常的状态，host 不为它写日志。没有表的 plugin 用设置的默认值。
  - 两个做同一件事的 plugin（比如 ovnfs 和 git worktree）可以都开着，host 不检查。
  - `enabled` 是保留的键。host 先读它，再把它去掉，用剩下的键解码设置，多余的字段拒收。`enabled` 不是 `true` 或 `false` 时，不管 plugin 默认开不开，都按设置不合 schema 关掉这个 plugin。plugin 的 settings schema 不能声明叫 `enabled` 的顶层字段（union 里任何一支声明了也算），声明了的按 `Broken` 关掉。
  - 没有 settings schema 的 plugin，表里除了 `enabled` 不能有别的键。
  - `[plugins."<id>"]` 不是表（比如 `"pico/web" = false`）：不管 plugin 默认开不开，都按设置不合 schema 关掉这个 plugin。整个 `plugins` 不是表：和解析不了一样，启动失败。
  - 没有哪个 plugin 有这个 id 的表：忽略，启动时给出一条警告。键是合法的 plugin id 时，警告带上目录名等于它的 `<name>` 的每个 `Broken` 目录，不管这个目录读没读出 id。比如 `user/plugins/notes` import 失败时，`[plugins."acme/notes"]` 的警告指向这个目录，提示去看它的状态。键不是合法的 plugin id 时（比如 `notes`、`BAD/notes`），照样警告，但不指向任何目录。
  - `plugins` 以外的顶层键各给一条警告，启动照常。以后读别的顶层键的 PR（比如 daemon 读 `[relay]`）把它加进 host 认识的键。

- **home 的目录**：home 放在哪由 daemon 决定（见上面“进程”），开发和测试用临时目录。host 启动时建好 `state/`，core 在每个 plugin 的 setup 之前建好它的数据目录。

  ```tree
  - <home>
    - user: 你的意图，可以用 git 管理
      - pico.toml
      - plugins: 你自己的 plugin，一个 plugin 一个目录；没有这个目录就是没有
    - state
      - pico.db
      - daemon.lock: home 锁
      - daemon.json: 正在跑的 daemon 的 pid、端口和 token
      - supervisor: supervisor 的文件，权限 0700
        - supervisor.lock: supervisor 的实例锁
        - control.json: 控制 socket 的端口、token 和 supervisor 的 pid，权限 0600
        - boots.log: 每次启动、就绪、失败和重启一行 JSON
        - daemon.log: daemon 的 stdout 和 stderr，再写一段（最长 64 KB）会超过 10 MB 时先换成 daemon.log.1
        - launchd.log: 登录项启动的 supervisor 自己的输出
    - data
      - <name>: 一个 plugin 的数据目录，也就是它的 `PluginData.dir`
  ```

- 判断规则：会提交进 git 的用户意图是 config，写进 TOML；其他都是 state，存进 plugin 自己的库。密钥不在 pico 里：`pico/models` 只从 omp 的 `~/.omp/agent/agent.db`（设置 `authFile`）取密钥，不用环境变量；它只读，不对这个文件开 SQLite 连接（只读的连接也会改写 WAL 库的 `-shm`）：把 `agent.db` 和 `-wal` 的字节读出来，在 models 自己的数据目录 `credentials/` 里写成一份短暂的副本（目录 0700，文件 0600），让 SQLite 从它恢复出完整的库，载入内存交给 pi-ai，再删掉这份副本。setup 和每次复制前都清空这个目录；那里如果是一个链接或者文件，models 只删掉这一项本身，不跟随链接，再建一个真的目录，所以不会改动 pico 数据目录之外的东西。崩溃时留下的副本最多留到 `pico/models` 下一次启动；`pico/models` 关着时不跑任何代码，副本就一直留在这个目录里。pico 从不写 `~/.omp` 下的任何文件（[plugins/models/src/credentials.ts](../plugins/models/src/credentials.ts)）。pico 自己的登录和密钥存储以后再做。
- **host 自己的两个 plugin**：host 用 `Plugin.api` 和 `Plugin.define` 定义 `pico/config` 和 `pico/plugins`，和找到的 plugin 一起交给 core。它们的 handler 用到只有 host 才有的东西：`pico.toml` 的路径、启动时读到的 config、找到的每个 plugin 的定义和 settings schema（关着的也有）、启动时的状态表。
  - `pico/config`：`config_get`（query）、`config_set`（command）。
  - `pico/plugins`：`plugins_list`、`plugins_hooks`（query），`plugins_enable`、`plugins_disable`（command）。
  - 永远开着，没有设置。它们的表里写 `enabled = false` 会被忽略；表里除了 `enabled = true` 还有别的内容（包括 `enabled = false`，或者不是表），启动时给一条 `IgnoredTable` 警告，忽略这张表。core 没能启动其中一个时（比如它的 setup 失败），启动失败，报 `HostPluginOff`，带这个 plugin 的 id 和 core 给的原因。`pico/pico` 经 `requires` 依赖它们，所以它们开着是启动成功的一部分。
  - 所有 action 都声明 `expose: "never"`，不进 `context.actions`，模型看不到。设置页和 cli 经 RPC 按名字调用；模型只能经过 `pico/pico` 调用（见下面“`pico/pico`”）。两个 api 值 `Config` 和 `Plugins` 只从 `@pico/host/api`（[packages/host/src/api/index.ts](../packages/host/src/api/index.ts)）导出。现在调用它们的是 `apps/daemon` 里的 `pico/pico`，它把它们写进 `requires`，用 `Actions.call` 带类型调用；`plugins/*` 还不能 import `@pico/host/api`，等真有 plugin 要调用它们时再放开这条规则。这个入口放 api 值和它们 input、output 的 schema，还有读和检查 `pico.toml` 的 `picoTomlText`、`parsedToml` 和它们的失败 `BadConfig`（见上面“重启前先查 `pico.toml`”）。它的模块只 import effect 和 `@pico/plugin-api`，所以 import 它不会载入 core，cli 也用它解码回答（第 18 节）。
  - 它们的 id 和 `<name>`（`config`、`plugins`）参加启动时同一个 id 和同一个 `<name>` 的检查（第 14 节）。plugin 目录的 id 是 `pico/config`，或者它要启动、`<name>` 是 `config`（比如 `acme/config`），这个目录以 `DuplicateId` 或 `SharedName` 关掉，host 的 plugin 照常开着；内置 plugin 这样是 daemon 的缺陷，启动失败。
  - 它们没有目录。状态表里每一行带来源：`Host` 是 host 自己的 plugin，带 id；`Builtin` 是 daemon 交给 host 的内置 plugin，带 id；`Directory` 是找到的 plugin 目录，带目录，可能带 id。
  - core 在载入时就开始 `afterStartup` 的工作和恢复 run，这时 host 还没建好状态表。`plugins_list`、`plugins_hooks` 和 `config_get` 等 host 建好状态表再返回，所以不会读到空表。
- **action 的形状**：`Config`、`ConfigView`（[packages/host/src/api/config.ts](../packages/host/src/api/config.ts)）里，`Config` 的 action 键是 `get`、`set`；`Plugins`、`PluginsView`、`HookView`（[packages/host/src/api/plugins.ts](../packages/host/src/api/plugins.ts)）里，`Plugins` 的 action 键是 `list`、`watch`、`hooks`、`enable`、`disable`。action 名默认是 plugin id 的 `<name>` 加 `_` 加键（第 20 节），所以这些键就是 `config_get`、`config_set`、`plugins_list`、`plugins_watch`、`plugins_hooks`、`plugins_enable` 和 `plugins_disable`。用到的类型是 `WriteResult`（[packages/host/src/api/write-result.ts](../packages/host/src/api/write-result.ts)），`Revision`（[packages/host/src/api/revision.ts](../packages/host/src/api/revision.ts)），`PluginReport`（[packages/host/src/api/plugin-report.ts](../packages/host/src/api/plugin-report.ts)），`BootWarning`（[packages/host/src/api/boot-warning.ts](../packages/host/src/api/boot-warning.ts)）和 `TomlTable`（[packages/host/src/api/toml-table.ts](../packages/host/src/api/toml-table.ts)）。
  - 写文件的三个 action 返回 `WriteResult`：`Written` 带写完以后这张表的 revision；`Conflict` 带这张表现在的 revision，文件不动。
  - `config_get` 的 `table` 是这个 plugin 的表在文件里现在的样子，没有表时是 `{}`。它是 JSON，装不下的 TOML 值写成文字：带时区的日期时间写成 ISO 8601（`1979-05-27T07:32:00.000Z`），`inf`、`-inf`、`nan` 写成这三个字。不带时区的日期和时间本来就是文字。
  - `settings` 只在 core 开着这个 plugin 时有（`plugins_list` 里它的状态是 `On`），是 host 启动它时用的设置，按它的 settings schema 编码，默认值也在里面。host 自己的 plugin 是 `{}`。关着的 plugin 没有 `settings`，不管是 host 没交给 core 的（`Disabled`、`BadSettings`、`Broken`），还是 host 交给了 core、core 又关掉的（`Requires`、`SetupFailed`、`SetupTimedOut`，包括它的数据目录建不出来，以及四种冲突）。
  - `restartPending` 比的是解析后的值，不比字节，所以只改注释或排版不算。`config_get` 只比这一张表，`plugins_list` 比整个文件。文件现在解析不了时，`plugins_list` 也算要重启。
  - `config_get` 对 host 找到的每个 id 都能用，包括 host 自己的 plugin 和目录没能用、但读出了 id 的 plugin。找不到这个 id 时失败。

- **`config_set` 先校验再写。** 所以走这条路写不进坏的设置。
  - `settings` 是这个 plugin 的整个设置对象，TOML 的形状。里面有 `enabled` 时，不管 schema 收不收，都拒绝，消息说 `enabled` 不是设置，开关要另做一次改动，不点名 action：调用方各有各的开关，比如 `pico/pico` 的 `pico_plugins-enable` 和 `pico_plugins-disable`，或者设置页上的开关。host 用 plugin 的 settings schema 解码它，解码的正好是启动时解码的那部分（表里去掉 `enabled`），多余的字段拒收；不通过就失败，消息指出字段。TOML 装不下的值（比如 `null`）在解码 input 时就被拒绝。通过后原样写进文件，不重新编码，所以默认值不会写进去。`config_get` 写成文字的值原样送回来时，文件里的原值不变。
  - 表里的 `enabled` 保持文件里的样子。这个 plugin 在文件里的值不是表时（比如 `"acme/notes" = false`，启动时以 `BadSettings` 关掉），拒绝写，消息说出这个值，并说开或关这个 plugin 会在它的位置写一张表，或者手改文件，同样不点名 action：换成一张表可能让它下次启动时开起来，而开关只归 `plugins_enable` 和 `plugins_disable` 管。
  - `revision` 必须带，来自 `config_get`。它是这张表解析后的值的散列，只看这一张表，所以写不同 plugin 的两个调用都能写进去。它和这张表现在的 revision 不同时，返回 `Conflict`，文件不动。冲突是 output 的一种结果，不是失败，因为调用方要拿到现在的 revision。
  - 在文件当前的内容上改，只动这张表；新的表接在文件末尾，写成一个 `[plugins."<id>"]` 段。
    - 这次写没改的行，每个字节都不变，行尾注释前的空格也不变，空行也不变，行尾的换行也不变。改的行只有这张表里值变了的键。这次写新写的行，换行和文件第一个换行一样（CRLF 或 LF，toml-patch 也这样认），所以文件原来只用一种换行，写完还是只用这一种；文件末尾没有换行时也一样。文件末尾有没有换行、开头有没有 BOM，写完都和原来一样。
    - 新加的键写在这张表最后一个既不是空行也不是注释的行后面，不写进下一张表上面那些空行和注释里。
    - 旧文件里只有注释的每一行都留下。删掉一个键时，只删它自己的行：值占多行时，连同值里各行的行尾注释一起删；只有注释的行留在原处。多行字符串里以 `#` 开头的行是字符串的内容，不是注释，跟着值走。
    - 原来写成多行字符串（`"""` 或 `'''`）的值，改了以后还是多行字符串，引号不变，只有变了的行变。`'''` 装不下新值时（新值里有 `'''`、控制字符，或者不是文件本身的换行），改用 `"""` 加转义。没变的行原样保留，包括用户自己写的转义：新旧两个值逐行对齐，每个没变的行用它在旧文件里自己的写法，和结束引号在同一行的最后一行也一样。例外：源码里用行尾反斜杠把一行接到下一行，或者在一行源码里写了转义的 `\n`，这几行和值的行对不上；同一个字符串里别的行变了时，这几行按新值重写，不保留原来的写法，值读回来还是对的。
    - 改完先用 effect 的 TOML 解析器读回来。读回来不等于“原文件只把这张表换成新值”，或者旧文件的某行注释不见了，就不写，调用失败。这次改动删掉的行加上新加的行超过 1000 行时也不写，调用失败；这个数按最后要写进文件的文字和原文件逐行比较来算，新接在末尾的表、值里只改了空格的行都算在内。不写时，消息说明原因，并让用户自己改文件。
  - 原子替换：临时文件写在目标文件旁边，名字带随机数，只在这个路径不存在时新建（独占创建），所以不会经过已有的文件或符号链接写到别处。权限和目标文件相同，fsync 以后再改名。改名一旦开始，调用方被中断也要等它落地，然后才通知 `plugins_watch` 重读，所以重读不会早于改名。失败或冲突时只删这次调用自己建的临时文件。`pico.toml` 是符号链接时，目标是它指向的文件，链接保持不变；改名前再解析一次链接，指向的文件变了就返回 `Conflict`，两个文件都不动。链接指向的文件不存在时，写失败，链接不动。没有 `pico.toml` 时，建好 `user/` 和权限为 0600 的文件。这次调用读完以后、改名前那次读之前，那个路径上出现了文件或指向已有文件的链接，返回 `Conflict`，带上新文件里这张表的 revision，它保持原样；出现的是指向不存在文件的链接时，建临时文件之前看到就按上一条失败，之后看到就返回 `Conflict`，链接都不动。
  - host 一次只执行一个写，`config_set`、`plugins_enable` 和 `plugins_disable` 共用。改名之前先解析链接，再读一次文件，和这次调用读到的不同（包括它已经不是合法的 UTF-8），就返回 `Conflict`，删掉临时文件，文件保持另一个写入者写的内容。另一个写入者写的文件既不是 UTF-8、又解析不了时，调用失败并报出解析的行和列，不返回 `Conflict`，文件同样不动。比较和改名之间只有这一次读；手改恰好落在这次读和改名之间时会被覆盖。这个窗口很短，接受它。
  - 失败的情况：找不到这个 id；目录没能用的 plugin（host 拿不到它的 settings schema）；host 自己的 plugin；文件现在解析不了（报出行和列，文件不动）；文件不是合法的 UTF-8（TOML 要求 UTF-8，文件不动；启动时照旧读它）。
  - host 只 import plugin 的模块来拿 settings schema，不跑 setup，所以关着的 plugin 也能校验。
- **`plugins_enable` 和 `plugins_disable` 也只改文件**：在这个 plugin 的表里写 `enabled = true` 或 `enabled = false`，和 `config_set` 一样保留注释、一次一个写、改名前再比较。`plugins_enable` 先检查表里的设置能不能解码，不能就失败并指出字段，因为开了也会在启动时以 `BadSettings` 关掉；`plugins_disable` 不解码设置，因为启动时 `Disabled` 排在 `BadSettings` 前面。目录没能用、但读出了 id 的 plugin 可以关，不能开。host 自己的 plugin 两个都拒绝。
- **`plugins_hooks`** 列出每个 core hook 的 handler 实际的执行顺序，就是 core 启动时按第 10 节的排序算好的顺序（core 的 `HookOrders`）。`context.init` 和 `context.entry` 是同一个顺序；`action.call` 的每个 handler 带着它的规则。
- **`pico/pico`**：模型操作 pico 的唯一入口，`apps/daemon` 定义的内置 plugin（[apps/daemon/src/pico-plugin.ts](../apps/daemon/src/pico-plugin.ts) 的 `Pico` 和 `picoPlugin`），`defaultEnabled: false`。用户用 `pico-agent plugins enable pico/pico` 打开它，重启后模型才有它的 action。
  - action 照 host 的 action 起名，加上 `pico_` 前缀：`pico_config-get`、`pico_plugins-list`（query），`pico_config-set`、`pico_plugins-enable`、`pico_plugins-disable`、`pico_restart`（command，`pico_restart` 不可重放），都是 `expose: "deferred"`。input 的字段和 host 的一样，各带一条给模型看的说明。
  - handler 经 `Actions.call` 调用 host 的 `Config`、`Plugins` 和 `pico/daemon` 的 `daemon_restart`，三个都在 `requires` 里，所以 input 检查、超时和 `action.call` 的规则只有一条路。调用链的 `root` 仍是模型（第 11 节），所以一条匹配 `config_set` 和 `/root/_tag` 为 `Model` 的规则，也拦得住经 `pico/pico` 做的 `config_set`。
  - 读的 action 原样交出 host 的回答。写的 action 把 host 的 `Conflict` 变成失败，消息告诉模型什么都没写、这张表现在的 revision 和下一步：这张表的 revision 和模型带来的不同，就用 `pico_config-get` 重读；相同，说明写的时候文件别处被改了（比如加了一行注释或改了别的表），就再调用一次同一个 action。`pico_plugins-enable` 和 `pico_plugins-disable` 不带 revision，它们的 `Conflict` 只有后一种；写成的结果告诉模型 `pico.toml` 已经改了、`pico_restart` 之后生效，并带上新的 revision。`pico_restart` 的结果告诉模型重启已经开始，run 会在新的 pico 里接着跑。
  - 凡是写 `pico/pico` 自己那张表的调用（`config_set`、`plugins_enable`、`plugins_disable` 指向 `pico/pico`），它在调用 host 之前就拒绝，所以模型不能扩大自己的权限。关掉 `pico/daemon` 会经 `requires` 连带关掉 `pico/pico`，这只会缩小权限，所以照常写。没有受保护的 plugin 列表。
  - 这不是安全边界：模型还能用别的工具改 `pico.toml`，和第 10 节的规则一样。
  - 它不检查打开的 plugin 会不会和别的 plugin 冲突：模型用 `pico_plugins-enable` 打开一个和开着的内置 plugin 同 `<name>`，或者也定义了 `daemon_status` 的 plugin 目录，再 `pico_restart`，新 daemon 照常起来，这个目录以 `SharedName` 或 `DuplicateAction` 关着，run 在新 daemon 里接着跑，模型用 `pico_plugins-list` 看得到原因（第 14 节）。
- **写完不自动重启。** 设置页可以攒几项改动，再点一次“重启并生效”。host 记下启动时读到的 config，文件和它不同时，`config_get` 和 `plugins_list` 的 `restartPending` 为真，设置页提示“重启后生效”。
- **手改 `pico.toml`** 后，重启才生效。不监听文件。
- **启动时某个 plugin 的设置不合 schema**：只关掉这个 plugin，依赖它的 plugin 按第 14 节跟着关。原因显示在 `pico-agent daemon restart` 的输出、`pico-agent plugins status` 和 UI 里。
- **某个 plugin 的 setup 失败，或者超过 1 分钟**：core 只关掉这个 plugin，依赖它的 plugin 跟着关。`requires` 里的 plugin 没有加载时，也这样关掉这个 plugin 和依赖它的 plugin。原因同样显示在这些地方。
- **plugin 目录和内置 plugin 或 host 的 plugin 有同一个 id 或 `<name>`**：只关掉这个目录，daemon 照常启动。只同 `<name>` 时，依赖这个目录的 id 的 plugin 按 `Requires` 跟着关；同 id 时这个 id 归内置或 host 的那个 plugin，依赖它的 plugin 跟着那个 plugin（第 14 节）。原因同样显示在这些地方，写出和它冲突的 plugin。要开目录里的那个，就给它换一个 `<name>`，目录名跟着改（第 20 节）：同 id 也就同 `<name>`，只换 scope 还是冲突。和它冲突的是内置 plugin、两者只同 `<name>`、id 不同时，也可以在内置 plugin 的表里写 `enabled = false`。
- **plugin 目录和别的 plugin 冲突**：action 重名、`requires` 成环、provider 重名或者 hook 顺序矛盾（第 14 节“冲突”）时，只关掉冲突里的目录，daemon 照常启动；冲突里只有目录时，这些目录都关掉。依赖它们的 plugin 按 `Requires` 跟着关。setup 跑完以后才查出的冲突，core 先停下这些 plugin 再恢复 run，每停一个是一步启动进度（第 13 节第 1 步）。原因同样显示在这些地方，写出冲突的名字和冲突里别的 plugin。
- **整个 `pico.toml` 解析不了**：daemon 以 config 错误码 78 退出，supervisor 不重试，`pico-agent daemon status` 显示出错的行和列。

## 16. RPC

外壳和 cli 只用两种调用：`call` 和 `subscribe`。在 daemon 里，它们是 core 的客户端入口 `Client`（[packages/core/src/client.ts](../packages/core/src/client.ts)），由 `@pico/host` 转出；线上是 `PicoRpcs`、`handlers`（[packages/protocol/src/pico-rpcs.ts](../packages/protocol/src/pico-rpcs.ts)）里的过程 `Call`（[packages/protocol/src/call.ts](../packages/protocol/src/call.ts)）和 `Subscribe`（[packages/protocol/src/subscribe.ts](../packages/protocol/src/subscribe.ts)）。两种调用都收任何字符串作为名字：名字不存在时，`call` 也得到一个 `Outcome`，`subscribe` 以 `ActionFailed` 结束。只有 stream query 能订阅。

automation 面板用这两种方式。`automation_list` 是给模型和一次性读取用的 query，`automation_watch` 是推同一个值的 stream query：

```mermaid
sequenceDiagram
  participant C as 客户端
  participant D as daemon
  C->>D: subscribe(automation_watch)
  D-->>C: 当前列表
  C->>D: call(automation_pause)
  D-->>C: ok
  Note over D: automation plugin 写完自己的库，它的 automation_watch 推出新值
  D-->>C: 新列表
  C->>D: Interrupt
```

- **`call`**：一问一答，按名字调用任何 action，包括 `expose: "never"` 的。daemon 把它交给 core 的客户端入口 `Client.call`（由 `@pico/host` 转出），所以调用方是 `Client`，不写进 transcript（第 11 节“谁调用，记不记录”）。
  - **线上的形状**：`@pico/protocol` 导出 effect/rpc 的 `RpcGroup` `PicoRpcs`。过程 `Call` 的 payload 是 `{ action, input, session?, timeout? }`，成功值是 plugin-api 的 `Outcome`，没有错误通道：每种失败都是一个 `Outcome`。`handlers({ call, subscribe })` 把 `Initialize`、`Call` 和 `Subscribe` 接到 daemon 传入的 `Client` 上。
  - `action` 是任意字符串，不是 `ActionName`。名字不存在或者不合法，也要得到带最接近名字的 `invalid`；payload 解码失败只能变成请求的缺陷，带不回 `Outcome`。
  - `input` 是 JSON 值本身，不是字符串。`session` 是 `SessionId`。
  - `timeout` 是正整数毫秒，daemon 把它解码成 `Duration`，它优先于 action 自己声明的超时（第 11 节）。线上没有“无限”：不给 `timeout`，就用 action 自己的。
  - payload 解码失败时（比如 `timeout` 是 `0`、负数、小数或 `null`，`session` 不是 ULID，或者有多出的键），daemon 不调用任何 action，这次请求以缺陷结束。
  - `Call` 的 payload 不能有它没列出的键，和 action 的 input 一样。客户端拼错一个选项（比如 `timout`），或者把新版的选项发给旧版 daemon，都会报错，不会被悄悄丢掉。`input` 里面的键不受这条限制。
  - `Initialize` 相反，多出的键被忽略：握手必须在不同版本之间都能用，以后给它加字段，旧版 daemon 也要能回答版本号。
  - 消息用 ndjson 编码，和旧版 daemon 一样。
  - **客户端中断**：客户端中断这次 `call` 的 fiber 时，effect/rpc 发送 `Interrupt`；连接断开时，不发消息，daemon 自己发现断开。两种情况下 daemon 都中断这次调用，handler 跟着停下，没有结果，也不写 entry。
- **协议版本**：`PicoRpcs` 里还有过程 `Initialize`，payload 是 `{ protocolVersion }`，返回 daemon 自己的 `{ protocolVersion }`，不管客户端发的是多少。
  - 版本是一个整数，从 1 开始，`@pico/protocol` 把它导出为 `protocolVersion`。加了 `Subscribe` 以后是 2。
  - 客户端连上以后先调用 `Initialize`。版本不同时，客户端断开，提示里写出两边的版本号。
  - daemon 不记每个连接的状态，也不要求 `Initialize` 先到。它只支持一个版本。
  - `PicoRpcs` 或它用到的 schema（包括 plugin-api 的 `Outcome`）有任何改动，版本号加一。effect 升级改了 effect/rpc 的消息格式，也加一。
- **`subscribe`**：只能订阅 stream query（第 11 节）。daemon 把它交给 core 的客户端入口 `Client.subscribe`（由 `@pico/host` 转出），所以调用方是 `Client`，不写进 transcript，不检查有没有提供给模型。
  - **推什么由 plugin 决定。** stream query 的 handler 返回一个 `Stream`，core 按 output schema 编码每一项再交给客户端。core 不重新执行 handler，不缓存，也不让两个订阅共享一次执行：每个订阅各跑一次 handler。
  - **两种流**，plugin-api 里没有字段区分它们，区别只在 handler 和 input 怎么写：
    - **最新值**：第一项是当前值，之后每一项替换前一项，值没变就不推。客户端慢的时候可能跳过中间的值，但它收到的最后一项总是当前值。比如 `plugins_watch` 先推 `plugins_list` 现在的输出，之后每次 `config_*` 或 `plugins_*` 写了 `pico.toml`，输出变了就推新的。同一个值既要给模型、又要实时给界面的，写成两个 action：一个 query 和一个 `<name>_watch` stream query，比如 `plugins_list` 和 `plugins_watch`。
    - **feed**：推 input 里 `after` 之后的项，之后来一项推一项。没有“已经追上”的标记：客户端先 `call` 一次拿到初始数据和最后的游标，再从这个游标订阅，和 Kubernetes 的 list 加 watch 一样。
  - **游标不归 core 管。** `after` 是 plugin 自己定义的 input 字段，core 不记任何游标。客户端记住收到的最后一个游标，断线或 daemon 重启后带着它重新订阅。
  - **检查和 `call` 一样**：名字不存在得到 `Invalid`，消息附上最多 3 个最接近的已注册名字；不是 stream query、缺 session、input 不合 schema（包括多余的字段）也都是 `Invalid`。`action.call` 的规则在 handler 开始前跑一次，用的 `CallFacts` 和 `call` 的相同，`by` 和 `root` 都是 `Client`；`Block` 得到 `Denied`；handler 拿到的是规则改写后再解码的 input。
  - **失败**：订阅以 `ActionFailed` 结束。handler 失败，不管它带哪种 reason，都变成 `Failed`，消息不变，和 `call` 的 `failed` 一样（第 11 节）。一项不合 output schema、编码出来不是 JSON、或者 handler 崩溃，也是 `Failed`，并写日志。`Invalid`、`Denied` 和 `Timeout` 只来自 core 或规则。
  - **结束**：
    - handler 的流结束，订阅就正常结束。客户端把它当作“plugin 推完了”，不重新订阅。比如你展开一个还在进行的折叠块，run 结束时，plugin 推出最终值，然后结束它的流。
    - 客户端中断这个流的 fiber 时，effect/rpc 发送 `Interrupt`；连接断开时，daemon 自己发现断开。两种情况下 daemon 都中断 handler，handler 的 finalizer 照常执行。客户端被冻住但连接没断时不会清理，所以 daemon 有自己的空闲超时（见下面“传输”）。
    - 关机时，core 在关掉 plugin 之前中断每个还开着的订阅的 handler，等它停下、finalizer 跑完，不管客户端这时在不在拉。不理会中断的 handler 让关机一直等，和第 13 节的调用一样。客户端正在等下一项的，马上得到中断；没在拉的，下次拉时得到中断。订阅以中断结束，不会正常结束，所以客户端知道要重新订阅。远程客户端通常先看到连接断开，结果一样。
    - 关机开始以后才到的订阅不启动 handler，直接以中断结束。
    - 订阅没有超时。
  - **handler 里的调用**：订阅一直算一个调用，直到它的流结束、handler 拿的资源也都释放完。handler 用 `Actions.call` 发起的调用是它的子调用，释放资源时发起的也是，`root` 都是 `Client`，不管资源怎么释放（`Stream.ensuring`、`Stream.onExit`、`Effect.acquireRelease`），也不管订阅怎么结束（流结束、客户端停下或中断、关机）；订阅结束时它们跟着结束（第 11 节“调用链”）。
  - **背压**：用 effect/rpc 默认的 ack。daemon 每发出一块（`Chunk`），要等客户端回 `Ack` 才拉 handler 的下一块。core 自己不提前拉：`Client.subscribe` 的消费者拉一次，core 才拉 handler 一次。客户端把收到的项放进自己的缓冲（默认 16 项），放进去才回 `Ack`；缓冲满了就不回，daemon 就停住。所以慢客户端让 handler 停下来，项不会在 daemon 里堆积。effect/rpc 的 HTTP 协议不发 ack（`supportsAck: false`），所以背压要用 socket 或 websocket 协议，P2 用 websocket。
  - **线上的形状**：`PicoRpcs` 里的 `Subscribe` 是 `stream: true` 的 RPC，payload 是 `{ action, input, session? }`，没有 `timeout`。多出的键和 `Call` 一样，让这次请求以缺陷结束，不调用任何 action。每一项是 JSON 值，错误是 plugin-api 的 `ActionFailed`。effect/rpc 用 `Chunk` 消息送项，用 `Exit` 送结束：正常结束、带 reason 的 `ActionFailed`、中断，或者缺陷。
  - **只有客户端订阅**：plugin 没有 `Actions.subscribe`，模型和 `Delegate` 也不能订阅。core 不把 stream query 放进 `context.actions`，`call` 它得到 `invalid`。hook 自己把 stream query 加进 `context.actions` 的，模型看到的是一个只会回答 `invalid` 的 action。
- **daemon 重启**：连接断开。正在进行的 `call` 得到连接错误，结果未知。客户端不自动重试 command，只有离线待发队列按幂等键重发（第 18 节）；query 可以重试。一直连着的客户端重连后重新订阅：最新值的流先推当前值，feed 从客户端记下的游标推起。`pico-agent` 不重连也不重试，连接断开就以 69 退出（第 18 节）。
- 契约在 `plugin-api`，编码在 `protocol`，daemon 负责传输。
- **传输**：daemon 在 `ws://127.0.0.1:<port>/rpc` 上用 websocket 提供 `PicoRpcs`，消息用 ndjson 编码。端口和 token 在 `daemon.json` 里（第 15 节“进程”）。
  - **token**：客户端在升级请求上用查询参数带上 token：`ws://127.0.0.1:<port>/rpc?token=<token>`。浏览器的 `WebSocket` 设不了请求头，所以用查询参数，Jupyter 和 VS Code server 也是这样。daemon 在升级之前检查 token，比较的时间和内容无关。没带或者带错的请求得到 401，不升级，所以一条 RPC 消息也不读。日志不写 token，也不写带查询参数的请求地址。别的路径得到 404。
  - **连接**：`@pico/protocol` 的 `connect({ port, token, pid? })` 打开连接，先调用 `Initialize`。版本不同时以 `ProtocolMismatch` 失败，消息里写出两边的版本号；连不上或者 token 被拒绝时以 `NotRunning` 失败（见下面“为什么连不上”）。对 `Initialize` 的回答解码不了（`RpcClientDefect`）时，那边有东西在回答，只是答不对，所以 `connect` 以缺陷结束，不说 `NotRunning`。`readDaemonFile(home)`（[packages/protocol/src/daemon-file.ts](../packages/protocol/src/daemon-file.ts)）读 `daemon.json`，只以 `NotRunning` 失败：没有这个文件，文件读不了，或者文件坏了。`connect`（[packages/protocol/src/connect.ts](../packages/protocol/src/connect.ts)）关掉 effect RpcClient 默认的重连：连接断开以后，进行中的和以后的请求都以连接错误失败。重启的 daemon 换了端口和 token，用旧地址重连也连不上，所以一直连着的客户端（比如以后的桌面 app）重新读 `daemon.json`，再调用 `connect`。`pico-agent` 每次调用都重新读它。
  - **为什么连不上**：`NotRunning`（[packages/protocol/src/not-running.ts](../packages/protocol/src/not-running.ts)）的 `reason` 是一个带 tag 的 union，外壳可以按它分支；`message` 由 `reason` 得出，两者不会不一致。消息是一行英文，先说结果，冒号后面再写看到了什么（端口，冻住时还有 pid），从不写 token 和带 token 的地址。`detail` 只写客户端自己得出的值：状态码、关闭码、错误的种类。端口上的进程给的文字（比如 websocket 的关闭原因）一概不写，因为那个进程收到了 token，可以把它放进这段文字。
    - `NoDaemonFile`：没有 `daemon.json`，daemon 没在运行。
    - `UnreadableDaemonFile`：`daemon.json` 在，但读不了，比如它是一个目录，或者没有读权限。带 `file` 和 `code`（系统的错误码，比如 `EISDIR`、`EACCES`），消息是 `cannot reach the daemon: reading <file> failed with <code>`。这时客户端不连接任何端口。
    - `DamagedDaemonFile`：`daemon.json` 读得出来，但内容坏了，带 `file` 和 `problem`，消息是 `cannot reach the daemon: <file> is damaged (<problem>)`。`problem` 是一行：不是 UTF-8（不替换坏字节）是 `it is not UTF-8`；只有空白是 `it is empty`；不是 JSON 是 `it is not JSON`；值不合第 15 节“进程”里的检查时，写出字段和期望，比如 `port: expected a value between 1 and 65535`、`token: missing key`。`problem` 从不写文件里的值，所以手改的 token 也不会被打印出来。这时客户端不连接任何端口。
    - websocket 没打开、也不是超时：effect 的 `fromWebSocket` 把打开之前的任何错误都换成同一句 `SocketOpenError`，Bun 看到的原因（401 还是连接被拒）丢了，浏览器的 `WebSocket` 本来也不报原因。所以这时 `connect` 对同一个地址发一个普通的 HTTP 请求（effect 的 `FetchHttpClient`），带着同一个 token，只发一次，只在这条失败的路上发，最多等 10 秒。它不走代理：Bun 的 fetch 默认把请求交给 `HTTP_PROXY`、`ALL_PROXY`（小写的也算）指的代理，代理可能在别的机器上，会拿到带 token 的地址，回答的状态码也是代理的，所以这个请求设了 `proxy: false`，直接连 `127.0.0.1`。websocket 本来就不走代理（实测，Bun 1.4.5）。它只看回答的状态码，看完就中止这个请求，不读 body，所以 body 一直不结束的回答也不会留下连接。带 token 是因为不带的话，这个 home 自己的 daemon 也回答 401。
      - 连接被拒（`ECONNREFUSED`）是 `NothingListens`：端口上没有进程，daemon 没在运行，`daemon.json` 是死掉的 daemon 留下的。
      - 回答 401 是 `TokenRefused`：端口现在属于别的进程，这个 home 的 daemon 没在运行。一个 home 只有一个 daemon（home 锁），daemon 开始监听后会重写 `daemon.json`（第 15 节），所以拒绝这个 token 的不是这个 home 的 daemon。手改了 `daemon.json` 里的 token 时这个推断不成立，所以冒号后面写的是看到的事实：端口上的进程拒绝了这个 home 的 token。token 被手改过时，从这句也看得出来。
      - 别的状态码或者别的错误是 `Other`，`detail` 写出状态码或者错误的种类。这个请求不跟重定向，3xx 也是 `Other`：跟了的话，token 会被送到 `Location` 指的地方，那边的 401 也会被当成这个端口拒绝了 token。
    - `NoAnswer`：端口收下了连接，10 秒内没有回答（打开超时，上面那个请求超时，或者 websocket 打开以后一帧都没收到、RpcClient 的 ping 在打开后 10 秒超时），比如 daemon 被 SIGSTOP 冻住了。`connect` 的参数带了 pid 时（cli 传 `daemon.json` 里的），消息写出它。打开超时不再发 HTTP 请求。
    - `Other`：其他情况，比如连接打开以后 `Initialize` 之前连接断了，`detail` 写出关闭码或者错误的种类。连接打开以后不再发上面那个 HTTP 请求。
  - **断开**：`connect` 的 scope 关闭时，客户端用 Bun 的 `terminate()` 直接断开 TCP 连接，不等 daemon 回关闭帧。冻住（SIGSTOP）的 daemon 不回关闭帧，`close()` 会让连接停在关闭中大约 33 秒，进程也一直退不出去（实测，Bun 1.4.5）。
  - **消息大小**：daemon 把 Bun websocket 的 `maxPayloadLength` 设成 `@pico/protocol` 的 `maxRequestBytes`，16 MiB（16,777,216 字节）。更长的消息 daemon 不解码，直接以关闭码 1009 断开这个连接，这个连接上进行中的调用和订阅都得到连接错误。`pico-agent` 不发这样的请求（第 18 节）。
  - **空闲超时**：一个连接 120 秒收不到客户端的任何数据，daemon 就断开它（Bun websocket 的 `idleTimeout`），断开会中断这个连接上的调用和订阅。超时之前 Bun 先 ping 客户端，活着的客户端不用应用代码就会回 pong，所以只有冻住的客户端会被断开；effect 的 RpcClient 另外每 5 秒发一次 RPC 的 `Ping`。订阅自己没有超时：活着但不拉的客户端是背压，不是死连接。
  - **关机**：客户端看到连接断开，正在进行的 `call` 和订阅都得到连接错误（第 13 节“关机”）。

## 17. 读 transcript 和搜索

plugin 读 transcript 用 `Transcript`、`TranscriptShape`（[packages/plugin-api/src/transcript.ts](../packages/plugin-api/src/transcript.ts)）：`read` 读一个 session 的 entry，可以带 `after` 和 `limit`；`tail` 见下面。core 的实现在 `transcriptOf`（[packages/core/src/transcript.ts](../packages/core/src/transcript.ts)）。

> 这一节讲的是 core 的 `Transcript`。新 kernel 上的 `pico/transcript` plugin（[plugins/transcript/src/api.ts](../plugins/transcript/src/api.ts) 的 `TranscriptApi`）的读法不同：
>
> - `read { session, after?, before?, order?, limit?, where? }` 读一个 session 的 entry，返回 `{ entries, last }`。`after` 和 `before` 都不含自己；`order` 默认 `"asc"`，决定 `limit`（默认 100）从哪一端截，也决定结果的顺序；`where` 只留下匹配的 entry。`last` 见第 6 节。
> - `tail` 不带输入，也不给历史：它只给订阅生效以后提交的 entry，所有 session 的都给，按 seq 的顺序。客户端先订阅，再对每个 session 分页 `read` 补上中间的空档：第一页从缓存里最后一个 seq 之后读，下一页从上一页最后一个 seq 之后读，直到一页的条数少于 `limit`。`read` 和 tail 会给出同一条 entry，客户端按 seq 去重。
> - session 删除以后，tail 还没从数据库读出来的这个 session 的 entry 不再给，因为 tail 不攒行，数据库就是它的缓冲。tail 已经读出来的 entry 还可能送到，最多是内存里的一页加上 kernel 队列里的一条。
> - tail 在 setup 里先登记唤醒，再读当前最大的 seq，从它之后开始读（[tail.ts](../plugins/transcript/src/tail.ts)）。读页、容量为 1 的唤醒、提交以后才叫醒、删除不推送，和下面讲的一样。
> - 没有 session 参数和游标参数，下面讲游标的部分只适用于 core。

- **任何 plugin 都能只读任何 session 的 transcript。** 写入只有 `Sessions.send` 一个入口。
- **`tail` 先给已经在 `pico.db` 里的行，再给之后每一条新提交的行，中间没有任何标记。**
  - 不传 `session` 时读全库，按全局 seq 的顺序；传了只给这个 session 的行。
  - 从 seq 大于 `after` 的行开始，`after` 自己不给。没有游标就从 0 开始。
  - 每一行只给一次，按 seq 的顺序，不漏。
  - 不存在或已经删除的 session 不算错误，和 `read` 一样：tail 什么也不给，一直开着，直到消费者停下或者关机。之后建出同一个 id 的 session，它的行照样会给。
  - 读 `pico.db` 出错（比如一行解码不了）时，tail 和 `read` 一样以 defect 结束。流的错误类型是 `never`。一页的行是一起解码的，所以坏行所在的那一页，排在坏行前面的行也不会给。
- **游标由 plugin 自己存**，是全局 seq，core 不存游标。plugin 从自己的库读出游标（存成整数，用 `Seq.make` 转回 `Seq`）传给 `tail`，用 `Stream.runForEach` 逐行处理，在自己库的同一个事务里写这一行带来的数据和这一行的 seq，所以崩溃后不重复也不漏。在这个事务之外做的事（比如调用模型生成标题）至少执行一次，要能重复执行。tail 一般在 `Lifecycle.afterStartup` 的工作里消费，这样它能调用 action，关 plugin 时也跟着停。

  ```ts
  // pico/title: titles and the cursor live in <data>/title/title.db
  Lifecycle.afterStartup(
    Effect.flatMap(titles.cursor, (cursor) =>
      // one title.db transaction per entry: the title (on a run-end) and entry.seq as the cursor
      Stream.runForEach(Transcript.tail(cursor), (entry) => titles.apply(entry)),
    ),
  );
  ```

- **tail 不攒行。** 它每次从 `pico.db` 读一页（最多 100 行），下游拉完这一页才读下一页。新追加的行只叫醒它：每个 tail 有一个容量为 1 的唤醒信号，读到空页才等这个信号，多次追加只留一个信号。所以读得慢、或者一直不拉的消费者，只是晚一点从 `pico.db` 读到这些行，内存不随它落后的行数增长。
- **提交以后才叫醒。** 添加 entry 的事务在最外层提交以后才叫醒 tail；回滚的事务不叫醒任何 tail，tail 也读不到回滚的行（第 6 节“读不到没提交的行”）。全局 tail 每次这样的提交都被叫醒，session tail 只在这次提交给它的 session 加了行时被叫醒。tail 先登记唤醒、再读第一页，所以它读完最后一页到开始等待之间提交的行也会叫醒它。多余的唤醒只多读一次空页。
- **tail 什么时候结束**：消费者停下（中断，或者 `Stream.take` 拿够），tail 就注销它的唤醒，正在等 `pico.db` 连接的读也一起停下，不留任何东西。关机时 core 结束所有还开着的 tail（包括关机过程中才开始的），不管它在哪个 fiber 里消费：以中断结束，和第 13 节停掉的其他 fiber 一样。tail 自己从不正常结束，所以消费者不会误以为“没有更多行了”。关机以后 tail 不再读 `pico.db`：
  - 在等唤醒的 tail 直接中断。
  - 正在读的 tail 也中断，包括在等 `pico.db` 连接的读。core 等这些读停下才关 `pico.db`。
  - 消费者正在处理一页里的某一行时，这一页剩下的行照样交给它，它们都是关机前读出的已提交的行。消费者再拉时，tail 以中断结束。消费者自己在这一页里停下（比如 `Stream.take` 拿够），是消费者停下，不是 tail 结束。这只会发生在不属于任何 plugin scope 的消费者身上（比如 detached fiber）：在 `afterStartup` 工作里消费的 tail，在它的 plugin 关闭时就随着中断了，那时 `pico.db` 还没关。
- **删除不是 entry**，`tail` 看不到，也不会因为删除被叫醒。tail 还没读到就被删掉的行不会再给。按 session 存数据的 plugin 在用这些数据时检查 session 还在不在（`Sessions.exists`），不在就跳过，并清理自己的行。
- **不能丢的事实都是 entry。** plugin 想知道“run 结束了”“来了一条 input”，就 tail transcript。比如 title plugin tail 到 run-end 就生成标题，daemon 在中间崩溃也不会漏。
- **模型能不能读别的 session，由 plugin 决定**：不把这个 action 交给模型（从 `context.actions` 去掉），或者在 `action.call` 里拒绝。

### 全库搜索

全库搜索是 `pico/search` plugin。core 不加索引，也不加搜索接口。

```text
<data>/search/search.db
  cursor  seq                                  -- last applied global seq
  docs    FTS5(text, tokenize='trigram')       -- input text and reply text, with session and seq
  texts   session, seq, text                   -- for queries shorter than 3 characters
```

- plugin 用 `tail` 读全库 transcript，把 input 的文字和 `Reply` 的文字写进自己库里的 FTS5 表，游标和索引在同一个事务里更新。
- 对外只有一个 query：`search_query { query, limit }`，返回 session、seq 和一段高亮片段。模型和 UI 用同一个 action。
- 分词器用 `trigram`。默认的 `unicode61` 不切分中文，trigram 搜不到两个字的词，所以少于 3 个字符的查询改用文字表上的 `LIKE`。
- 索引坏了或者要改结构，就删掉 `search.db`，让游标归零重建，不需要 migration。
- session 被删除后，`search_query` 返回结果前过滤掉已经不存在的 session，并清理它们的行。
- 在旧库上实测：只索引用户和回复的文字，共 14,928 行、2120 万字符，建索引 4.6 秒，`search.db` 99 MB。建好以后查询 0 到 1 毫秒；直接在 `pico.db` 的 JSON 上做子串匹配约 2.1 秒。

## 18. 客户端

- **通用缓存**：外壳的客户端运行时替所有 plugin 缓存数据。query 的结果按 (action, input, session) 存，离线的 command 放进带幂等键的待发队列。打开页面先显示缓存，再由 stream query 的订阅更新。不用定时器轮询。
- **Effect UI**：plugin UI 用 Effect UI，也就是 effect 包里的 `effect/ui`（effect 4.2.0 起提供，标为 unstable），版本跟着 effect 走。不先写 React 版本。它的 stream Query 对应 stream query 的订阅。
- **chat 是一个真正的 plugin**：数据只走 `call` 和 `subscribe`。space、归档、已读位置都是它的 action。
- **外壳**只负责加载 plugin、导航、设置、配对。
- **先做原型**：用 Effect UI 写 automation 面板，在桌面（Electron）和手机（native 宿主）上跑通，再写 chat。

### 命令行 `pico-agent`

`pico-agent`（[apps/cli/src/main.ts](../apps/cli/src/main.ts)）是 daemon 的一次性客户端：每次调用读 `daemon.json`，用 `connect` 开一个连接（先跑 `Initialize`），发一个请求，打印回答，然后退出。

- **没有状态**：两次调用之间什么都不留，不重连，不重试。daemon 在两次调用之间重启，cli 什么都不用做。请求进行中连接断开，这次调用就以 69 结束，消息在括号里写出关闭码或者错误的种类，不写 daemon 给的关闭原因（理由同第 16 节“为什么连不上”）；`call` 的消息说结果未知，可能生效了，也可能没有。
- **运行**：`bun run cli <命令>`，也就是 `bun --no-install apps/cli/src/main.ts`。`apps/cli/package.json` 的 `bin` 把它登记为 `pico-agent`。还不编译成二进制，也不装进 PATH。
- **依赖**：只 import `@pico/protocol`、`@pico/host/api`、effect 和 `@effect/platform-bun`，另有一个模块用 `bun:ffi` 查 stdout 的读端（见“及时退出”）。`@pico/host/api` 只放 schema、api 值和 `pico.toml` 的检查（第 15 节），cli 用它解码 `plugins_*` 的回答，再按每个 tag 写出文字（[apps/cli/src/plugins-text.ts](../apps/cli/src/plugins-text.ts)），所以 host 加一个新 tag 时 cli 的类型检查不过。只有 `plugins` 命令、打印关掉的 plugin 的 `daemon start|restart` 和 `daemon restart` 重启前检查 `pico.toml` 时用到它，也只在这时动态载入它：`Plugin.api` 载入时为每个 action 算 input 的 JSON Schema，大约 6 毫秒（实测），`call`、`subscribe` 和 `daemon info` 不用付。cli 从不载入 core：[apps/cli/src/module-graph.test.ts](../apps/cli/src/module-graph.test.ts) 用 Bun 的打包器从 `main.ts` 沿运行时的 import 走一遍，走到 `packages/core` 下的任何模块就失败。`daemon start|stop|status`，以及没有 supervisor 回答时的 `daemon restart`，用 `effect/process` 运行 `launchctl`。命令行用 `effect/cli` 解析（[apps/cli/src/pico-agent.ts](../apps/cli/src/pico-agent.ts)），只留它的 `--help`，去掉 `--version`、`--wizard`、`--completions` 和 `--log-level`。
- **home**：`--home <dir>`，没有就用 `PICO_HOME`，都没有时是 `~/.pico-next`，和 daemon 的规则相同（第 15 节）。
- **命令**：

  ```text
  pico-agent call <action> [input-json | -] [--session <id>] [--timeout <ms>]
  pico-agent subscribe <action> [input-json | -] [--session <id>]
  pico-agent plugins status [--json]
  pico-agent plugins enable <plugin> [--json]
  pico-agent plugins disable <plugin> [--json]
  pico-agent daemon info [--json]
  pico-agent daemon start
  pico-agent daemon stop
  pico-agent daemon restart
  pico-agent daemon status
  ```

  - `call` 发 `Call`，`subscribe` 发 `Subscribe`（第 16 节）。input 是一个 JSON 参数，不给就是 `{}`。`--timeout` 是 payload 的 `timeout`，优先于 action 自己的超时；不给就用 action 自己的。
  - **从 stdin 读 input**：input 参数写成 `-` 时，cli 在连接之前读 stdin，读到结束或者读到的字节超过 16 MiB 为止（[apps/cli/src/stdin.ts](../apps/cli/src/stdin.ts) 的 `stdinText`，见下一条），按 UTF-8 解码，当作那一个 JSON 值，比如 `pico-agent call foo - <<'EOF'`，下一行起是 JSON，最后一行是 `EOF`。不写 `-` 时 cli 从不读 stdin，所以 stdin 是终端或者一个一直没人写的管道时，cli 也不等。stdin 是终端时写了 `-`，cli 等到 Ctrl-D。要显式写 `-` 是因为：Linux（WSL 也一样）不收 131,072 字节以上的单个参数（`MAX_ARG_STRLEN`），macOS 收得下 1 MB；heredoc 也让模型不用处理 shell 的引号。kubectl 的 `-f -`、gh 的 `--input -`、curl 的 `-d @-` 也都要显式写出 stdin。
  - **一个请求最多 16 MiB**：`@pico/protocol` 导出 `maxRequestBytes`（[packages/protocol/src/max-request-bytes.ts](../packages/protocol/src/max-request-bytes.ts)），16 MiB，也就是 16,777,216 字节。daemon 只收不超过它的 websocket 消息（第 16 节“传输”）。cli 不发更长的请求，在读 `daemon.json` 和连接之前就以 2 结束（[apps/cli/src/request-size.ts](../apps/cli/src/request-size.ts)）：
    - stdin 超过 16,777,216 字节时，cli 读完越过这个数的那一块就停，不再读，消息是 `stdin is too large: it holds more than 16777216 bytes (16 MiB), the most one request carries`。stdin 一块一块地到（Bun 的 `process.stdin`，管道上一块最多 64 KiB，文件上最多 512 KiB），所以 cli 收下的字节最多是这个数加一块。stdin 流自己还预读几块，所以 cli 从管道读走的字节比这个数多几百 KiB 以内，不正好是这个数加一（实测 macOS 上，往管道写的一方写进 16,877,568 到 17,039,360 字节后得到 `EPIPE`，这里面也有管道缓冲里没读走的）。正好停在加一要绕开 `Stdio`，另写一条按长度读 stdin 的路径；cli 这时以 2 结束，多读的字节它也用不上，所以不这样做。读进来的字节有上限，所以一直不结束的 stdin（比如 `yes | pico-agent call foo -`）也马上以 2 结束。
    - 解析以后，cli 算这个请求要多少字节：payload（`action`、`input`、`session`、`timeout`，和线上一样写成紧凑 JSON）的 UTF-8 字节数，加 256 字节，留给 effect/rpc 包在 payload 外面的字段（tag、id、trace id 和 headers，实测 `Call` 151 字节、`Subscribe` 156 字节）。超过 16,777,216 时以 2 结束，消息是 `the request is too large: it needs <字节数> bytes, more than the 16777216 bytes (16 MiB) one request carries`。`call` 和 `subscribe` 都这样查，input 来自 JSON 参数还是 stdin 都一样。stdin 没超过，请求也可能超过：解析再编码会让 JSON 变长，比如 `1e9` 写成 `1000000000`。
    - 刚好要 16,777,216 字节的请求照常发出，daemon 回答它。256 字节比实际的外层大，所以 payload 比 16,777,216 减 256 多、但 daemon 其实收得下的请求，cli 也不发。
    - `call` 的帮助写出这个上限：`the request with it must fit in 16777216 bytes (16 MiB)`。
  - `plugins` 调用 `plugins_list`、`plugins_enable { plugin }` 和 `plugins_disable { plugin }`（第 15 节）。
  - `daemon info` 读 `daemon.json` 并跑 `Initialize`。连不上时和别的命令一样，以 69 结束并说出原因。
  - `daemon restart` 和 `daemon status` 读 `<home>/state/supervisor/control.json`，带着 token 向 supervisor 的控制 socket 发 `POST /restart` 或 `GET /status`（`@pico/protocol` 的客户端，[packages/protocol/src/supervisor-client.ts](../packages/protocol/src/supervisor-client.ts)）。端口被拒绝、回答的不是 supervisor、token 被拒绝、或者 3 秒内没有回答，都算没有 supervisor 回答，cli 不会卡住。这些请求不走 `HTTP_PROXY` 和 `ALL_PROXY` 指的代理，也不跟随重定向，和 `@pico/protocol` 连 daemon 时一样，所以 token 只发给 `127.0.0.1` 上 `control.json` 写的那个端口。
  - `daemon restart`（[apps/cli/src/restart-command.ts](../apps/cli/src/restart-command.ts)）先用 host 启动时的同一份检查读 `<home>/user/pico.toml`（`@pico/host/api`，和打印 plugin 时一样按需载入），没有这个文件也行；启动会拒绝的（语法错误、`plugins` 不是表）和读不了的，都拒绝，什么都不发（第 15 节“重启”）。然后请求重启，每 100 毫秒问一次 status，直到编号不小于回复里那个的一次启动就绪、失败或停下，cli 自己不设上限（第 15 节“重启”）。后来的重启取代这一次时，等的是那一次，所以两个 cli 都会结束。等的时候问 status 没有 supervisor 回答（supervisor 停了：它停的时候回答 503，停完删掉 `control.json`），cli 马上以 69 结束，写出原因，不给下一步，也不看登录项。cli 认 supervisor 靠每次请求从 `control.json` 读到的 token，不靠 pid：token 每次启动 supervisor 都换，新 supervisor 碰巧用回旧的 pid 也认得出。cli 没赶上旧 supervisor 停下和新的起来之间的空档时（比如这段时间里它被暂停了），问 status 用的 token 和请求重启用的不同，接下重启的 supervisor 已经换了，cli 改等新 supervisor 当前那次启动（[apps/cli/src/daemon-up.ts](../apps/cli/src/daemon-up.ts) 的 `launchUp`）。token 只用来比较，cli 从不打印它。`start` 等的是回答它的 supervisor 当前那次启动，supervisor 换了时同样跟着换。就绪后 `restart` 在新 daemon 上调用 `plugins_list`，最多等 5 秒，打印被关掉的 plugin。请求重启时没有 supervisor 回答，在 macOS 上它用 `launchctl print` 看登录项：没加载就做 `start` 做的事（第 15 节“重启”），加载了就以 69 结束；别的系统上也以 69 结束。supervisor 回答 503 说它正在停时，也以 69 结束，不看登录项。
  - `daemon start` 和 `daemon stop`（[apps/cli/src/start-command.ts](../apps/cli/src/start-command.ts)、[apps/cli/src/stop-command.ts](../apps/cli/src/stop-command.ts)）照 `brew services` 的做法驱动 launchd，只在 macOS 上能用。`start` 建好 `<home>/state/supervisor/`，内容不同时才写 plist（在同一目录里建一个这次运行独有的临时文件，写完改名，所以同时运行的两个 `start` 不会写坏对方的），然后看 `launchctl print gui/<uid>/<标签>`：没加载就 `launchctl bootstrap gui/<uid> <plist>`，加载了但没在跑就 `launchctl kickstart gui/<uid>/<标签>`，在跑就什么都不做。`bootstrap` 被 launchd 拒绝时，`start` 再看一次 `launchctl print`：同时运行的另一个 `start` 刚在这之间加载了它时，照已加载的往下走，但不提示 plist 改过，因为那个 `start` 加载的就是两者都写的这份 plist；否则报告这次拒绝；最后像 `restart` 一样等 daemon 就绪并打印。它从不运行 `launchctl enable`，因为那会在 launchd 的库里留下这个标签的永久记录。`stop` 运行 `launchctl bootout gui/<uid>/<标签>`；`bootout` 一发出就返回，所以 `stop` 等 supervisor 进程退出（最多 30 秒，比 `ExitTimeOut` 长），再删掉 plist。每次 `launchctl` 最多等 10 秒（[apps/cli/src/launchctl.ts](../apps/cli/src/launchctl.ts)），到时杀掉它，命令以 69 结束；`status` 这时把登录项写成 `unknown`，照常问 supervisor。
  - cli 是客户端，`expose: "never"` 的 action 也能调用（第 11 节）。模型在 bash 里跑 `pico-agent` 也一样，cli 不是安全边界。

- **用法错误先查**：未知的命令或选项、缺参数、不是 JSON 的 input、不是 `SessionId` 的 `--session`、不是正整数的 `--timeout`，都在连接之前报错。input 写成 `-` 时，stdin 是空的或者只有空白（包括 `< /dev/null` 和关掉的 stdin）、超过 16 MiB、不是 UTF-8（不替换坏字节）、不是 JSON，也在连接之前以 2 结束，消息说的是 stdin：`stdin is empty; - reads the input as JSON from stdin`、`stdin is too large: …`、`stdin is not UTF-8`、`stdin is not JSON: <原因>`，读 stdin 时操作系统报错（比如 stdin 是一个目录）是 `cannot read stdin: <错误>`；读 stdin 时别的缺陷照样是缺陷，以 70 结束。`-` 和 JSON 参数一起给，或者给不收 input 的命令（比如 `plugins status -`），是多出来的参数，同样以 2 结束。请求要超过 16 MiB 的（见上面“一个请求最多 16 MiB”）也以 2 结束。`--session` 和 `--timeout` 用 `Call` 的 payload schema 检查（[apps/cli/src/call-command.ts](../apps/cli/src/call-command.ts)），因为 daemon 把解码不了的 payload 变成缺陷（第 16 节），带不回好懂的消息。
- **输出**：stdout 只放结果，错误、警告和日志都写 stderr。`daemon` 的命令和 supervisor 写的文字照 `brew services`、`launchctl`、`systemctl` 和 `pm2` 在同样情形下共同的写法来写。
  - `call`：成功时把 output 写成 2 空格缩进的 JSON 加换行，不管 stdout 是不是终端，所以模型、脚本和人拿到的是同样的字节。失败时 stderr 写 `<code>: <message>`，code 是 `Outcome` 里的小写写法。
  - `subscribe`：每一项写成一行紧凑的 JSON，到一项写一项。流以 `ActionFailed` 结束时，stderr 写 `<code>: <message>`，code 是 reason 的小写（`Invalid` 写成 `invalid`）。daemon 让流以中断结束时（第 16 节），stderr 写 `interrupted: the daemon interrupted the stream`，和 `call` 得到 `interrupted` 一样。
  - `plugins`：默认给人看：每个 plugin 一行，带 id、开没开和来源，关着的下一行写原因；然后是启动警告，最后一行说要不要重启。启动警告是 `plugins_list` 回答的一部分，和 `--json` 一样写在 stdout，不算 cli 自己的警告。`--json` 把 action 的 output 写成 2 空格缩进的 JSON。`plugins enable|disable` 得到 `Conflict`（daemon 写 `pico.toml` 时文件被别人改了，什么都没写）时，stderr 写 `conflict: <message>`，退出码 1；`--json` 照样把 output 写到 stdout。
  - `daemon status`：一行一项：home、登录项（没加载；加载了、launchd 跑着哪个 pid；或者加载了但没在跑，都带着标签）、supervisor 的 pid、daemon 的状态（启动中带 pid，有启动进度时下一行是带引号的最后一步，比如 `boot step: "setting up acme/beta"`，照 `systemctl status` 的 `Status: "..."` 行；就绪带 pid、url 和运行了多久；`stopping` 带 pid；退避带下次启动还要等多久；因 config 出错停下）、启动次数和最近的失败次数（崩溃循环时注明），daemon 不在就绪状态时再给最后一次失败的原因和它的 stderr。没有 supervisor 回答时，stdout 只有前两行，stderr 写出原因和下一步：登录项没加载或没在跑时是 `start it with pico-agent daemon start`；launchd 跑着它的 supervisor 却没有回答时，写出那个 pid，让用户先 `stop` 再 `start` 换掉它；macOS 以外、`launchctl` 没有回答时，以及 supervisor 回答 503 说它正在停时，不给下一步。`restart` 没有 supervisor 回答、登录项又加载着时，写同样的话。
  - `daemon restart` 和 `daemon start`：成功时打印 `the daemon is up: pid <pid>, <url>`。有该开却没开的 plugin 时，再打印 `off at boot:` 加每个这样的 plugin 一行原因，一行以 id 开头；状态表里还有别的 plugin 用同一个 id 时（比如以 `DuplicateId` 关掉的目录和留下的内置 plugin），id 后面的括号里写出来源（目录、`builtin` 或 `host`），因为只看 id 分不出是哪一个；读不出 id 的目录写目录；用户或默认值关掉的（`Disabled`）不列，全都没问题时什么也不加，和 `systemctl start`、`brew services start` 一样：它们成功时不提别的服务，也不提被禁用的服务。`start` 在这之前先写一行它对登录项做了什么；plist 变了而 job 已经加载（在跑或者 `kickstart` 刚启动它）时，提示先 `stop` 再 `start`，因为 launchd 用的还是加载时读的那一份。supervisor 回答 503 说它正在停时，`start` 什么都不改，以 69 结束，写出这句，不给下一步。`restart` 代替 `start` 时，先写一行 `no login item is loaded for <home>, starting it`。每一行在那一步做完时就写出来，像 `pm2` 先写 `starting...` 再写结果，所以后面失败时 stdout 上也看得到登录项已经加载了。失败时 stderr 写出原因，新 daemon 没起来时还带上 status 的内容。`pico.toml` 解析不了时，出错的那一行下面用 `^` 指出列：effect 的 TOML 解析器按 UTF-16 单位数列，cli 照那一行自己的前缀垫空白，tab 还是 tab，宽字符（比如中日韩文字、emoji）垫两格。`stop` 写一行它停掉了什么，或者 `nothing to stop: no login item is loaded for <home>`。
  - `daemon info`：文字给 home、pid、url 和协议版本，从不给 token。`--json` 打印 `{ home, pid, url, protocolVersion, token }`。WSL 上的桌面每次连接前跑 `wsl.exe -d <distro> -- pico-agent daemon info --json`，拿 url 和 token。只有这一处打印 token。cli 自己组成的消息从不含 token；对方作为回答送来的文字（action 失败的消息、缺陷）照原样打印，所以只有已经收到 token 的进程能把 token 放进去：这个 home 自己的 daemon 不把 token 写进消息，端口上的别的进程收到的只是死掉的 daemon 留下的旧 token。
- **退出码**按谁失败来分，不按失败的种类（[apps/cli/src/exit-code.ts](../apps/cli/src/exit-code.ts)），`pico-agent --help` 也列出它们：
  - 0：`call` 成功，`subscribe` 的流结束，`daemon info` 打印完，`plugins` 打印完且没有遇到 `Conflict`，`daemon status` 拿到了 supervisor 的回答，或者 `daemon start|stop|restart` 做完了。
  - 1：daemon 回答了“不行”：`call` 得到 `Failure`（`failed`、`invalid`、`denied`、`timeout`、`interrupted`），流以 `ActionFailed` 或者 daemon 那边的中断结束，或者 `plugins enable|disable` 得到 `Conflict`。和 `git push` 被拒绝时一样，没写成就不算成功。`daemon` 的命令被拒绝也是 1：`pico.toml` 是启动会拒绝的样子，新 daemon 失败，`launchctl` 拒绝，`pico-supervisor` 还没编出来，或者这个 home 上已经有一个不是 launchd 启动的 supervisor（消息写出它的 pid）。`restart` 代替 `start` 时按 `start` 的退出码。
  - 2：用法错误，什么都没发出去。
  - 69（sysexits 的 `EX_UNAVAILABLE`）：没有 daemon 回答：没有 `daemon.json`、`daemon.json` 读不了或者坏了、端口上没有进程、端口上的进程拒绝了 token、10 秒没有回答、协议版本不同（消息写出两边的版本号），或者请求进行中连接断开。连不上时 stderr 写 `pico-agent: ` 加上 `NotRunning` 的消息，每种原因一句（第 16 节“为什么连不上”），cli 再按原因加上下一步（[apps/cli/src/daemon-connection.ts](../apps/cli/src/daemon-connection.ts)）：没有 `daemon.json`、端口上没有进程、token 被拒绝时是 `; start it with pico-agent daemon start`，没有回答和 `daemon.json` 坏了时是 `; restart it with pico-agent daemon restart`（重启的 daemon 把 `daemon.json` 改名换掉），别的原因不加，`daemon.json` 读不了时也不加：重启不一定修得好，比如它是一个目录时，重启的 daemon 改名换不掉它。`NotRunning` 的消息本身不带下一步。`daemon restart|status` 没有 supervisor 回答，就绪的 daemon 5 秒内没有回答 `plugins_list`，`launchctl` 10 秒内没有结束，`daemon start|stop` 在 macOS 以外的系统上，也是 69。
  - 70（`EX_SOFTWARE`）：daemon 的回答里或者 cli 自己出了缺陷，或者写 stdout 出了管道关闭以外的错（比如磁盘满），stderr 写出这个错误。这样 1 只表示“daemon 回答了不行”。
  - 130：这个 `pico-agent` 收到 Ctrl-C 或 SIGTERM。
  - 141：stdout 关了（写的时候得到 `EPIPE`，或者 `subscribe` 用 `poll(2)` 查到读端走了），比如 `| head -1`。stderr 什么都不写。
- **协议版本不同**：`daemon info` 照样打印正在跑的 daemon 的信息和它的版本，退出码 0；stdout 写完以后，stderr 再写出这个 `pico-agent` 的版本。升级以后 cli 可能比正在跑的 daemon 新，WSL 上的桌面自己核对版本。其他命令以 69 结束。
- **及时退出**：结果打印完或者错误报告完，进程就退出，不管连接在什么状态。
  - 非 0 的退出由 `BunRuntime.runMain` 调用 `process.exit`。退出码 0 时它不调用，进程等事件循环空了才退出，所以 `connect` 断开时用 `terminate()`（第 16 节）。
  - 请求进行中 daemon 被 `kill -9` 或 SIGTERM，cli 马上得到连接错误。daemon 冻住时，RpcClient 的 ping 在冻住后 5 到 10 秒判定连接死了：每 5 秒检查一次，从最后收到的一帧算起超过 5 秒就断开（实测 10 秒）。连接时 daemon 已经冻住，打开连接 10 秒后超时，以 69 结束，消息说 daemon 可能冻住了，并写出 `daemon.json` 里的 pid。连接打开以后、回答 `Initialize` 之前冻住的，ping 在打开后 10 秒判定连接死了，结果相同。cli 自己不另设计时器。
  - Ctrl-C 和 SIGTERM 让 `runMain` 中断主 fiber，effect/rpc 发出 `Interrupt`，daemon 中断 handler 并跑它的 finalizer。effect/rpc 发 `Interrupt` 最多等 1 秒，所以冻住的 daemon 拖不住退出；实测 daemon 冻住时 Ctrl-C 后 30 毫秒退出。
  - stdout 的读端走了：`call` 只写一次，写的时候得到 `EPIPE`。`subscribe` 开着时，在 macOS 和 Linux 上每 100 毫秒对 fd 1 做一次不等待的 `poll(2)`，和 coreutils 的 `tail -f`、`tee -p` 一样，通过 `bun:ffi` 调 libc（[apps/cli/src/stdout-gone.ts](../apps/cli/src/stdout-gone.ts) 的 `stdoutGone`）。看到 `POLLERR`（Linux）或 `POLLHUP`（macOS）就中断订阅，daemon 跑 handler 的 finalizer，cli 以 141 退出，所以一直没有新项的流在 `| head -1` 后面也会在 100 毫秒左右结束。`POLLNVAL` 不算，因为 macOS 对 `/dev/null` 也报它。其他平台、加载不了 libc 时，或者 stdout 是 macOS 上用 `mkfifo` 建的命名管道（poll 看不出读端走了），cli 要到下一次写才知道，一直没有新项的流会一直等。stdout 是 socket、读端只关掉读的方向（`shutdown(SHUT_RD)`）时也一样：它和一直开着却从不读的读端分不出来，macOS 上和 TCP 上 poll 什么都不报，写也照样成功（实测；Linux 的 unix socket 上零字节的写会得到 `EPIPE`，cli 不做这种写），所以一直没有新项的 `subscribe` 要到下一次写才结束。整个关掉的 socket 查得到，poll 报 `POLLHUP`。

## 19. 流式和 action 显示

**流式**：

- 流式显示模型的文字和思考过程。action 调用的参数不流式。
- provider 在生成时把片段交给 core，core 把它们作为 event `model.delta` 发出。它是可以丢的内存通知，plugin 改不了它。
- chat plugin 累积这些片段，用一个 stream query 交给客户端，每攒一批片段推一次。重连时客户端重新订阅，plugin 先推累积的全文，再推之后的片段。
- 每个片段带它所属那次模型调用的 id。写进 `pico.db` 的 model-result 替换这次调用的预览；`Error` 或者新的一次调用开始时，丢掉旧调用的预览，所以重试前不会留着作废的半段文字，晚到的旧片段也混不进来。
- 预览是尽力而为：daemon 重启或者漏掉了片段，预览就不完整，等 model-result 写进来再替换成完整的回复。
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
- plugin 可以为自己的 action 提供一行摘要和一个详情组件。没有提供的，显示通用的 input 和结果视图。

## 20. 命名

- **命令行**：程序叫 `pico-agent`。`pico` 只作为给人用的别名，因为 macOS 自带的 `/usr/bin/pico` 是一个编辑器；agent 的 shell 里不跑 `pico`。
- **supervisor**：程序叫 `pico-supervisor`，`bun run build:supervisor` 把它编进 `target/release/`。macOS 登录项的标签是 `dev.pico.agent.supervisor.<home 真实路径的 sha256 的前 12 个十六进制字符>`，和旧版 pico 的 `dev.pico.supervisor.*` 分开，所以两个 pico 的登录项不会互相覆盖。
- **plugin id**：`<scope>/<name>`，全小写 kebab。内置 plugin 用 `pico/`。`<name>` 是目录名，包名是 `@pico/plugin-<name>`。数据目录和 action 名字都只用 `<name>`，所以 host 交给 core 的 plugin 的 `<name>` 各不相同：plugin 目录和要启动的内置 plugin 或 host 的 plugin `<name>` 相同时，host 关掉这个目录（`SharedName`，第 14 节）；内置 plugin 和 host 的 plugin 之间 `<name>` 相同是 daemon 的缺陷，启动失败。
- **action**：`<name>_<verb>`，两部分都是 kebab，比如 `job_list`、`automation_log-entries`。模型 provider 不允许名字里有点。`read`、`write`、`edit`、`bash` 保留原名，不做特殊检查。action 的名字在要启动的 plugin 之间唯一，重名是冲突（`DuplicateAction`，第 14 节“冲突”）：plugin 目录和内置 plugin 或 host 的 plugin 重名时，目录关掉；两个目录都定义 `read` 时，两个都关掉。
  - 推最新值的 stream query 叫 `<name>_watch`，比如 `plugins_watch` 推 `plugins_list` 的值。feed 用名词命名，暂时没有约定。
- **hook 和 event**：core 的是 `<阶段>.<动作>`，hook 有 `context.init`、`context.entry`、`action.call`，event 有 `model.delta`。plugin 的是 `<name>.<hook>`，比如 `compaction.summary-prompt`。不带版本后缀，不兼容的修改换一个新名字。
- **entry kind**：只有 core 的 6 种，用 kebab：`input`、`run-start`、`model-result`、`action-result`、`resume`、`run-end`。plugin 不定义 entry kind。
- **union 的 tag**：PascalCase，比如 `Direct`、`Continue`、`Transient`。
- **config 表头**：`[plugins."pico/automation"]`。表里的 `enabled` 是保留的键，和 `Plugin.define` 的 `defaultEnabled` 对应（第 15 节）。
- **数据目录**：`<data>/<name>/`，`<data>` 是 `<home>/data`。
- **字段名**：action 的 input 和 output 字段、config 的键用 camelCase，因为它们是 TypeScript 的属性名。kebab 只用在当作字符串匹配的名字上。
- 名字原样写，不做大小写转换：写 `"log-entries"` 就生成 `automation_log-entries`，grep 搜得到。

### plugin 目录

- 一个 plugin 一个目录：`src/index.ts`、只放数据的 `src/api.ts`、`AGENTS.md`，测试放在代码旁边，比如 [plugins/models](../plugins/models)。例外是 `apps/daemon` 自己定义的内置 plugin `pico/daemon` 和 `pico/pico`：它们没有 plugin 目录，各是 `apps/daemon/src/` 里的一个文件（第 15 节）。
- 内置 plugin 的主入口默认导出 `Plugin.define(...)` 的值，也可以再导出一个工厂，给测试留一个接缝：`modelsPlugin({ fetch })` 让 daemon 的测试入口（[apps/daemon/test/fake-models.ts](../apps/daemon/test/fake-models.ts)）把模型请求交给本机的假服务器。接缝不是设置，用户看不到它。
- plugin 的术语和规则写在它自己的 `AGENTS.md` 里。
- host 在两个地方找 plugin：daemon 交给它的内置 plugin 列表，和 `<home>/user/plugins/`。内置 plugin 是一份 `Plugin.define(...)` 值的列表，不是目录，每一个都过和 import 进来的模块一样的检查，不能用的是 `Broken`。读不出合法 id 的内置 plugin 让启动失败，因为状态表里它那一行要带 id；内置 plugin 是 daemon 的代码，这是 daemon 的缺陷。开关和设置的规则和用户的 plugin 一样（第 15 节）。`<home>/user/plugins/` 的每个子目录都是一个 plugin 目录，按名字排序；文件、`node_modules` 和名字以点开头的跳过。
- 用户的 plugin 不需要 `node_modules`：host import 第一个用户 plugin 之前，在这个进程里注册一个 `Bun.plugin`，把 `effect` 和 `@pico/plugin-api` 的每个导出子路径（展开 `package.json` 里 `exports` 的 `*`，跳过值是 `null` 的）映射到 daemon 自己正在用的模块。所以 plugin 拿到的 `Effect` 和 daemon 的是同一个。plugin 自己带了这两个包的时候，映射过的子路径照样用 daemon 的；没映射的子路径 import 失败，plugin 是 `Broken`：同一个 `Bun.plugin` 拒绝加载真实路径落在 `node_modules/effect/` 或 `node_modules/@pico/plugin-api/` 下、又不在 daemon 自己那份里的文件。这条检查有一个已知的缺口：plugin 的这两个包如果是符号链接，指向任何 `node_modules` 之外的目录（比如 `bun link` 到一份源码），真实路径里就没有这一段，plugin 能加载那一份里 daemon 没映射的子路径。按文件所属的包名检查能补上这个缺口，但 Bun 运行时的 `onLoad` 不能把文件交回默认的加载器，自己返回文件内容又会让 CommonJS 模块的默认导出失效，所以 pico 不做这个检查。别的包按普通的方式解析，找不到就 import 失败，plugin 也是 `Broken`。pico 从不替 plugin 安装依赖。
- plugin 目录里要有 `package.json` 和 `src/index.ts`，`src/index.ts` 默认导出 `Plugin.define(...)` 的值。host 启动时一个一个 import 每个 plugin 目录的 `src/index.ts`，关着的也 import。缺文件、import 失败、import 超过 1 分钟没完成、默认导出不是 `Plugin.define(...)` 的值、目录名不等于 id 的 `<name>` 的目录不让启动失败，它在状态表里关着，原因是 `Broken`，带着出错的原因（第 14 节）；语法错误列出每一处的文件、行和列。import 超时后 host 不再等它，接着 import 下一个目录；那个模块停不下来，会在后台继续跑。关着的 plugin 目录卡在 import 时也一样：每次启动最多多花 1 分钟，但 daemon 不会因此被杀，进度行和 `pico-agent daemon status` 写出这个目录（第 15 节“就绪”）。
- `<home>/user/plugins/` 里的目录名必须等于 id 的 `<name>`。不相等的目录是 `Broken`，原因写明目录名和 id 的 `<name>`，比如“目录是 `notes-old`，但 id `acme/notes` 的 `<name>` 是 `notes`”。这种目录不参加同一个 id 的检查：把 `notes` 复制成 `notes-old`，启动照常，`notes` 开着，`notes-old` 关着。它的 id 仍算找到的 id，`pico.toml` 里这个 id 的表不给警告。所以 `<home>/user/plugins/` 里两个能用的目录不会有相同的 id 或 `<name>`，这两种冲突只出现在 `<home>/user/plugins/` 和内置 plugin 或 host 的 plugin 之间，关掉的是目录（第 14 节）；内置 plugin 和 host 的 plugin 之间的冲突是 daemon 的缺陷，启动失败。

## 21. 测试

**规则**：

1. 只从公开接口测：plugin 的 action 和 hook，包的导出。不测私有函数，不断言内部调用顺序。
2. 每个新测试覆盖一条还没被覆盖的行为。先搜已有的测试，能扩展就扩展。类型系统保证的东西不测。
3. 优先用真实代码，其次用 fake。断言状态和输出，不断言“某个函数被调用过”。
4. plugin-api 和存储各有一套契约测试，真实实现和 fake 都跑。
5. 小测试不等真实时间，用 `TestClock`。
6. 修 bug 时，先让测试在修复前失败。期望值写成字面量。
7. 判断测试有没有价值看 mutation 分数，不看覆盖率。
8. 开发时只跑最窄的范围。全量测试在 shipyard 上跑。
9. 定期清理重复的测试。

**执行**：

- lint：测试只 import 被测模块的公开入口、同一个包 `test/` 下的辅助文件和 `plugin-api/testing`，辅助文件也只 import 这些；禁止 `vi.mock`、`vi.spyOn`、`toHaveBeenCalled*`；小测试里禁止真实的 sleep 和 timeout。
- 本地 `bun run test` 默认只跑改动过的部分，并限制 worker 数。
- `bun run mutate run`（`catchwire run`）跑各包的 mutant 清单 `test/mutants/*.toml`、`scripts/mutants/*.toml` 和 Rust crate 的 `tests/mutants/*.toml`。根目录的 `catchwire.toml` 列出这些清单、跑 catcher 的三个 harness（vitest、类型检查和 Rust 的 nextest）、每个 worker 用 ovnfs 开的仓库副本，以及 `changed` 认作源码的文件；`bun run lint:mutants`（`catchwire check`）不跑测试，只检查清单。整跑 2201 个 mutant 在 shipyard 上用 16 到 23 分钟，看机器负载（12-12，默认 `--jobs`），在 shipyard 一次尝试 30 分钟的上限以内，所以 shipyard 的 ci 一次跑完 `bun run mutate run`，不分片；以后超过上限时改成 `bun run mutate run --shard <index>/<count>`。删、并、改写测试的 PR 附上改动前后的输出；只挪测试的 PR 附上 `bun run split-proof`。
- Rust 的测试用 `cargo test --workspace --locked` 跑，另外检查 `cargo fmt --all --check` 和 `cargo clippy --workspace --all-targets --locked -- -D warnings`，只在改了 `crates/**`、`Cargo.toml` 或 `Cargo.lock` 时由 shipyard 跑。`test:all` 跑每个测试文件，cli 的中型测试要用 release 版的 `pico-supervisor`，所以 shipyard 的 setup 每个 PR 都跑一次 `bun run build:supervisor`（冷编译约 3 秒，编好时不到 0.1 秒）；测试自己不跑 cargo，因为 cargo 每次编译都重新复制这个文件，会把它从另一个正在运行它的测试底下换掉。`crates/supervisor/tests/` 用假 daemon（`examples/fake_daemon.rs`）驱动真的 supervisor 程序。Rust 的 mutant 由 `catchwire-command nextest` 跑：catcher 的 `test` 是 `tests/*.rs` 里的集成测试，或者单元测试所在的 `src/*.rs` 文件，后者要写明 `harness = "nextest"`；`title` 是 libtest 打印的测试路径，比如 `daemon_log::tests::a_log_already_at_the_limit_when_opened_rotates_on_its_first_write`。这个 preset 让 cargo 在每个副本自己的 `target/catchwire` 里用 test profile 编译，不碰 cli 中型测试用的 `target/release/pico-supervisor`。它不用副本继承来的 `target/debug`，是因为 cargo 认为那里的集成测试程序不用重编，而它们记着源 checkout 里 `pico-supervisor` 的绝对路径，会跑没改过的那个。`changed` 把 `crates/*/src/**/*.rs` 算作源码，`use` 和 `mod` 声明不算代码；`#[cfg(test)] mod tests` 只有在它是文件最后一个条目、模块体每行都是空行或者以 rustfmt 的 4 个空格缩进时才不算代码，所以只加单元测试的 PR 不需要 mutant。它后面再有别的条目时，比如一个 `#[cfg(not(test))]` 函数，整个模块都算代码，clippy 的 `items_after_test_module` 管不到这种条目。
- 新增或改动一个行为的 PR，在所在包的 mutant 清单里给它加一条 mutant，由守着这个行为的测试抓到。shipyard 每个 PR 跑 `bun run mutate changed <base>`（`catchwire changed`）：改了运行代码的源码文件，必须有一条新增或改过的 mutant 指向它；新增和改过的 mutant 都要被抓到。
- 测试套件：`pluginTest(plugin, script)`，配一个按脚本应答的假模型和内存数据库，再写几个好的范例。
- reviewer 检查“这个测试覆盖了哪条还没被覆盖的行为”。
- 每周一个 automation 找出永远不失败的测试和重复的测试，提出删除建议。

## 22. 仓库和迁移

- 新 pico 在 `usepico/pico` 里从空仓库开始构建。每个 PR squash 成一个 commit 合进 `main`，要经过用户批准。
- 移植旧代码的 PR，在描述里写清楚它来自 `5u4/pico` 的哪些路径和哪个 commit。
- 重写期间，旧仓库 `5u4/pico` 只接受 bug 修复。旧版 pico 照常运行，直到新版能替代它。
- 不兼容旧版本：新 pico 不读旧的 `pico.db`，所有 session 从零开始。旧库留一份备份，供以后研究。
- 移植一个模块时不搬它的旧测试，按第 21 节给新接口写测试。
- 从第一天起保留 typecheck、lint 和一小套冒烟测试：daemon 能启动；用假模型跑完一个 run；能调用一个 action；能加载一个 plugin UI 包。
- 建议顺序：plugin-api → core（`pico.db`、Context、循环、action）→ host 和 daemon → RPC 和 `pico-agent` cli → 把产品概念搬进 plugin → Effect UI 原型 → chat plugin → `.agents/skills`（`pico-plugin`、`pico-test`）。

## 23. 待定

- space 归 chat plugin，还是单独做成一个 plugin。
- profile 是否从 session plugin 拆出来，单独做成一个 plugin。
- 两个默认超时（action 10 分钟，hook handler 10 秒）是推测的数字，实现时按真实的调用时长再定。
- plugin 的设置和密钥用什么 schema。
- 正在跑的 action 怎么把进度交给 UI，比如 bash 跑到一半的输出。
- plugin 怎么为自己的 action 提供摘要行和详情组件。
- 一个 action 并行发出多个子调用时，子调用的编号在崩溃重放时可能对不上。
- 流式预览的合并间隔和字节开销。
- Context 里的图片字节占多少内存。
- Effect 的 `EventLog` 模块和这套设计有没有关系。
- 离线待发队列的幂等键怎么传到 command 的拥有者，由谁去重、保留多久。候选做法是放进 `CallOptions`。
- `pico update` 的暂存和坏版本回滚（旧版 supervisor 的 `stage`），移植 `pico update` 时再定。
- Linux 和 Windows 的登录项（systemd 的 user unit、计划任务）。那两个平台的 daemon 能跑起来时再定。
- 各 plugin 的库里存哪些数据，有的数据也许可以不存。移植各 plugin 时再定。
- 模型输出的流式显示（第 19 节），下一个 PR 做；现在 `pico/models` 用 pi-ai 的完整结果。
- pico 自己的登录和密钥存储；现在只读 omp 的 `agent.db`。omp 封存（seal）了登录以后，pico 读不了它，直到 pico 有了自己的登录。
- 被删的 session 在 `models.db` 里留下的行，什么时候清理。
- `pico/models` 不支持的模型（第 10 节）：Cursor、GitLab Duo agent、Antigravity CLI，以及用 Google application default credentials 的 `google-vertex` 模型。pi-ai 给出能经过 models 的 fetch 的办法，或者 pico 有了自己的登录时再看。
- `models_complete` 在 pico/models 里，只能用 pico/models 自己登记的 provider。所以用第三方 provider 的 session 能跑，但 compaction 和标题生成会失败。以后的做法有两种：在 handler 的服务里加 `Providers.find`（一条绕过 `action.call` 的第二条路），或者由 pico/models 独占一个 provider 名字，各家后端放在它里面。第一个第三方 provider plugin 出现时再定。
