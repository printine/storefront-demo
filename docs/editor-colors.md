# 商城公共色板

管理员在 `/admin/settings` 的 **Editor colors** 模块维护共享色板，页面为 `/admin/settings/editor-colors`。支持颜色选择器、HEX、可选名称、增删、上下排序和保存；最多 64 个不重复颜色，接受 `#RGB` / `#RRGGBB`，保存为大写六位 HEX。初始为空，不自动添加默认颜色；空色板保留编辑器自定义颜色选择器。

## 后台接口与存储

`GET /api/admin/settings/editor-colors` 要求有效后台会话，staff 可读。

`PUT /api/admin/settings/editor-colors` 要求 owner/admin、现有同源 mutation 校验及 `x-printine-request: 1`。请求和返回格式：

```json
{"version":1,"colors":[{"name":"Forest green","hex":"#234D3C"}]}
```

首次读取 version=0。每次保存递增版本；提交旧版本返回 409，页面保留当前草稿，管理员可选择 **Discard & reload**。保存使用同步事务，在 Node SQLite 和 Durable Object 中均保持版本检查与写入原子性。

配置保存在现有 `catalog_meta` 的 `editor_colors_v1` JSON 记录中，无新表或迁移，不与 Printine 连接记录、Key、App/environment 或 Gateway 素材权限绑定。owner/admin 可发布，staff 不能写。

## 编辑器读取接口

`GET /api/v1/editor/colors` 是商城自己提供的公开只读配置接口，无查询参数，响应：

```json
{"success":true,"data":["#234D3C","#C65038","#F4EBDD"]}
```

顺序与后台一致，仅暴露 HEX；不包含后台名称、版本或管理员信息。空色板返回 `data: []`。返回 `Cache-Control: no-store`，新打开编辑器读取最新保存内容。存储读取异常返回 503 及安全错误消息，不能把读取失败伪装成空色板。HEAD 返回 405。

这是不敏感的店铺公开配置，允许匿名读取，不需要顾客草稿、App Key、`assets:read` 或上游连接。字体、图形和插画代理仍保留原有权限/所有权检查，见 [公共素材代理](pod-editor-assets-proxy.md)。不添加旧 `/api/v1/settings/editor` 路径。

## SDK 接入与发布状态

宿主 `editorLibraryAdapters` 提供 `colors.list: () => Promise<string[]>`，调用上述接口，错误同时交给宿主提示并拒绝 Promise。契约对应 SDK 维护者修复源码提交 `cc7d30d5f7e8ef0334bb010a788f0944b0773477`，不修改 SDK 安装文件。

商城依赖已固定为 npm 正式包 `@printine/pod-editor 0.1.13`，pnpm 锁文件记录真实注册表版本和完整性摘要，移除了旧本地链接。宿主使用 SDK 自带的 `DesignerLibraryAdapters` 类型，无补丁、类型扩展或临时包路径。

已使用正式发布的 `0.1.13` 在隔离环境复验：后台保存三色后，实际 SDK Background → Swatches 按相同顺序显示三个颜色，选择预设色能更新当前颜色和画布。初始化不再调用旧 `/api/v1/settings/editor`。

## 验证

- 全部 258 项测试通过：角色/会话/CSRF、HEX/重复/数量限制、版本冲突、事务、匿名读取、无 Gateway 连接、空色板和错误处理。
- 隔离数据浏览器验证新增、排序、保存及编辑器接口；390px 手机布局无横向溢出。
- 冻结锁文件全新安装后 Cloudflare 构建成功，使用注册表正式包 0.1.13；没有操作真实顾客数据、订单或线上色板。

```sh
node --test tests/editor-colors.test.mjs tests/editor-assets-client.test.mjs
node scripts/preview-editor-colors.mjs
# 使用已安装的正式 SDK，额外验证 /sdk。
EDITOR_QA_SDK_ROOT=node_modules/@printine/pod-editor node scripts/preview-editor-colors.mjs
```

预览脚本复用实际组件和 API，使用内存 SQLite 与合成 owner 会话，只监听 loopback。色板链路验证真实颜色回调，其他公共素材目录在该专用色板 fixture 中为空；素材链路有独立的验收脚本。
