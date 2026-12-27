# 本地复测提醒契约

[ADR-0037](../../../docs/10-decisions/0037-local-review-due.md) 的隔离实验，未登记为正式事件或公开接口。
[JSON Schema](review.schema.json) 定义事件、两个服务互相核验的请求与结果，以及 owner 字段来源。
DTO 由 `node scripts/contracts/local-review-check.mjs --generate` 生成。无参数运行验证 schema、
约束样例及生成物是否同步。校验依赖本机 Python 的 `jsonschema`。

独立演练使用同进程的受信任测试适配器传递两次核验的 JSON。受控联调只在本机启用，
由通知服务转发已核验的本次用户身份请求发布，学习服务核对提醒授权，通知服务再复核学习资格。
三条服务间操作在 schema 的 `x-internal-operations` 中列出，不对外部网关开放。
learning 独立检查是否仍为最新版本、到期、授权可用。notification 独立检查站内授权、
偏好、免打扰，再决定是否展示。两服务不能读对方的表。
受控联调中 `principalId` 为本轮的临时代号。Kafka 不传账号 UUID、登录凭证、答案或消息正文。
仅限合成账户，不作为正式服务身份或生产交付证明。
