# 应用内 AI 定时发帖（xAI）

## 功能概述

在 MatrixMedia **GUI 保持运行**时，按 Asia/Shanghai 时区调度任务：调用 xAI 官方 API 生成微头条正文与配图，再通过现有 Puppeteer 微头条发布链路发帖。

- 入口：顶部导航 **「AI 定时发帖」**
- 与外部 `bot/`（AutoPoster）队列**相互独立**，不迁移、不修改你本机已有的 launchd / Grok Bot 任务
- 与既有「发布历史 / 定时发布」记录（`pushData` 里 `scheduledTask`）并行存在，互不影响

## 密钥与安全

| 项目 | 说明 |
| --- | --- |
| 存储位置 | macOS/Linux/Windows：`<userData>/xai-settings.json`（Electron `userData`，矩阵应用一般为「用户目录/Library/Application Support/matrix-video/」） |
| 保护方式 | 优先 `safeStorage`（macOS 钥匙串 / Windows DPAPI）；不可用时会提示并尽量限制明文落盘权限 `0600` |
| 渲染进程 | 仅显示掩码与是否已配置；**不回传完整 Key** |
| 日志 / 历史 | 执行历史不含 Key；错误信息经打码处理 |
| 官方 API | 正文走 `/v1/chat/completions`，配图走 `/v1/images/generations`，联网选题另用 `/v1/responses` |

示例 Key：`xai-********************************abcd`（占位符，勿提交真实 Key）

## 调度策略

1. **必须保持应用运行**：进程退出后不会后台执行；界面已明示。
2. **漏跑不补发（启动补偿）**：睡眠、关机、关应用错过后，**启动时**（`recoverAfterBoot`）**不会**集中补发，只计算**下一档** `nextRunAt`。
3. **运行中当期档**：应用前台运行时，若 `nextRunAt` 已到且在默认 **10 分钟**宽限内（`AUTO_PUBLISH_SLOT_GRACE_MS`），调度 tick 会**正常执行**该档；超出宽限（例如挂起很久后醒来）则视为错过，推进到下一档并写回磁盘，**不补发**。
4. **任务锁**：同一任务同时仅允许一个执行实例（默认锁 15 分钟）；daily 任务在开始执行前会把 `nextRunAt` 先推到下一档，避免 30 秒 tick 重复跑同一档。
5. **发布结果不明确**：超时或异常回执标为 `needs_attention`，**不自动重试**，避免重复发帖。
6. **默认安全**：新建任务默认 **禁用**；**未勾选「正式自动发布」** 时只测 xAI 生成，不调平台发布。

## xAI 模型默认值

- 文本：`grok-4-fast`（OpenAI 兼容 `POST /v1/chat/completions`）
- 图片：`grok-imagine-image-2.0`（`POST /v1/images/generations`，`response_format: b64_json`）

可在「xAI 设置」中修改；以 [xAI 官方文档](https://docs.x.ai) 为准。

## 如何写热点短评

新建任务默认开启「联网找热点」。已有任务需在编辑时手动开启并保存。建议先关闭正式发布，用测试任务试跑，在执行历史里展开「热点与出处」核对日期、原文与观点。

选题写清领域、读者和分歧。例如「关注外卖平台补贴规则，写给小店老板，看看优惠券到底由谁出钱」。配图词只需写偏好，例如「暖色写实插画，俯拍柜台」，系统会同时传入最终正文。

1. 开启联网时，xAI [网页搜索](https://docs.x.ai/developers/tools/web-search)按相关性、报道热度和实际影响推荐最多三个选题。模型需支持搜索，可能额外计费。系统只接受模型标注为上海时间今天或昨天、且链接出现在搜索返回来源内的候选。首次返回空列表时换关键词和来源再搜索一次，可能产生额外费用。仍无合适候选时停止本次任务。搜索来源匹配无法独立证明日期、热度和事实准确。
2. 同一任务参考最近八条成功或结果待核对的记录，正式执行排除测试稿。选题避开相同关键词和链接，正文参考最近四篇，轮换成本、利益分歧、反例、选择等角度。关闭联网时仍会向 xAI 提供近期稿件用于去重。
3. 正文建议 60～95 字，上限 100 字。热点稿至少 40 字并须出现选题关键词。遇到超长、套话或高度重复等情况只重写一次，再失败则不生成图片、不发帖。
4. 配图从成稿中提取主体、动作和环境，采用示意性插画，避免伪造现场。

## CLI 兼容性

本功能**不修改** `matrixmedia cli publish-article` 参数与行为；你仍可照常使用：

```bash
matrixmedia cli publish-article -p tt --phone <账号> --weitoutiao --file <正文> --images <图片>
```

应用内自动发帖与 CLI 共用同一套账号 `persist:` 分区与上载逻辑。

## 数据文件

| 文件 | 内容 |
| --- | --- |
| `<userData>/auto-publish-tasks.json` | 任务定义与执行历史（不含 Key） |
| `<userData>/auto-publish-assets/<taskId>/` | 生成的配图 |

## 测试

```bash
yarn test:auto-publish-task
yarn test:auto-publish-scheduler
yarn test:xai-client
node scripts/test-auto-publish-engine.js
```

测试全部使用本地 mock，不产生真实发帖或收费 API 调用。

## 已知限制

- 当前仅 **头条 · 微头条**；其他平台后续可扩展。
- 无 xAI 实时检索时，不提供「自动搜新闻」能力。
- 图片 URL 模式依赖短时 CDN，默认走 base64 落地。
- 与 `bot/` 外部定时队列无自动同步。