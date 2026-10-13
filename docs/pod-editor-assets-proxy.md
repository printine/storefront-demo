# POD 编辑器公共素材代理 V1

本店铺只实现标准同源 `GET /api/v1/editor/*` 只读代理，复用服务端 `printineRequest` 和现有加密 App Key 连接记录。运行时为浏览器 SDK → 店铺代理 → 固定 Printine Gateway → 公共素材服务。

标准依据为 Developer Center 的 [POD SDK 服务端 API 转发指南](../../printine-developer-center/docs/POD_SDK_API_PROXY.md)、[素材契约](../../printine-developer-center/docs/EDITOR_ASSETS.md) 和 [OpenAPI](../../printine-developer-center/apps/developer/public/openapi.json)。不新增旧路径别名、重定向或匿名素材服务回退，不更改 SDK 安装文件。

## 配置与授权

店铺复用 `PRINTINE_API_BASE_URL`、`PRINTINE_CREDENTIAL_ENCRYPTION_KEY` 和 Admin → Settings → Printine 中已有的加密 Key 存储。新增的 `STORE_PUBLIC_ORIGIN` 是部署者配置的店铺准确 origin，正式使用 HTTPS，本地允许 loopback HTTP；生成文件链接不采用 Host 或转发头。`.env.example` 给出 `http://localhost:3020`，`wrangler.jsonc` 为 demo 配置 `https://demo.printine.dev`，这些配置本轮未部署。

每次读取要求：

- 现有顾客登录或游客编辑会话实际拥有当前已发布 Full Custom 商品的草稿，商品、SKU、冻结 Model/version、App/environment 仍匹配。仅伪造一个格式合法的游客 Cookie 不足以访问。
- 当前服务端连接明确包含 `assets:read`。`models:read` 和 `designs:read` 不能替代；客户端不选择 App、Workspace 或环境。
- 每分钟每编辑身份最多 30 个列表请求、240 个文件请求，店铺最多 180/900 个；同时在读最多 12 个/身份、24 个/店铺。正常网格/字体预览突发请求会短时排队，待处理上限为 64 个/身份、128 个/店铺，最多等待 15 秒；超限才返回 429。完成、异常和取消释放占用，取消的排队请求不访问上游。限流状态保存在当前运行实例的数据库作用域内，不是跨副本的全平台计费限额；Gateway 自身的 App 限流继续有效。

缺权限时管理页明确显示素材不可用，提示在 Developer Center Rotate 时勾选 POD editor assets，再更新店铺 Key。每 App/environment 最多一把 active Key，轮换立即撤销旧 Key。本轮不轮换、不加权、不配置平台内部服务 Secrets。

## 允许的接口

| 标准路径 | 行为 |
| --- | --- |
| `/api/v1/editor/fonts` | 默认完整字体家族/变体；显式 page/limit 时分页 |
| `/api/v1/editor/shapes` | SVG 图形，默认分页 |
| `/api/v1/editor/clipart-categories` | 默认完整分类及嵌套 active 插画 |
| `/api/v1/editor/cliparts` | 独立插画，允许 category_id 筛选 |
| `/api/v1/editor/fonts/{family}/variants/{variant}/file/{filename}` | 字体二进制 |
| `/api/v1/editor/{shapes,cliparts}/{id}/{file,thumbnail}/{filename}` | 图形/插画二进制 |
| `/api/v1/editor/clipart-categories/{id}/thumbnail/{filename}` | 分类缩略图 |

只支持 GET，HEAD 和其他方法不读取上游。列表允许 search、page、limit，cliparts 另允许 category_id；文件只允许唯一的 `v=<64 lowercase hex>`。拒绝未知/重复参数、超范围分页、路径穿越、编码分隔符、任意 URL、非目录资源及调用者身份伪造。浏览器 Authorization 和 `x-printine-*` 身份/服务头被拒绝；Cookie 只供本地会话校验，未转发。

成功响应仍为 `success/data`，保留 `pagination.total_pages`、tag 对象、nullable thumbnail 和分类嵌套 cliparts。字体和分类不强制追加分页。仅在声明的 URL 字段中将经过白名单验证的固定 Gateway origin 映射为配置的店铺 origin，保留路径、真实后缀及 v，不拼 R2 key。

二进制直接流式读取，保留原始字节和实际 MIME，返回 `private, no-store`、`nosniff` 及限制 SVG 文档执行的 CSP。不转 Base64、不整文件缓冲、不复制上游 Cookie/凭证/内部身份头，也不跟随重定向。声明和实际流均限制 25 MiB，取消时终止读取。列表 JSON 有 16 MiB 上限，超限明确返回错误，不截断为成功空目录。

TTC 的元数据可能仍为 format=ttf；URL 必须保留 `.ttc`，响应为 `font/collection`。字体传输成功不等于所有浏览器能直接加载 TTC。本轮真实浏览器 FontFace 检查使用 TTF，TTC 检查为精确传输/MIME。

错 v、资源停用或替换返回上游 404，没有旧文件缓存兜底。上游 401/403/503 保留状态及安全错误 code/清理后的 request_id，消息改为配置指引，不输出原始错误文本、凭据或堆栈。

