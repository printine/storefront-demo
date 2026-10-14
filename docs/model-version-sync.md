# 商城 Model 版本与图库同步

适用于 `source_kind=model` / Full Custom 商品。商品绑定的 `source_version` 是编辑与生产模板版本；图库读取最新公开发布的展示内容，两个版本可以不同。

## 旧版本继续使用

Mockup 更新上架不使已导入商品失效。商品列表、详情、重新发布与生产信息读取保留绑定版本：当前目录读取用于确认 Model 仍公开可用；目录版本不同则通过 `manifest?version={sourceVersion}` 读取真实历史快照，校验 Model ID、版本及原规格映射。缺失、错误快照、断开连接、错误环境或撤回模型仍不允许继续使用，不把 latest 内容冒充旧版。

编辑器直接使用指定版本的 manifest、素材和渲染信息。商城升级后，新设计使用新的商品绑定版本；已保存和正在编辑的草稿通过拥有者校验继续读取草稿的 `model_version`。模型 ID、App/environment、规格映射、印刷面和草稿 revision 仍校验，不自动跨版本复制或改变设计几何。

旧购物车设计仍保留模型版本，checkout 冻结其原始设计、版本、SKU 与下单时商城价格；升级不改写历史订单或履约任务。已绑定 App/environment 切换及换成另一个 Model 的情况不属于无损版本升级，原来的身份保护继续有效。

## 图库自动同步

Model 商品图库在页面读取时获取最新公开目录的图片/视频，不改商品的模板绑定。媒体 URL 带独立的 `version`，图片/视频代理按该版本读取已发布的快照，避免列表加载后再次发布时文件混到另一个版本。商家上传、排序、隐藏偏好继续保留；旧偏好 ID 留存，新图片自然追加。

不需要按更新上架事件批量修改店铺数据。展示内容在下一次读取时自动同步；上游短时目录缓存仍可能造成短暂延迟。图片和详情请求只校验当前商品，不重新检查全部远端商品。

Easy Customize / Ready-to-buy 的 Design Product 仍固定已批准 revision，本次没有把其他 revision 的设计图库自动混入旧工作。

## 无损升级

Admin 商品的 Print-on-Demand 卡片显示当前模板版本、最新发布版本，提供 **Check for updates** 和 **Upgrade to vN**。

- `GET /api/admin/products/{id}/model-version`：读取升级计划，需后台会话。
- `POST /api/admin/products/{id}/model-version`：owner/admin + 同源 mutation 校验。提交计划的 `currentVersion`、`latestVersion` 和 `fingerprint`。
- 保存之前重新读取两版快照，检查计划、App/environment 和变体绑定是否变化；事务内再次检查绑定。过期计划或并发绑定修改返回 409。
- 保留已有变体数据库 ID、商城 SKU、售价、划线价、显示名称、状态和顺序；保留商品标题、描述、属性、上传图片、隐藏/排序、SEO、分类及收藏集合。并发的商家价格/标题编辑也不覆盖。
- 新增的源规格以新店铺 SKU、未定价草稿加入，原来的已定价规格继续出售。商家定价并激活后，新规格才可出售。
- 新版移除已有规格或改变原规格映射时，阻止自动升级并解释原因；旧版继续可用，需单独迁移方案。
- 印刷区域改变时在确认窗口提示。确认升级只改变后续新设计的模板；原草稿和订单版本保持原样。
- 无新表、无迁移，不修改 SDK 或 Gateway/Mockup 的契约。

## 验证

使用内存 SQLite、合成 App 和顾客，验证旧 v2 / 最新 v3 商品可见、编辑器/生产信息固定 v2、图库跟随 v3，以及升级后的价格/SKU、上传和偏好、历史草稿/订单保持原样。还覆盖新增/删除/映射变化、非法快照、撤回、旧草稿保存、旧购物车、版本素材、并发编辑、权限/CSRF及事务失败回滚。

```sh
node --test tests/*.test.mjs
pnpm typecheck
node scripts/preview-model-versions.mjs
```

浏览器 QA 使用真实升级组件、API 和正式 SDK。可以升级内存商品、查看原草稿/订单仍为 v2、价格/SKU 保留，并在 SDK 打开原设计。只监听 loopback，无真实 Key 或客户操作，停止时释放临时文件和数据库。
