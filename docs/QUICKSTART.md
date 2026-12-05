# 快速开始

从零到看到自己账号的数据，大概十分钟。

## 1. 装 Node.js

去 https://nodejs.org 下载 **LTS 版本**，一路下一步。装完在终端执行：

```bash
node -v
npm -v
```

有版本号就对了（需要 Node 18+）。

## 2. 装抖音开放平台 CLI

工作台本身不含数据接口，它调用的是官方 CLI。

**Windows**（PowerShell，无需管理员权限）：

```powershell
$installer = Join-Path $env:TEMP "douyin-open-cli-install.ps1"
Invoke-WebRequest -UseBasicParsing "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.ps1" -OutFile $installer
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer -AddToPath
```

**macOS / Linux**：

```sh
tmp_dir="$(mktemp -d)"
curl --fail --location --proto '=https' --proto-redir '=https' \
  'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.sh' \
  --output "$tmp_dir/install.sh" && sh "$tmp_dir/install.sh"
```

装完**重新开一个终端窗口**，执行：

```bash
douyin-open-cli --version
```

能出版本号就成功了。

## 3. 启动工作台

```bash
npm install
npm run dev
```

打开 http://127.0.0.1:5173 。

或者直接双击 `启动.bat`（Windows）/ 执行 `bash 启动.command`（macOS / Linux），脚本会自动装依赖并拉起前后端。

仓库自带预构建 `dist/`，所以只跑后端也可以：

```bash
npm start
# 打开 http://127.0.0.1:8787
```

## 4. 扫码授权

进「设置 → 授权」，点扫码登录，用手机抖音扫一下确认。

授权成功后，概览页的粉丝数、获赞、作品数会自动出来。

> 如果 CLI 装在非默认路径，去「设置 → CLI 路径」填完整的可执行文件路径。填本地文件时会先检查文件是否存在、是否为空，避免点运行时才发现路径不对。

## 5. 跑一次评论采集

1. 打开「评论采集」
2. 在视频 ID 框里粘贴一批抖音视频链接（支持长链接，会自动解析出 ID；无法识别的片段会单独提示）
3. 配置页数、是否抓楼中楼、增量模式
4. 点开始，等任务跑完
5. 结果区可以按「仅有文字 / 纯表情符号 / 疑似引流 / 问句」筛选，也可以按点赞/时间排序
6. 点导出 CSV，Excel 打开不乱码

每条评论都会带数据标记（纯表情、纯符号、已截断、疑似引流等）。标记只做标注，不删原始数据。

## 常见问题

**Q：`--count is outside the allowed range`**

CLI 对不同命令有硬上限，`history.*` 是 1-30，`user.*` / `search.*` 是 1-20。工作台会自动收敛并在响应里回 `meta.countApplied`，手动调 CLI 时注意别超。

**Q：作品列表是空的，但账号明明有几十个作品**

`video.list` 打的是 `doubao/video/publish_list`，只返回通过开放平台发布的视频，不是账号的全部作品。这不是限流，是接口本身的口径。要看粉丝/作品总数，用「个人数据」页（读 `AwemeCount`）。

**Q：端口被占用**

后端默认 8787，前端 5173。可以在 `vite.config.ts` 和 `server/index.js` 里改。

**Q：数据存在哪**

`data/store.json`（快照与配置）和 `data/harvest.json`（采集库）。这个目录不会进 Git。想备份直接复制整个 `data/`。

**Q：`只看新评论` 一直是全部**

`isNew` 表示「最近一轮采集新增」，每轮开始会清掉上一轮的标记。所以跑完一轮后，新评论数会收敛到这一轮真正新增的条数，而不是历史全量。

**Q：跑采集时触发平台风控**

工作台故意用串行而不是并发来派生 CLI 进程，并且遇到同页重复会主动停。如果仍然被拦，等一分钟再试，别连续点开始。
