# pico 设计

这份文档是 pico 的目标设计，由用户审定。这个仓库（`usepico/pico`）从空仓库开始按它构建 pico，代码按 PR 一步步落地。旧版 pico 在 `5u4/pico`，从那里移植的代码要符合这份设计，旧代码的写法不算先例。

修改这份文档要经过用户同意。实现中遇到文档没写到的地方，或者想做得和文档不一样，先停下来问用户：列出几种做法和各自的优劣，给出推荐。

## 1. pico 是什么

> pico is an extensible agent harness that runs on your machine. Everything pico does is a plugin
> built on two primitives: actions and hooks.

pico 是一个跑在你自己机器上的、可扩展的 agent harness。pico 的每一个功能都是插件，插件只用两种原语：action 和 hook。

## 2. 原则

- **插件优先。** 新功能先做成插件，只依赖 `@pico/plugin-api`。插件之间通过对方的 action 交互。
- **core 要小。** 只有 action 和 hook 都做不到时才改 core。改 core 前先问用户。
- **一个概念一个拥有者。** 每张表、每种 entry、每项设置、每个术语，都只属于一个包。别的包通过拥有者的 action 使用它。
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
```

各层能 import 什么：

- **`plugin-api`**：不依赖其他 pico 包。它的每一个导出都是对插件作者的承诺。
- **`core`**：只依赖 `plugin-api`。
- **`host`**：依赖 `core` 和 `plugin-api`。它只做组装和策略，不放功能逻辑。
- **`protocol`**：只依赖 `plugin-api`。只有 daemon 和外壳会用它。
- **插件**：只 import `@pico/plugin-api` 和其他插件的 `/api` 入口。
- **`apps/*`**：依赖 `host` 和 `protocol`。客户端通过 action 使用功能。

### core 只负责四件事

1. **循环**：调用模型，执行模型要的 action，在固定的位置运行 hook。它为每个 session 在内存里保留一份请求快照（见第 7 节）。
2. **action**：注册、调用、按调用方过滤，决定哪些 action 交给模型。
3. **hook**：按顺序运行 handler，处理失败和超时。
4. **transcript**：把 session 和 entry 写进 `pico.db`，崩溃后恢复 run。

core 不知道 space、profile、标题、归档、图片、页面、job，也不需要任何 config。

### `packages/contracts` 拆分后去哪

- ID 和内容类型（`SessionId`、`RunId`、`ActionName`、文字和图片内容、`Usage`）：`plugin-api`。
- 插件的设置表单：`plugin-api`。
- 线上协议（握手、协议版本、`call`、`subscribe`、配对、插件包下载）：`protocol`。
- chat 的同步形状（turn、侧边栏、已读位置）：chat 插件。
- Profile：session 插件。
- markdown：display 插件。
- restart：daemon。
- Presentation：删掉，由 action 的详情组件代替（见第 16 节）。

拆完以后删掉 `packages/contracts`。

## 4. 谁拥有什么

| 概念                             | 拥有者                                    |
| -------------------------------- | ----------------------------------------- |
| 标题                             | title 插件                                |
| space、归档、已读位置            | chat 插件（space 是否单独做成插件，待定） |
| profile、`spawn_key`、子 session | session 插件                              |
| turn                             | chat 插件                                 |
| 图片                             | image 插件                                |
| 回复里的 HTML 页面               | page 插件                                 |
| job                              | job 插件                                  |
| steering                         | steering 插件                             |
| 历史和数据的回收                 | 插件                                      |
| config（`pico.toml`）            | host                                      |
| 模型角色（`[models]`）           | 模型 provider 插件                        |
| 重启                             | daemon                                    |

core 的 `sessions` 表只有四列：`id`、`parent_id`、`cwd`、`created_at`。

### 图片

图片完全归 image 插件管，core 里没有通用的 blob 存储。

- image 插件把图片按 hash 存在自己的数据目录里，并负责缩放和压缩。
- transcript 里的图片内容只存一个引用。引用的含义由 image 插件定义。
- 调用模型前，image 插件在 `model.request` 里把引用换成图片数据，并按模型的限制处理。
- 客户端上传图片，调用 image 插件的 action。
- 产生图片的插件（比如浏览器截图）把 image 插件写进 `requires`，调用它的 action 存图，拿回引用。

回复里的 HTML 页面由 page 插件用同样的方式管理。

## 5. 术语

这里只列 core 的术语。插件自己的术语写在插件目录的 `AGENTS.md` 里。

- **Action**：插件定义的、有名字的能力。分三种：query 只读，command 会写，stream 只追加。pico 的代码、文档和界面一律说 action。
- **Tool**：模型 provider 把 action 交给模型时用的格式。这个词只出现在模型 provider 的代码里。
- **Hook**：循环里的一个位置，插件在这里改变一个值。每个 handler 接收一个值，返回一个同类型的值。有些值是一个决定，比如 `Run | Done`。
- **Event**：core 报告的一件已经发生的事，订阅者改变不了它。不能丢的 event 就是一条 entry。可以丢的 event（比如流式预览）在名字上标明。
- **Session**：一段 agent 对话。子 session 有一个父 session。
- **Input**：唤醒 session 的那条 entry。它记录来源，core 不解读来源。
- **Run**：session 被唤醒一次所跑的循环。它调用模型，执行模型要的 action，再调用模型，直到模型给出不带 action 调用的回复，或者 run 被停止。一个 run 里通常有几十轮模型调用。
- **Entry**：transcript 里的一行，用 `seq` 标识。`seq` 在整个库里唯一并且递增。
- **Core**：循环、action、hook 和 transcript。
- **Host**：把插件、config 和模型组装成一个运行中的 pico。
- **Plugin**：一组 action、hook handler、entry 类型、设置和 UI。

run 和 turn 的区别：run 属于 core，是一次唤醒。turn 属于 chat 插件，从一条用户输入开始，到下一条用户输入为止，可以包含好几个 run。比如你发一条消息，run 1 派出子 agent 后结束；子 agent 的报告回来唤醒 run 2，run 2 给出回复。界面上这是一个 turn。

## 6. 循环

```mermaid
flowchart TD
  I[追加 input] --> A[run.input]
  A --> R[model.request]
  R --> P[provider]
  P --> S[model.response]
  S -->|Retry| R
  S -->|Reply 带调用| C[action.call]
  C -->|Run| X[执行一次]
  C -->|Done| T[action.result]
  X --> T
  T --> R
  S -->|Reply 无调用| E[run-end entry]
```

- 唤醒 session 的唯一方式是追加一条 input entry。
- 一个 session 同一时间只有一个 run。
- run 进行中到达的 input，在下一次 `model.request` 时加进去。
- 模型一次回复里的多个 action 调用，core 按顺序一个一个执行。
- 想让 session 在 run 结束后继续干活，就再追加一条 input。

## 7. Hook

一共 5 个 hook，形态都一样：一个值进来，一个同类型的值出去。

- **`run.input`**：值是这条 input，或者“拒绝”。用来展开斜杠命令、附加文件、拒绝输入。
- **`model.request`**：值是这次模型请求。系统提示的各段和交给模型的 action 都是按 key 存的 map。
- **`model.response`**：值是 `Reply | Error | Retry { after? }`。
  - 重试插件把临时的 `Error` 改成 `Retry`，带上退避时间。
  - compaction 插件遇到上下文溢出时，先压缩、把摘要写成 entry，再返回 `Retry`。
  - auto-compaction 插件看到 `Reply` 的 usage 超过阈值时压缩，照常返回 `Reply`。
- **`action.call`**：值是 `Run { input } | Done { outcome }`，初值是 `Run(原 input)`。
  - 权限检查返回 `Done(Failure denied)`。
  - steering 返回 `Done(Failure skipped)`。
  - 修复参数返回 `Run(修好的 input)`。
  - 缓存或沙箱自己产出结果，返回 `Done(Success)`。
- **`action.result`**：只在模型会读的调用上运行（见第 8 节），只能改给模型看的 `content`。截断输出、附加目录 `AGENTS.md` 的引用都在这里做。

### 为什么不用包裹式 hook

包裹式 hook（`(value, next) => ...`）允许调用两次 `next`、提前返回而让 `next` 在后台继续跑、吞掉中断、执行了几次却只留一条记录。core 判断不了这些写法对不对。

换成返回决定以后，执行 action 和重试都由 core 负责：

- 只有最后的值是 `Run` 时，core 才执行 action，并且只执行一次。
- `Retry` 由 core 执行：写一条重试 entry，清掉流式预览，等待，重新跑 `model.request`，有次数上限。重新构建的请求和失败的那次一样时停止重试。
- transcript 只记录真正发生的事。重试三次就有三条记录。

代价是做不了“包住整个调用”的事，比如在调用期间一直持有一把锁，或者同时问两个模型。计时由 core 做。

### 写 key 的规则

系统提示的段落和交给模型的 action 都按 key 存。每个插件只能写自己名字下的 key，比如 instructions 插件只能写 `system.instructions`。两个插件不可能写到同一个 key，所以不需要声明。

### 失败和超时

超时也算失败。handler 失败或超时：

1. 跳过这个 handler，原来的值继续往下传。
2. 在 transcript 里写一条用户看得见的 `hook-failed` entry。

超时时间由 core 统一设定。没有“失败就终止 run”的选项：要拒绝，就返回 `Done(Failure denied)` 或者拒绝 input。

### 排序

1. 先让 handler 的执行顺序无关紧要：用按 key 存的 map，每个插件只写自己的 key。请求最后的字节顺序由 core 规定（见下一节），和 handler 谁先跑无关。
2. 顺序确实重要时，handler 声明 `before` 或 `after` 某个插件 id。core 做拓扑排序，没有约束的按插件 id 排。出现环时加载失败。
3. 每个 hook 实际的执行顺序可以在设置页或用一个 action 查看。

### 请求的字节顺序

prompt cache 按前缀匹配：请求从头比对，第一个不同的字节之后的内容全部重新计算。所以同样的输入必须拼出同样的字节，越稳定的内容越靠前。

- 交给模型的 action 按名字排。
- 系统提示的每个段落声明自己属于 `shared` 还是 `session`。`shared` 段落在所有 session 里都一样，比如 base 提示、回复格式、action 目录。`session` 段落因 session 而不同，比如 cwd、`AGENTS.md`、skills。core 先排 `shared`，再排 `session`，组内按 key 排。
- 消息只追加。

插件要守两条规则：

- 一个 session 里会变的内容，比如当前时间、git 状态、读到某个目录才发现的 `AGENTS.md`，追加到 transcript，不写进系统提示。
- 改写历史消息的 handler，比如把图片引用换成图片数据，对同样的输入必须产出完全相同的字节。compaction 是唯一故意让 cache 失效的插件。

### 快照

core 为每个 session 在内存里保留一份快照：上一次发出去的系统提示、action 列表和模型。

- 上一次模型调用还在 cache 有效期内，并且模型没换，就沿用快照，不用这次 `model.request` 算出来的系统提示和 action 列表。否则用新算出来的，并替换快照。
- 有效期由模型 provider 注册时声明。
- 改了 `AGENTS.md`、skills 或 config，进行中的 session 要等 cache 冷了才看到，新 session 马上看到。
- 快照不写进 `pico.db`。daemon 重启或快照被逐出以后重新计算，代价最多是多一次 cache miss。
- 快照放在 core，因为它必须在所有 `model.request` handler 跑完以后才生效，插件保证不了自己排在最后。

### `pico.db` 不存提示内容

系统提示和 action 列表能从文件和 config 重新算出来，所以不写进 `pico.db`。从文件来的内容，比如附加的目录 `AGENTS.md`，在 entry 里只存引用，构建请求时再展开。引用怎么展开、文件改了以后怎么办，见第 20 节。

## 8. Action

### 定义

```ts
read: Action.query({
  input: Schema.Struct({ path: Schema.String }),
  output: Schema.Struct({ text: Schema.String, lines: Schema.Int }),
  render: (out) => [Content.text(out.text)], // 可选：给模型看的内容，默认是 output 的 JSON
}, ({ path }) => ...) // 成功返回 output；失败用 ActionFailed { message, code? }
```

- 每个 action 声明自己是 query、command 还是 stream。
- stream 不交给模型，因为它没有一个有限的结果。
- query 天然可以在崩溃后重放。command 只有声明了 `replaySafe` 才会重放。

### 返回结构

core 把结果统一成：

```ts
type Outcome =
  | { _tag: "Success"; output: Json }
  | {
      _tag: "Failure";
      message: string;
      code?: "denied" | "skipped" | "interrupted" | "invalid" | "unknown";
    };
```

不同的调用方拿到的东西不同：

- **repl 里的代码、其他插件**：拿到带类型的 `output`，或者 `ActionFailed`。
- **模型**：拿到 `content`，是文字和图片的数组。它来自 `render(output)` 或失败信息，再经过 `action.result`。
- **transcript**：一条 `action-result { id, parent, action, outcome, content }`。模型没读过的子调用，`content` 是 null。
- **UI 详情页**：读这条 entry。

### 调用

所有调用都走同一个入口，都经过 `action.call`。调用方可以是模型、repl 里的代码、插件、客户端或后台任务。

每次调用带着：

- `by`：谁选了这个 action 名字。
- `root`：这条调用链最外层的 `by`。
- `parent`、`session`、`run`。

handler 注册时声明过滤条件，core 建索引，比如权限插件只看模型发起的 `bash`：

```ts
Hooks.actionCall.on(check, { actions: [bash], root: ["Model"] });
```

其他规则：

- 插件自己的 handler 不处理它自己发起的调用。
- 调用深度上限是 16，用来拦住插件之间互相触发的环。
- 父调用返回以后还在跑的后台工作没有 parent，`root` 是发起它的插件。

### 模型调用和记录

模型选定了 action 名字的调用，叫模型调用。有三种：

1. 模型直接调用。
2. 通过 `action_run` 调用。它先解析出目标 action，再当作直接调用执行。
3. repl 里的代码调用 `pico.call("bash", ...)`。

只有模型调用写进 transcript。repl 里的调用作为子项挂在 repl 下面。

core 靠调用走的接口来区分，不传递身份：

- 声明了 `delegates: true` 的 action（目前只有 repl）拿到一个 `Delegate` 接口，可以按名字调用这一轮交给模型的 action。stream 和其他 delegate action 不在其中，所以深度最多一层。
- 其他插件只能用 `Actions.call(def, input)`，`def` 从对方的 `/api` 入口导入。这些调用不写进 transcript，需要留记录的插件自己写 entry。

### “模型会读结果”

`action.result` 只在结果的文字内容会进入模型上下文的调用上运行：

- 模型直接调用 `read src/a.ts`：会运行。文件太长就截断，`src` 下有 `AGENTS.md` 就附上它的引用。
- repl 代码里调用 `read`：`read` 的结构化结果交给 repl 代码，模型只读 repl 的输出。`action.result` 只在 repl 的结果上运行一次，它能看到 repl 的子调用，所以 `AGENTS.md` 附在 repl 的结果后面。
- auto-compaction 调用 `compaction_compact`：结果交给插件代码，不运行。
- 客户端调用 `automation_pause`：结果交给 UI，不运行。

这样，改写给模型看的文字的插件，从类型上就碰不到结构化结果。

## 9. Transcript 和 event

- entry kind：core 的不加前缀，用 kebab，比如 `input`、`assistant`、`action-result`、`run-start`、`run-end`。插件的写成 `<插件名>.<kind>`，比如 `agent-fold.snapshot`。没有 `custom` 包装。
- 不能丢的 event 就是 entry。插件用和客户端一样的 `subscribe`，从自己数据库里存的游标往后读 transcript，辅助函数是 `Transcript.follow(name, handler)`。
- 送达是“至少一次”，handler 要能重复执行。
- 可以丢的 event 只有流式预览和“这次尝试作废”，它们只在内存里。

## 10. 依赖

- 插件在 manifest 的 `requires` 里声明依赖。类型从对方的 `/api` 入口导入，这个入口只放 schema。
- 调用别的插件的 action 是硬依赖。core 在调用时检查：对方不在 `requires` 里，调用失败，错误是 `UndeclaredDependency`。
- 可选的依赖用 `Actions.find(def)`，返回一个 Option。
- 监听别的插件定义的 hook，只需要 import 它的 `/api`，不算依赖。对方被关掉，这个 hook 就不再触发。
- 调用时仍然用 schema 校验输入和输出。
- 启用哪些插件，由 config 一次算出来：哪些开着，哪些关着、为什么关（比如“需要 X”）。和当前状态比较后，只替换有变化的插件。关掉一个插件前，设置页提示哪些插件会跟着关。

## 11. 失败、并发、崩溃恢复、中断

**并发**：一个 session 同一时间只有一个 run。hook 不能等待一个 run 结束，否则会死锁。hook 想开始新工作，就追加一条 input。

**崩溃恢复**：

- 持久的只有 transcript 和各插件的数据库。内存里的都是缓存。
- 内存里的 session 状态包括 core 的 transcript 缓存、请求快照和插件自己的状态。丢掉它们只会多读一次库、多一次 cache miss，或者让 session 提早看到文件的改动，不会丢数据。core 的 transcript 缓存和快照共用一个内存上限，按最近使用逐出。
- 启动时，core 找出有 `run-start` 没有 `run-end` 的 run，接着跑。
- 最后一个 action 调用没有结果时：可以重放就重新执行；不能重放就写一条结果“daemon 重启时中断”，让 run 继续，由模型决定下一步。
- 崩溃后连续恢复的次数有上限。
- 插件在启动时从自己的数据库恢复状态。

**中断**：

- interrupt 中断当前 run。模型调用、action 调用和它们的子调用一起被中断。
- action 里分出去的工作随这次调用一起结束。要活得比调用更久，就做成 job。
- stop 是 interrupt 加上收尾：job 插件和 session 插件读到 stop 对应的 entry 后，取消 job、停掉子 session。

## 12. 插件存储

- 每个插件有自己的数据目录 `<data>/<插件名>/` 和自己的 SQLite 文件。core 提供一个打开数据库的辅助函数，统一处理 pragma 和 migration。
- 卸载插件就是删掉它的目录。
- 插件的数据库和 `pico.db` 之间没有跨库事务。插件里按 session 存的数据要能容忍 session 已经不存在，由插件自己清理。
- 插件卸载后，它写进 transcript 的 entry 显示成一张通用的“来自插件 X”卡片。
- 什么时候删历史、删哪些，是插件的策略。core 只提供一个操作：删除一个 session 和它的 entry。
- 所有资源都挂在插件的 Scope 上，不留全局状态。

## 13. Config 和热重载

- config 只有一层：全局的 `pico.toml`，由 host 拥有。没有 space 和 profile 层级的 config。
- 判断规则：会提交进 git 的用户意图是 config，写进 TOML；其他都是 state，存进插件自己的数据库。密钥存在单独的 auth 存储里。
- 运行中的修改走 host 的 action：`config_get`、`config_set`、`config_apply`、`plugins_list`、`plugins_enable`、`plugins_disable`。
- `config_set` 先用插件的 schema 校验，构建新的插件实例，成功后再写文件（保留注释、检查版本、原子替换）。
- 手改 `pico.toml` 后，重启或执行 `pico config apply` 才生效。apply 校验整个文件，有一处错就整体拒绝，只替换 config 有变化的插件。不监听文件。
- 文件在上次 apply 之后被手改过，`config_set` 失败，提示先 apply。

**热重载用“先停后启”**，和崩溃恢复走同一条路径，同一时刻只有一个实例：

1. 中断旧实例正在进行的调用，结果写成“被重载中断”。
2. 关闭旧实例的 Scope。
3. 换代码时，从 `require.cache` 删掉这个插件所有本地模块（key 是真实路径），再重新 import。
4. 启动新实例。

在 Bun 1.4.4 上实测过：1000 次重载释放了 999 个旧实例。`?v=n` 的做法每次都泄漏。这不是 Bun 公开承诺的行为，升级 Bun 时要重新验证。

## 14. RPC

客户端和插件 UI 只有两种方式读写数据：

- **`call(action, input)`**：一问一答。用于 command，或者只读一次的 query。
- **`subscribe(action, input)`**：返回一个流。
  - 订阅 query：先推当前值。它依赖的 key 失效后，daemon 重新执行，值变了就推新值。相同的订阅共享一次执行。
  - 订阅 stream：只追加的数据，带游标。重连时从最后的游标接着读。

**失效**：

- 插件数据库的写事务提交后，core 让 `<插件名>` 这个 key 失效。query 默认依赖它。
- 只有放在内存里的状态，才需要手动调用 `Keys.changed`。
- 需要更细粒度时，插件声明 `<插件名>.<key>` 这样的 key。

**取消订阅**：客户端中断这个流的 fiber。effect/rpc 会自动发送 `Interrupt`，服务端在约 1 毫秒内清理（实测）。连接断开也会清理。客户端被冻住但连接没断时不会清理，所以 daemon 要有空闲超时。

**服务端结束订阅**：run 结束时，服务端推送最终值，然后关掉这个 run 相关的订阅。

契约在 `plugin-api`，编码在 `protocol`，daemon 负责传输。

## 15. 客户端

- **通用缓存**：外壳的客户端运行时替所有插件缓存数据。query 结果按 (action, input) 存，stream 按 (流, seq) 存，离线的 command 放进带幂等键的待发队列。打开页面先显示缓存，再由订阅更新。不再用定时器轮询。
- **Effect UI**：插件 UI 用 Effect UI（https://ui.effect.website），版本固定在某个 commit。不先写 React 版本。它的 Query 对应订阅 query，StreamService 对应订阅 stream。
- **chat 是一个真正的插件**：数据只走 `call` 和 `subscribe`。space、归档、已读位置都是它的 action。
- **外壳**只负责加载插件、导航、设置、配对。
- **先做原型**：用 Effect UI 写 automation 面板，在桌面（Electron）和手机（native 宿主）上跑通，再写 chat。

## 16. 流式和 action 显示

**流式**：

- 流式显示模型的文字和思考过程。action 调用的参数不流式。
- 模型 provider 在生成时发出预览 event，`model.response` 改不了它们。
- 预览不写进 transcript。最终写进的 entry 替换预览。
- 预览攒一段时间再推，大约 50 到 100 毫秒，具体数字要实测。
- 重试时发一个“这次尝试作废”的 event，客户端清掉预览。
- 重连时只发当前累积的预览全文。

**action 显示**：

```tree
- 模型的文字（一直可见，流式）
- Working · 1m 12s（默认折叠）
  - 思考过程
  - 一次 action 调用（点开看详情）
- 模型的文字
```

- 折叠时只显示“Working · 计时”，结束后显示“Worked for 计时”。折叠块不知道里面有什么。
- 取数单位是一个折叠块。默认什么都不取。展开时：run 已结束就 `call` 一次并永久缓存；run 还在进行就 `subscribe`，折叠起来就取消。
- 单个调用的详情，点开时再取，规则相同。
- 两次 action 调用之间模型说的话一直可见。
- run 失败、被停止、在等用户回答，这些不能藏在折叠里。单个 action 失败留在折叠里，带一个标记。
- 插件可以为自己的 action 提供一行摘要和一个详情组件。没有提供的，显示通用的输入和结果视图。

## 17. 命名

- **插件 id**：`<scope>/<name>`，全小写 kebab。内置插件用 `pico/`。`<name>` 是目录名，包名是 `@pico/plugin-<name>`。
- **action**：`<name>_<verb>`，两部分都是 kebab，比如 `job_list`、`automation_log-entries`。模型 provider 不允许名字里有点。`read`、`write`、`edit`、`bash` 保留原名，不做特殊检查。
- **hook 和 event**：core 的是 `<阶段>.<动作>`，比如 `model.request`；插件的是 `<name>.<hook>`，比如 `compaction.summary-prompt`。不带版本后缀，不兼容的修改换一个新名字。
- **entry kind**：见第 9 节。
- **失效 key**：`<name>.<key>`。
- **config 表头**：`[plugins."pico/automation"]`。
- **数据目录**：`<data>/<name>/`。
- **字段名**：action 的输入输出字段和 config 的键用 camelCase，因为它们是 TypeScript 的属性名。kebab 只用在当作字符串匹配的名字上。
- 名字原样写，不做大小写转换：写 `"log-entries"` 就生成 `automation_log-entries`，grep 搜得到。

### 插件目录

- 一个插件一个目录：`src/index.ts`、只放 schema 的 `src/api.ts`、`AGENTS.md`，测试放在代码旁边。
- 插件的术语和规则写在它自己的 `AGENTS.md` 里。

## 18. 测试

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

## 19. 仓库和迁移

- 新 pico 在 `usepico/pico` 里从空仓库开始构建。每个 PR squash 成一个 commit 合进 `main`，要经过用户批准。
- 移植旧代码的 PR，在描述里写清楚它来自 `5u4/pico` 的哪些路径和哪个 commit。
- 重写期间，旧仓库 `5u4/pico` 只接受 bug 修复。旧版 pico 照常运行，直到新版能替代它。
- 不兼容旧版本：新 pico 不读旧的 `pico.db`，所有 session 从零开始。旧库留一份备份，供以后研究。
- 移植一个模块时不搬它的旧测试，按第 18 节给新接口写测试。
- 从第一天起保留 typecheck、lint 和一小套冒烟测试：daemon 能启动；用假模型跑完一个 run；能调用一个 action；能加载一个插件 UI 包。
- 建议顺序：plugin-api v2 → core → 把产品概念搬进插件 → RPC → Effect UI 原型 → chat 插件 → `.agents/skills`（`pico-plugin`、`pico-test`）。

## 20. 待定

- space 归 chat 插件，还是单独做成一个插件。
- 插件的设置和密钥用什么 schema。
- image 插件关闭时，带图片的 entry 怎么交给模型。
- 订阅每次重新执行都经过 `action.call`，开销没测过。
- `action.result` 里截断和附加 `AGENTS.md` 的先后顺序。
- 一个 action 并行发出多个子调用时，子调用的编号在崩溃重放时可能对不上。
- Effect 的 `EventLog` 模块和这套设计有没有关系。
- 引用怎么展开：由插件注册一个解析函数、core 展开并把结果记在快照里，还是由插件在 `model.request` 里自己展开。文件改了以后，快照重建时用新内容还是旧内容。图片引用是否用同一套机制。
- 插件开关或重载以后，快照立刻重建，还是等 cache 冷了再重建。
