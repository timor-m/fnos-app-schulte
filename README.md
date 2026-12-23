# 舒尔特训练

在家里的飞牛 NAS 或 Docker 上练习注意力。你可以从九宫格开始，按顺序找出数字，也可以追踪移动的目标，或画一条路径给家人出题。

[查看更新日志](CHANGELOG.md) · [电脑、手机和平板海报](docs/SCREENSHOTS.md) · [飞牛安装包](https://github.com/timor-m/fnos-app-schulte/releases/latest) · [Docker 部署](docs/DOCKER_DEPLOYMENT.md)

[![手机端的经典训练、追踪挑战、手绘关卡、家庭排行榜和个人评价](snapshots/overview.jpg)](docs/SCREENSHOTS.md)

## 三种玩法

| 玩法 | 怎么玩 |
| --- | --- |
| [经典训练](snapshots/pc/01-home.png) | 从九宫格逐步挑战 600 关，涵盖 13 种布局。第 101 关起限时，第 200 关起加入字母干扰，第 501 关起未完成的数字会定时重排。 |
| [追踪挑战](snapshots/pc/02-track.png) | 观察移动的数字，记住它们的位置，翻面后按顺序点选。共 500 关，第 401 关起增加整局倒计时。 |
| [自定义关卡](snapshots/pc/03-heart.png) | 选择内置布局或手绘路径，设置数字数量、干扰项、限时和重排间隔。关卡可以直接分享给家人，也可以保存到本机关卡库再编辑。 |

| 追踪挑战 · 从观察到选牌 | 自定义关卡 · 从手绘到棋盘 |
| --- | --- |
| [![追踪挑战的观察和选牌阶段](snapshots/pc/02-track.png)](snapshots/pc/02-track.png) | [![手绘爱心路径和生成的数字棋盘](snapshots/pc/03-heart.png)](snapshots/pc/03-heart.png) |

海报中的家庭成员、排名和训练成绩均为演示数据。点击图片可查看大图。

## 成绩与设置

- [家庭排行榜](snapshots/tablet/04-rank.png)的总榜统计经典训练成绩，自定义关卡和追踪挑战各有分榜。[个人评价](snapshots/tablet/05-profile.png)汇总三种玩法的积分，显示当前称号和升级进度。
- 训练记录按账号保存。点击「继续训练」可接着上次的进度练习，离线完成的有效成绩会在联网后自动补传。
- 在[音效设置](snapshots/extras/mobile/08-sound.png)中可试听清脆、木质、极简三种音色，调节音量，单独开关连击和音与最后 3 秒提示。
- 在「我的 → 反馈与进度」可提交问题、上传截图或 PDF、查看回复和验证修复。反馈对当前应用实例的用户可见。服务启动时会请求一条反馈记录以登记安装，失败不影响启动。

## 选择部署方式

飞牛安装包使用飞牛账号登录。Docker 使用独立的本地账号和 SQLite 数据库，管理员可在「设置 → 账号管理」中新增、重置或删除普通账号。两种部署方式的玩法相同，账号和登录状态相互独立。

## Docker 快速开始

需要 Docker Engine 24+ 和 Compose v2：

```bash
docker compose pull
docker compose up -d
docker compose ps
```

访问 `http://服务器地址:3333/`。默认管理员为 `admin/admin`，首次登录后必须修改密码。账号和训练数据保存在 `schulte-data` 卷中。

指定主机目录：

```dotenv
SCHULTE_VERSION=latest
SCHULTE_PORT=3333
DATA_HOST_PATH=/mnt/nas/schulte-data
```

默认 Docker 镜像为 `timorm/fnos-app-schulte`。如需使用镜像代理或自定义镜像，可在 `.env` 中设置 `DOCKERHUB_IMAGE`。

账号管理、忘记密码、备份、升级和回滚见 [Docker 部署文档](docs/DOCKER_DEPLOYMENT.md)。

## fnOS 安装与测试

从 [GitHub Releases](https://github.com/timor-m/fnos-app-schulte/releases/latest) 下载签名的 `.fpk` 文件，在飞牛应用中心选择「手动安装」。开发时可用以下命令构建免签测试包。

```bash
npm ci
npm run pack:fpk:dev
```

本地免签测试产物位于 `dist/fnos-app-schulte-<version>-dev.fpk`，可从 fnOS 应用中心手动安装，或执行：

```bash
appcenter-cli install-fpk fnos-app-schulte-<version>-dev.fpk
appcenter-cli start-fpk fnos-app-schulte
appcenter-cli list
```

fnOS 版本由网关提供登录态，不启用 Docker 本地账号页面。发布前请验证安装、升级、卸载数据策略，以及普通用户和管理员访问边界。

## 本地开发

环境要求：Node.js 22、npm；打包需要 `fnpack 1.3.3`。

```bash
npm ci
npm run dev
```

访问 `http://127.0.0.1:3333/app/fnos-app-schulte/`。更换端口：`APP_PORT=3340 WEB_PORT=3341 npm run dev`。

## 构建与验证

```bash
npm test
npm run test:packaging
npm run pack:fpk:dev
npm run test:smoke
GATEWAY_PREFIX=/ npm run build:web
docker compose config
git diff --check
```

元数据和网关前缀集中在 `template.config.json`，版本号以 `package.json` 为准。GitHub Actions 会并行构建 FPK 和 Docker，并在 Release 阶段统一发布。

## 目录与文档

```text
packages/ui/              Vue 前端与游戏逻辑
packages/server/          Nitro API、认证与数据服务
packages/assets/          fnOS 图标资源
scripts/                  开发、构建、打包和校验脚本
docs/                     部署、开发和设计文档
snapshots/                电脑、手机和平板预览图
store-posters/            商店海报、生成脚本、压缩包和历史存档
dist/                     FPK 发布产物
```

- [Docker 部署、账号和忘记密码](docs/DOCKER_DEPLOYMENT.md)
- [fnOS 开发与发布清单](docs/FNOS_DEVELOPMENT.md)
- [训练设计说明](docs/SCHULTE-DESIGN.md)
- [飞牛应用开发者平台](https://developer.fnnas.com/docs/guide/)

## 交流群

使用问题、功能建议和玩法反馈可以在 QQ 群讨论：1016244594。

<img src="packages/ui/src/assets/qq-group-qr.jpg" alt="FN舒尔特训练 QQ 交流群二维码" width="260">

本地免签与 GitHub Actions 正式签名的命令、产物命名及 Secrets 配置见 [FPK 签名说明](docs/FPK_SIGNING.md)。
