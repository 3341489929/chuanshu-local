# 传书 · 本地成书工作台

把一次访谈，变成一本能交付的书。

**零依赖 · 数据不出门 · 自带 API Key · 单机运行**

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.13-brightgreen.svg)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)

![首页](docs/shot-home.png)

---

## 这是什么

做口述史、家族传记、人物访谈的人，都会卡在同一段路上：

> 录音有了，转写有了，稿子写了一半——**然后就没有然后了**。
> 谁改的、改到哪、能不能发、客户的录音存哪、删没删干净，全靠人记。

这个工具只干一件事：**把「访谈资料 → 一本书」这条路，变成有状态、有记录、有人把关的流水线。**

它不管你怎么访谈（那是另一件事），它接住访谈之后的所有环节。

## 它能做什么

| # | 能力 | 说明 |
|---|---|---|
| 1 | **自带 Key** | DeepSeek API Key 由使用者自己填，只存本机 |
| 2 | **客户与文件台账** | 一个客户一个目录，录音/转写/事实卡/成书都登记在案 |
| 3 | **结项** | 把这一场的音频、转写登记进来；有转写就进下一环 |
| 4 | **转写（可选）** | 装了本机 whisper 就自动转；没装就手动放文本，不会卡住 |
| 5 | **写稿** | 把转写按段落切成章节草稿，进入「待审」 |
| 6 | **审稿闸门** | **机器只能到「待审」**；人填名字点通过，才往下走 |
| 7 | **自动成书** | 通过后自动生成书的目录与清单（排版接口留给下一版） |
| 8 | **资产管控** | 导出打包（带 md5）、软删 7 天冷静期、到期自动清理 |

![项目视图](docs/shot-project.png)

## 快速开始

> 需要 Node.js **22.13+**。**不需要 `npm install`**——它没有第三方依赖。

```bash
git clone <this-repo> && cd <repo>
node seed.mjs      # 可选：灌一份虚构案例「白露」，先看效果
node server.mjs    # 启动
```

打开 <http://127.0.0.1:5180>

也可以用 `npm start` / `npm run seed`。Windows 双击 `start.cmd`，macOS/Linux 用 `bash start.sh`。

### 走一遍完整流程

1. 填一个 API Key（随便填也能先把流程走完，成书不依赖它）
2. 点「白露」→ 看它的三个文件
3. 填审稿人姓名 → 点「通过审稿 → 自动成书」
4. 看它生成 `data/clients/2026-12-bailu/book/manifest.json`，事件里多一条记录

## 转写（可选依赖）

三种用法，按机器选：

| 方式 | 需要装什么 | 适合谁 |
|---|---|---|
| **A 本机 whisper** | Python 3.10+、`pip install faster-whisper`、ffmpeg | 数据不出门；有显卡更好 |
| **B 手动放文件** | 什么都不装 | 只想跑流程：把 `transcript.txt` 放进客户目录 |
| **C 云 API** | 未内置，接口已留 | 以后接讯飞/阿里/OpenAI |

A 的配置写进 `data/config.json`（也可用环境变量 `ASR_PYTHON` / `FFMPEG`）：

```json
{
  "asr": { "python": "D:\\Python311\\python.exe", "ffmpeg": "ffmpeg", "model": "medium" }
}
```

找不到就自动降级成 B，页面右上角会显示「转写：不可用」，**不会报错卡住**。
`medium` 约 1.5GB、占 2GB 内存；小机器用 `small`（快，但中文可能出繁体）。

## 命令行

```bash
node build-book.mjs --project 2026-12-bailu --dry
node build-book.mjs --project 2026-12-bailu --format a4-hardcover --template family-oral-history
```

换客户只换参数，不改代码。

## 架构

```
访谈（另装） → 结项 → 转写 → 写稿 → 待审 ──人点通过──▶ 自动成书 → 入库
                                        └─ 人退回 ──▶ 改稿
```

**状态机**：`interview → closed → draft → pending_review → approved → building → delivered → archived`

关键一条：**`pending_review → approved` 只有人能做**。接口层直接拒绝 `system` 身份（返回 403）。
「不越底线」不是靠模型自觉，是靠状态机不让它往下走。

## 数据与隐私

```
data/
  app.db             SQLite（客户/文件/事件/审稿记录）
  config.json        API Key 与口令（已在 .gitignore）
  clients/<客户>/    转写、事实卡、成书
  exports/           导出包
```

- 默认只监听 `127.0.0.1`，同局域网也打不开
- 要给同事用，在页面设口令；之后局域网请求必须带 `X-Pass` 头
- Key 只写本地文件，代码不打印、不上报
- 删除有 7 天冷静期，到期自动清理，全程留审计

## 常见问题

**Q：为什么不用数据库服务？**
A：单机场景，SQLite 够用，还省掉一整层安装。`node:sqlite` 是 Node 自带的。

**Q：能不能多人用？**
A：现在是单机版。要多账号就把口令换成账号表，接口不用动。

**Q：成书能直接出 Word/PDF 吗？**
A：这一版只出结构清单；排版接口按 `book_formats` 接，是下一个版本的事。

**Q：转写慢/占内存？**
A：换 `small` 模型，或先用 B 方式手动放文本。

## Roadmap

- [ ] 接真实排版（docx / PDF，开本与装订参数化）
- [ ] 转写接云 API（可选）
- [ ] 多用户与权限
- [ ] 成书前置检查（字数/章节/事实对照）

## 许可

MIT，见 [LICENSE](LICENSE)。可商用、可改、可再发布，保留版权声明即可。
