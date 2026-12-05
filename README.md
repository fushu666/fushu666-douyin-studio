# Douyin Studio

> 把抖音开放平台的官方命令行工具，做成一个跑在本机的网页工作台。

[快速开始](#快速开始) · [功能](#功能) · [评论采集与清洗](#评论采集与清洗) · [架构](#架构) · [许可证](#许可证)

---

## 这是什么

抖音开放平台提供了一个官方 CLI（`douyin-open-cli`），能正规拿到**你自己账号**的作品、评论、粉丝、浏览记录等数据。但它是命令行工具：几十个参数，返回原始 JSON，运营人员基本没法直接用。

Douyin Studio 在它上面包了一层本地 Web 界面：

- 46 条命令全部变成点选表单，参数从当前 CLI 的真实 `help` 动态读取，不会写错
- 12 个页面覆盖作品、评论、搜索、投稿、历史、个人数据等场景
- 服务只监听 `127.0.0.1`，数据落在本地 `data/`，不上传任何第三方服务器

它调用的是官方 CLI 的只读能力，权限边界由抖音开放平台控制。

## 它不是什么

先把边界说清楚，省得浪费彼此时间：

- **不是**刷播放、涨粉、养号工具
- **不是**爬虫，不采集他人私密数据，不模拟点击，不破解签名
- **不能**绕过平台风控，也不能拿到官方接口之外的字段
- 需要你用自己的抖音账号扫码授权，数据仅属于你自己的账号

## 功能

| 模块 | 用途 |
| --- | --- |
| 概览 | 授权状态、CLI 环境、粉丝/获赞/作品数、最近作品、快捷入口 |
| 作品管理 | 作品列表与详情、官方口播文稿提取、单作品数据导出 |
| 评论互动 | 拉取自己作品的评论、未回复识别、风险词标记、回复草稿 |
| **评论采集** | 指定一批视频批量抓主评论 + 楼中楼，增量去重、清洗打标、筛选分诊、导出 CSV |
| 投稿工作台 | 视频/封面上传、参数预览、二次确认后发布、本地草稿 |
| 搜索调研 | 视频/图文/用户搜索、按点赞排序、口播稿、选题库、热点简报 |
| 分析中心 | 作品复盘（互动结构/内容类型/趋势）、爆款拆解、可选 AI 建议 |
| 浏览记录 | 观看/直播/评论/搜索四类历史，时段分布与主题词统计 |
| 个人数据 | 账号资料、粉丝、喜欢、收藏、关注、互相关注列表 |
| AI 分身 | 场景开关、人设、音色、自建 Agent 代码包与发布 |
| 命令控制台 | 46 条命令的动态表单，参数实时取自 CLI |
| 设置 | CLI 路径、模型接口（可接自己的 Key）、审计日志、命令目录刷新 |

## 评论采集与清洗

这是项目里最花功夫的部分，解决的是「批量拿对标视频的评论做内容分析」。

**流程**

```
填视频 ID（支持从链接解析，自动校验） → 配置页数/楼中楼/增量模式
→ 串行采集（避免并发派生进程触发启动挂起） → 增量合并去重 → 自动清洗打标
→ 按内容类型筛选/排序/分页 → 分诊（哪些值得回、哪些是低信息） → 导出 CSV
```

**清洗层做了什么**（`server/clean.js`）

| 标记 | 判据 |
| --- | --- |
| 空文本 | 清洗后没有任何有效字符 |
| 纯表情 | 只有 Unicode 表情，不误判成纯符号 |
| 纯符号 | 只有标点/符号，没有文字或数字 |
| 含空表情 | `[玫瑰]` 这类文字表情占位符被单独抽出，不污染词频 |
| 已截断 | 命中平台 500 字截断特征 |
| 疑似引流 | 联系方式、站外引流话术 |
| 问句 | 问号或疑问句式 |

另外还有：HTML 实体解码、零宽字符剔除、点赞数解析（`1.2万` / `3.4w` / `1.1亿` / `1,234`）。

**设计取向**：只标注、不删除。原始数据完整保留，清洗字段单独存。历史数据靠 `CLEAN_VERSION` 自动重洗。

![评论清洗](docs/screenshots/comment-cleaning.png)

![功能模块](docs/screenshots/modules.png)

## 快速开始

### 1. 环境

- Node.js 18+
- 抖音开放平台 CLI（下面有安装命令）
- 一个能扫码授权的抖音账号

### 2. 启动

```bash
npm install
npm run dev
```

打开 http://127.0.0.1:5173 。

也可以直接双击 `启动.bat`（Windows）或执行 `bash 启动.command`（macOS / Linux）——脚本会先装依赖再起服务，并把前后端一起拉起来。

仓库带有预构建的 `dist/`，所以 `npm start` 也能直接跑，不需要先 build。

### 3. 安装官方 CLI

```powershell
# Windows PowerShell（无需管理员权限）
$installer = Join-Path $env:TEMP "douyin-open-cli-install.ps1"
Invoke-WebRequest -UseBasicParsing "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.ps1" -OutFile $installer
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer -AddToPath
```

```sh
# macOS / Linux
tmp_dir="$(mktemp -d)"
curl --fail --location --proto '=https' --proto-redir '=https' \
  'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.sh' \
  --output "$tmp_dir/install.sh" && sh "$tmp_dir/install.sh"
```

装完执行 `douyin-open-cli --version` 确认。如果装在非默认路径，去「设置 → CLI 路径」手动指定。

### 4. 授权

进「设置 → 授权」，点扫码登录，用手机抖音确认。之后概览页就会出数据。

更详细的部署步骤和常见问题见 [docs/QUICKSTART.md](docs/QUICKSTART.md)。

## 架构

```
douyin-studio/
├── server/                 Express 服务
│   ├── index.js            路由与静态托管
│   ├── cli.js              CLI 进程调用、参数文件、Windows spawn 兼容
│   ├── catalog.json        CLI 命令目录（启动时从 help 生成）
│   ├── clean.js            评论清洗层
│   ├── harvest.js          采集引擎、增量合并、查询筛选
│   ├── harvest-routes.js   采集/导出/分诊接口
│   ├── analyze.js          词频与评论分诊
│   └── store.js            本地快照与配置
├── src/                    React + TypeScript 前端（12 个页面）
├── tools/                  命令目录生成等辅助脚本
├── dist/                   预构建产物
└── data/                   运行时生成，不进版本库
```

后端通过 `cmd.exe /d /s /c` + `windowsVerbatimArguments` 处理 Windows 上含空格路径的 spawn；`--data` 的 JSON 走临时文件 `@FILE` 传递，避免命令行长度和引号问题。

## 开发

```bash
npm run dev      # 前后端一起起
npm test         # 50 项测试，覆盖清洗、去重、游标、参数校验等
npm run build    # tsc + vite build
```

测试不需要抖音授权，全部是本地纯函数与边界用例。

## 许可证

MIT © 2026 I6xn。见 [LICENSE](LICENSE)。

本项目依赖抖音开放平台提供的官方 CLI。使用者需自行遵守抖音开放平台的服务条款与数据使用规范；作者不对因使用本工具产生的账号、数据或合规问题负责。
