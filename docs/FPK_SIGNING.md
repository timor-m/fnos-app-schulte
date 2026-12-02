# fnOS 打包与签名

fnpack 固定使用 **1.3.3**；应用版本由 package.json 管理，当前正式发布目标为 **1.0.10**。

## 本地测试

```bash
npm run pack:fpk:dev
```

生成 `dist/<appName>-<version>-dev.fpk` 和 SHA-256 校验文件，显式使用 `--nosign`，不需要飞牛开发者私钥或证书。两台电脑均可独立测试。内部 `app.tgz` 继续用于打包和校验，不重复上传为发布附件。

## 正式发布

GitHub Actions 的 Release 工作流使用平台签发证书签名。在本仓库 Settings → Secrets and variables → Actions 配置：

| Secret | 内容 |
| --- | --- |
| `FNPACK_PRIVATE_KEY` | 生成 CSR 对应的私钥 PEM 全文，包含 BEGIN/END 行与真实换行 |
| `FNPACK_CERTIFICATE` | 飞牛平台签发的证书 PEM 全文，包含 BEGIN/END 行与真实换行 |

不要填写 CSR、路径或 Base64；私钥必须与证书匹配。凭据仅在签名步骤以受限权限写入 runner 临时目录，退出时删除。签名前检查私钥有效性、证书有效期与公钥匹配。正式入口缺少凭据或签名失败直接终止，不回退免签。

## Actions 签名验证

手动运行 Release 时，`verify_only` 默认勾选：执行测试、构建和真实证书签名，仅上传 FPK 与 SHA-256 作为 Actions 产物，跳过 Docker 和 GitHub Release 发布。不需要为验证升版本，也不会覆盖现有正式 Release。

版本标签 `v*` 仍执行完整正式发布。手动取消 `verify_only` 也会触发正式发布，只在明确需要发布时使用。

确需本地正式签名时，将文件保存在仓库外：

```bash
FNPACK_KEY_PATH=/安全路径/developer.key \
FNPACK_CERT_PATH=/安全路径/developer.crt \
  npm run pack:fpk
```

正式产物为 `dist/<appName>-<version>.fpk` 与 `.fpk.sha256`。普通 CI 使用免签测试包，不读取以上两个 FPK 签名 Secrets。本地验证与工作流静态检查不等于已在远程使用正式证书签名，也不等于飞牛真机安装验收。

## 初次本地验证（2026-12-02）

- 保持应用版本 1.0.9；免签 FPK 为 659,236 字节（约 0.66 MB），SHA-256 与包结构检查通过。
- fnpack 1.3.3 实际免签打包、缺少签名凭据时阻断、工作流 YAML 和 Bash 语法检查通过；当时未触发远程 Actions，正式证书签名尚未验证。
- 消融检查移除重复下载步骤、重复上传的内部 app.tgz，不增加跨仓库管理框架或运行依赖。

## Actions 实际验证（2026-12-02）

- 版本保持 1.0.9；签名验证 [46899229193](https://github.com/timor-m/fnos-app-schulte/actions/runs/46899229193) 与免签 CI [46899229818](https://github.com/timor-m/fnos-app-schulte/actions/runs/46899229818) 均通过。
- Release 使用 `verify_only=true`：prepare、validate、fpk 成功，docker、publish 均跳过。没有创建版本标签、修改既有 Release 或推送 Docker 镜像。
- Actions 已通过私钥有效性、证书有效期及公钥匹配检查，fnpack 1.3.3 正式签名成功。
- 下载签名包后，SHA-256、17 项文件摘要、证书指纹、应用名、版本与平台检查通过；包内包含签名、证书和校验清单。
- 签名包为 **658,195 字节**（约 0.66 MB），较原 v1.0.9 公开包 656,349 字节增加 1,846 字节（约 0.28%），没有大体积依赖或不必要的重复发布附件。
- SHA-256：`df17338485e37ccfbb4de2feb5183aaf6db3f95b7b1eddcaa2f891e48a946055`。
- 验证范围为构建、签名及包结构；尚未进行 fnOS 真机安装或平台上传验收。
- 消融检查：复用原 Release 工作流，仅增加验证开关与发布条件；不新增工作流框架，保留网页和启动入口各自需要的 Logo。
