# ADR-0035　发件箱里不外发的事件

2026-12-24，accepted。补充 [ADR-0015](0015-event-transport-and-outbox-shape.md)，对应 STATUS 第 6 步。

## 背景

几个服务把所有事件写进发件箱，状态都是待发送，但其中大部分没有服务订阅，也没有发布器会发。结果是待发送的行越积越多，真正没发出去的消息混在里面看不出来。学习服务还会把旧版事件直接送进死信。

内容服务有 12 个题目和单词事件没有登记到契约，其中审核事件带着审核意见，不适合发给其他服务。

## 决定

1. 增加状态 `RECORDED`：这行只是本服务的记录，不会发送。它不参与发布器的状态流转，发布器只认领 `PENDING` 和 `RETRY`。
2. 写入时就决定状态。会发送的是 `PENDING`，其他的是 `RECORDED`。`PENDING` 从此只表示“等着发送”。
3. 不外发的事件登记在 `config/outbox-local-records.v1.json`，写明原因。代码里出现的事件必须在契约目录或这份清单里，由 `tests/p1r/outbox-local-records.test.mjs` 检查。
4. 已有的行由各服务自己的迁移改状态，不删行，也不改内容。
5. 要把其中一个事件发给别的服务时，先在契约目录登记，写好发布和消费，再从清单移走。

| 服务 | 会发送 | 只作记录 |
|---|---|---|
| assessment | `assessment.item.assessed.v2` | 报告、练习完成、错题收录、定级完成，和旧版测评事件 |
| learning | `platform.learning.v1` 上的 6 个 v2 事件 | 旧版掌握度、复习和任务事件 |
| content | 版本和公开目录的 6 个事件 | 题目和单词的 12 个事件 |
| learner | 无 | 资料和目标更新 |

错题收录和定级完成由对方通过 HTTP 读取，不依赖消息。

## 影响

- 契约目录里 `learning.report.ready.v1`、`learner.target.updated.v1` 等事件仍登记着订阅方，但这些订阅没有实现。目录里的 `runtimeStatus` 本来就是 `NOT_RUNTIME_VERIFIED`，不改。
- `admin-ops-service` 的命令回执状态是 `ACCEPTED`，也不发送，保持不变。
- 首发之外的服务（商业、媒体、通知、游戏）没有改。开放这些功能前要按同样的规则处理。