## 原生 SDK 接入及发布阻碍

实际安装版本为 `@printine/designer 0.1.12`。`FullCustomDesigner` 使用它正式的 `adapters.library.fonts.list`、`shapes.list`、`clipart.listCategories`，由 `lib/editor-assets-client.ts` 直接调用上述三个标准目录，随后转换为 SDK 视图模型。后端响应格式没有改为 SDK 的 items/pageSize。字体错误会先交给宿主 alert 再抛出，避免 SDK 内部 catch 把权限故障表现为空目录。

`assetBaseUrl` 设置为当前店铺 origin，阻止默认访问旧 Asset Center。现有顾客私有图片 adapters、Model 和 Easy Customize 固定 revision 代理继续使用各自的访问规则，不混入公共库。

**尚未满足统一路径的完整 SDK 发布条件。** 实际浏览器请求记录证明：即使使用上述原生 library adapters，0.1.12 初始化仍自动调用旧色板 `/api/v1/settings/editor`。其正式 props/LibraryAdapters 没有关闭或替换 getColors 的入口。该路径未提供服务，返回 404；无旧设置代理、无新伪造设置服务。商城没有真实公共 preset_colors 配置，宿主明确提示使用自定义颜色选择器。需要 SDK 维护者修改发行源码、提供正式的颜色能力/控制并更新安装包后，再核对是否消除该默认旧调用；不能以加载幕遮挡、patch node_modules、全局 fetch 拦截或兼容路由解决。

本轮不会宣称仅替换域名即可统一全部 SDK 请求，也不会在此阻碍未解决时部署。短时令牌、浏览器直接 Gateway、私有开发者库、iframe 跨域会话不是已支持能力。

公共 PNG/JPEG/WebP 位图插画（与现有私有图片契约相同）在 Full Custom 保存时，通过同一服务端 App Key 读取允许的 clipart 文件/v，复用顾客原有私有原图存储、配额和所有权检查，重写为本店铺 private image ID。矢量对象保持原有 path/transform，不栅格化。GIF 读取可流式代理，但不因此扩大现有原图格式契约；无法归档的文件引用在保存时明确报错。这里的私有原图持久化不是公开文件代理缓存；本轮没有创建真实订单或验证生产履约/字体工厂渲染。

## 验收记录（2026-10-13）

已在隔离 SQLite、模拟 Gateway/App Key 和本地浏览器验证；未读取或修改真实顾客数据、线上 Key 或权限。

- 标准列表格式、默认完整目录、显式分页、嵌套 URL 映射、后缀/v 保留。
- 二进制在完整内容到达前可读取；精确字节、MIME/TTC、25 MiB 声明/实际限制及取消释放。
- 有效顾客/游客编辑上下文；伪造 Cookie、不同 App/environment、下架商品、Host/origin 欺骗、恶意 URL/路径/query/头及无 scope 被拒绝。
- 上游 401/403/503/404、清理的 request_id/error code、连接变更、限流及错误不转为空目录。
- 新路径位图插画保存为拥有者的原图，保留实际字节与矢量几何。
- 浏览器真实 FontFace 加载 TTF、Fabric 读取 SVG/插画、PNG 画布导出通过；本地 TTC 2,369,592 字节、font/collection 传输通过。该系统测试字体仅本地使用，不打包或发布。
- 实际 SDK 图形目录成功走标准路径；请求记录同时明确包含上文未消除的旧色板请求。

可复现检查：

```sh
node --test tests/editor-assets.test.mjs tests/editor-assets-client.test.mjs
pnpm typecheck
node scripts/preview-editor-assets.mjs
```

浏览器 fixture 启动后打印临时 loopback 地址，提供 Run FontFace and canvas checks、Open actual SDK 和 Request report。只生成内存合成草稿，不创建订单。默认使用 macOS 内置 Arial/Helvetica；其他环境提供 `EDITOR_QA_FONT_PATH` 与 `EDITOR_QA_TTC_PATH` 指向合法本地测试字体。停止进程会释放内存 DB 并删除临时浏览器构建。

这些结果不是携带合法线上 assets:read Key 的生产正向联调。SDK 前置条件通过后，仍须确认店铺 Key 权限，在只读目录/文件及实际编辑页面复验，再按授权发布；不为验收自动轮换 Key 或创建真实订单。


依赖现状存在先前遗留的不一致：package.json 声明 `@printine/designer: ^0.1.12`，pnpm-lock.yaml 的当前 importer 却仍为 `link:../printine-designer`（该本地源码 package.version 为 0.1.6），而实际 node_modules 是普通目录中的 0.1.12，不是这个 link。不能把旧锁文件条目当作已验证的 0.1.12 固定源码构建/发布机制，也不能声称全新 frozen-lockfile 安装可复现。本轮未改变 package.json、锁文件或 SDK 安装目录；等待维护者给出正式修正版及正规依赖更新后，再修复依赖一致性并验收。当前构建验证使用隔离源码副本和已安装依赖。
