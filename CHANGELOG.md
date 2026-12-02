# Changelog

本项目遵循语义化版本。

## Unreleased

## 1.0.10

### Changed

- Docker 账号安全弹窗改为紧凑用户列表，按用户名、角色和操作分列显示，将退出登录移到当前账号右侧。
- 优化小屏上的输入框、按钮和列表排版，保留首次改密提示和账号管理权限。
- 升级 fnpack 至 1.3.3，支持本地免签测试与 GitHub Actions 开发者证书签名发布，安装包提供 SHA-256 校验。

## 1.0.9

### Fixed

- 修复 Docker 管理员账号较多时，账号管理弹窗底部的「退出登录」按钮难以触达的问题。

## 1.0.8

### Added

- 「我的」新增「反馈与进度」，可直接提交反馈、附上截图或 PDF，并在同一入口查看处理进度、回复和验证修复结果。
- 首次进入第 101 关时，可先在正式棋盘上不限时找出 1 到 5。热身不计成绩，也可跳过。

### Changed

- 调整花瓣等密集棋盘的字号和目标间距，方便在手机上辨认和点按相邻数字。
- 选关卡片分行展示数字和干扰项数量，窄屏下也能完整显示限时图标。
- 限时关按本关时限评星，用时不超过时限的 60% 得三星、85% 得两星，其余通关得一星。历史最佳同步换算，结算时显示距离下一星还需快多少秒。

### Fixed

- 首页和「我的」现在都从最近通关处续练，跳关后也能找到下一道可练关卡，布局解锁提示只在完成对应前置关后出现。
- 本机成绩按账号保存，离线通关后可在联网时补传，重复同步同一局只计一次。

## 1.0.7

- Keep home hero statistics readable on narrow screens by allowing metric groups to wrap without splitting their values.
- Reorganize README deployment, development, verification, and documentation entry points.
- Keep the Docker image name aligned with the existing repository and fnOS package identity.
- Fix Release metadata generation to read the GitHub ref and optional Docker image variable reliably.

## 1.0.6

### Added

- 新增 Canvas 点按特效层：点对触发扩散光环、火花和飘起的数字，点错触发红色碎裂反馈，每 5 连击飘出“连击 xN”；特效层叠加在游戏界面上方且不拦截任何交互，并尊重系统“减弱动态效果”设置。
- 新增集星系统：每关按最佳成绩换算 1-3 星（1.0 秒/格满星、1.8 秒/格两星），关卡格子右上角显示星级，主页顶部展示总星数（X / 1500），过关弹窗同步展示本关星级；星级由已有成绩实时换算，无需额外存储。
- 关于弹窗新增 QQ 交流群入口，点击即可复制群号；README 增加交流群章节与群二维码。

### Changed

- 游戏音效全面替换为真实素材：点对为简短泡泡音、点错为低沉提示音、限时失败为消极吉他音、过关为胜利号角、解锁新布局时播放专属提示音；限时关最后 5 秒保留滴答提示。
- 关卡格子的星级改为右上角小号绝对定位显示，不再与关卡数字、最快用时和奖牌重叠。
- 限时失败弹窗增加“再点 X 个就成功啦！”鼓励提示，告诉孩子差多少就能过关。

### Fixed

- 修复回头点按已完成数字时毫无反馈的问题，现在同样计为失误并播放错误反馈。

### Removed

- 移除游玩过程中的里程碑文字提示（“好的开始！”等），保持界面专注。
- 移除早期程序化合成的音效文件，统一使用真实音频素材。
## 0.1.0

- Initial open-source template release
- Nitro backend scaffold
- fnOS package generation and `.fpk` packaging
- GitHub Actions CI and Release workflows
