# dsh-skill-bazaar · 技能市场

DeepSeek Harness（DSH）的侧边栏插件：在侧边栏打开一个**技能市场**，把 CherryIN 与 skills.sh 两个技能源**分开浏览**，列表自动显示中文名称与简介，点一下就把技能装进 `~/.agents/skills` 或你选的项目目录。

English summary is at the [bottom](#english).

## 这个插件做什么

- **侧边栏入口**：与「插件」「定时」等并列的一行图标，点开是 DSH 中栏的原生页面，不是另开的网页。
- **两个源分开，不混合**：顶部 chip 只有各个源，默认打开 CherryIN。切换即换列表，不做聚合排序。
  - CherryIN：`https://skills.cherryin.ai`，读它的公开 JSON 接口，单源约 128 条。
  - skills.sh：`https://www.skills.sh`，读首页榜单与站内搜索接口，逐条抓详情页取简介，单源最多 80 条。
- **中文名称与简介**：非中文条目自动翻译，结果落盘缓存，第二次打开直接命中。翻译走微软 Edge 免密钥接口，失败回退 MyMemory。
- **一键安装**：安装前选择范围——
  - **用户级**：`~/.agents/skills`，本机所有会话可见；
  - **项目级**：所选文件夹下的 `.agents/skills`（文件夹本身叫 `skills` 或已是技能目录时直接装进去，不套娃）。
  - 已装的技能在卡片上标「已安装」，重复安装先弹覆盖确认。
- **技能包展开**：合集类条目带「技能包 · N 个技能」徽章，安装时把包内每个 `SKILL.md` 目录分别写入，而不是只装第一个。
- **源管理**：面板右上角 ⚙ 可增删、启停源，支持四种类型：CherryIN 兼容、skills.sh 兼容、GitHub 仓库（`owner/repo` 的 `skills/` 目录）、自定义 JSON 接口（列表 URL + 字段映射）。

## 安装

在 DSH 里：**插件 → 添加插件**，输入 `halosunqaq/dsh-skill-bazaar` 或本仓库地址，安装后启用；侧边栏即出现「技能市场」。

命令行（`dsh web` 或桌面端口对应的 profile）：

```sh
dsh plugin --profile <profile> add github:halosunqaq/dsh-skill-bazaar
```

要求：DSH `0.2.0` 及以上（`package.json` 的 `engines.dsh` 声明 `>=0.2.0 <0.3.0-0 || >=0.2.3-alpha.0 <0.3.0-0`，已在 `0.2.3-alpha.2` 上验证）。

## 它联网访问哪些地址

| 地址 | 什么时候 | 用途 |
|---|---|---|
| `skills.cherryin.ai` | 打开 CherryIN 源、安装 CherryIN 技能 | 列表、详情、下载 zip |
| `www.skills.sh` | 打开 skills.sh 源、搜索 | 榜单、搜索、详情页简介 |
| `edge.microsoft.com` | 首次遇到非中文条目 | 微软免密钥翻译 |
| `api.mymemory.translated.net` | 微软翻译失败时 | 翻译兜底 |
| `codeload.github.com` | 安装 skills.sh / GitHub 技能 | 下载 tarball（比 `git clone` 稳） |
| `github.com` / `api.github.com` | tarball 失败时回退、GitHub 类型源列目录 | `git clone`、读取仓库内容 |

插件本身**不上报任何数据**，没有遥测；翻译与详情缓存只写在本机。

## 它写哪些文件

| 位置 | 内容 |
|---|---|
| `~/.dsh/skill-bazaar/sources.json` | 源配置 |
| `~/.dsh/skill-bazaar/translations.json` | 翻译缓存 |
| `~/.dsh/skill-bazaar/skills-sh-details.json` | skills.sh 详情缓存 |
| `~/.dsh/skill-bazaar/targets.json` | 最近用过的安装目录 |
| `~/.agents/skills/<技能名>/` | 用户级安装结果 |
| `<所选文件夹>/.agents/skills/<技能名>/` | 项目级安装结果 |
| 系统临时目录 | 安装时解压 zip / tarball 的中转目录，完成后删除 |

安装过程中的复制带 3 次重试（250ms、500ms 递增），用于绕开杀软或文件锁造成的偶发 I/O 错误。仅当 tarball 下载失败时才执行 `git clone`，这是插件里唯一会启动子进程的地方。

## HTTP 路由与权限

所有路由挂在 `api/skill-bazaar/` 下，走 DSH 宿主自己的准入校验：`auth: 'required'`，只有已登录的宿主会话（owner Peer）才能访问，浏览器里随便打开的第三方网页调用会被宿主拒绝；此外还保留一层本机回环限制（非 loopback 直接 403）。插件自身不做账号体系，也没有额外的口令。

| 路由 | 方法 | 说明 |
|---|---|---|
| `sources` | GET / POST / DELETE | 源列表、增改启停、删除 |
| `skills` | GET | 列表（`source`、`q`、`limit`≤300、`refresh`、`package`） |
| `skill` | GET | 单个技能详情 |
| `install` | POST | 安装（`source`、`id`、`force`、`folder`） |
| `targets` | GET | 用户级目录、当前工作区、最近目录 |
| `resolve` | GET | 把所选文件夹解析成实际的 skills 目录 |
| `installed` | GET | 已安装技能扫描结果 |

## 已知限制

- CherryIN 首次加载要翻译约 128 条，约 20~25 秒；之后走缓存秒开。
- skills.sh 单源上限 80 条（每条要抓一次详情页，再多太慢）。
- skills.sh 偶发网络抖动会让该源报错，刷新重试即可，不影响另一个源。
- 项目级技能只对「工作区 = 该文件夹」的会话可见（DSH 按会话工作目录加载 `.agents/skills`）；fork 的会话继承父会话目录，可能看起来不生效。
- 界面文案目前只有中文；插件管理器里的标题与描述中英双语。
- 没有分页，列表按源一次给到上限。

## English

A DSH sidebar plugin that opens a **skill market** page: browse **CherryIN** and **skills.sh as two separate sources** (no merged feed), read Chinese titles and summaries generated automatically by machine translation, and install any skill into `~/.agents/skills` (user level, all sessions) or `<folder>/.agents/skills` (project level) in one click. Collections are expanded so every `SKILL.md` inside is written, and installed skills are marked in the list.

It talks to `skills.cherryin.ai`, `www.skills.sh`, `edge.microsoft.com`, `api.mymemory.translated.net`, `codeload.github.com`, and `github.com` — no telemetry, no account, nothing leaves the machine except those requests. Its HTTP routes live under `api/skill-bazaar/` and reject any non-loopback caller. Caches stay in `~/.dsh/skill-bazaar/`.

Requires DSH `0.2.0+` (verified on `0.2.3-alpha.2`). The UI is in Chinese.

## License

MIT
