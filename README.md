# 舒尔特训练

基于 fnOS App Template（Vue 3 + Nitro）的舒尔特注意力训练游戏，支持两种互不干扰的运行方式：

- fnOS `.fpk`：复用飞牛统一网关账号和 Unix Socket。
- Docker：使用独立本地账号、Cookie 会话和持久化 SQLite。

两种模式共享游戏功能和界面，但不共享登录会话、账号数据库或授权逻辑。

[查看 1.1.1 更新内容和升级提示](CHANGELOG.md#111)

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
SCHULTE_VERSION=1.1.1
SCHULTE_PORT=3333
DATA_HOST_PATH=/mnt/nas/schulte-data
```

默认 Docker 镜像为 `timorm/fnos-app-schulte`。如需使用镜像代理或自定义镜像，可在 `.env` 中设置 `DOCKERHUB_IMAGE`。

账号管理、忘记密码、备份、升级和回滚见 [Docker 部署文档](docs/DOCKER_DEPLOYMENT.md)。

## 功能概览

- 1-600 关经典渐进训练，包含方格、蜂巢、圆盘、波浪、扇形、椭圆轨道等 13 种布局。
- 第 101 关开始限时，首次进入时可在同一棋盘先找 1 到 5，热身不计成绩。限时内通关获得一星，用时不超过时限的 85% 得二星、60% 得三星。
- 第 200 关起加入字母干扰，501 关起定时重排未完成的数字和干扰项。支持重新排版和分享同一棋盘，「继续训练」会从最近一次通关处接着练。
- 实时计时、失误提示、触觉反馈、通关动画和本机离线记录。
- 在「设置 → 音效」中试听清脆、木质、极简三种主题，调节音量，单独开关连击和音与最后 3 秒提示。默认使用清脆主题，音量为 75%。
- 自定义关卡支持 13 种布局或手绘路径，可调数字数量、干扰、限时和重排间隔。分享时会先向当前实例登记配置，名称仅保存在本机。清理应用内成绩缓存会保留关卡库，清除浏览器存储仍会丢失未分享的配置。
- 追踪挑战共 500 关，先观察移动的目标，再按顺序点选翻面的卡片。第 401 关起还有总限时。
- 个人评价按经典通关、星级、自定义和追踪通关计算。家庭总榜仅统计经典关卡，自定义和追踪各自分榜。本机训练记录按账号保存，断网完成的有效对局会在联网后自动补传。
- 在「我的 → 反馈与进度」可提交问题、上传截图或 PDF、查看维护者回复并验证修复结果。反馈对当前应用安装的用户可见。
- Docker 本地账号支持管理员新增、重置和删除普通账号，入口位于 `设置 → 账号管理`。
- fnOS 与 Docker 保持相同游戏 UI，仅认证方式不同。

## 界面截图

| 首页关卡 | 开始遮罩 | 方格对局 | 通关结算 |
| --- | --- | --- | --- |
| <img src="snapshots/home.png" width="200" alt="首页关卡列表" /> | <img src="snapshots/ready.png" width="200" alt="开始遮罩" /> | <img src="snapshots/game-grid.png" width="200" alt="方格对局" /> | <img src="snapshots/win.png" width="200" alt="通关结算" /> |

## fnOS 安装与测试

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
npm run build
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

## 应用预览

以下为 1.0.10 上架时的历史海报，电脑、手机、平板各 5 张。

![应用海报](store-posters/platform-v3/pc/03-layout.png)

[查看全部三端海报](docs/SCREENSHOTS.md)
