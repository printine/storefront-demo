# 商品列表分页与筛选接口

`GET /api/store/products` 默认分页；`GET /api/store/cart-products` 传入查询参数后也使用相同的分页与筛选能力。两者均为商城公开只读接口，无需登录。

## 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `page` | `1` | 正整数，最大 `100000`，从 1 开始 |
| `pageSize` | `24` | 正整数，范围 `1–100` |
| `q` | 无 | 最多 120 字符，按标题、slug 或有效 SKU 包含匹配；`%`、`_` 按普通文字处理 |
| `category` | `All` | 分类 ID、slug 或名称；包含有效子孙分类。未知/隐藏分类返回空列表 |
| `collection` | 无 | 集合 ID、slug 或名称；未知/隐藏集合返回空列表 |
| `type` | `all` | `all`、`standard`、`full_custom`、`easy_customize`、`ready_to_buy` |
| `min` | 无 | 最低起售价，USD，最多两位小数，含边界 |
| `max` | 无 | 最高起售价，USD，最多两位小数，含边界 |
| `sort` | `featured` | `featured`、`newest`、`price-asc`、`price-desc` |

所有筛选按 AND 组合。价格取有效规格中的最低价；至少存在一个有效规格且所有有效规格已定价的已发布商品才会进入列表。手工商品保留；POD 商品须属于当前已连接的 App 和环境。不会发起 Gateway 请求，也不会返回草稿、服务端身份、私有设计或后台字段。

`featured/newest` 都沿用当前商城的更新时间倒序。价格相同按更新时间倒序，再按商品 ID 倒序，保证静态数据集下翻页顺序确定。筛选与计数在分页之前执行，数据库使用 `LIMIT/OFFSET`，只为当前页商品加载规格、图片和关联数据。

## 示例

```http
GET /api/store/products?page=1&pageSize=24&category=cat_apparel&type=full_custom&min=10&max=50&sort=price-asc&q=shirt
```

```json
{
  "products": [
    {
      "id": "prd_example",
      "slug": "example-shirt",
      "title": "Example shirt",
      "imageUrl": "/api/store/printine-images/prd_example",
      "sourceKind": "model",
      "customizationMode": "full_custom",
      "priceCents": 2000,
      "activeVariantCount": 1,
      "variants": [{ "id": "var_example", "title": "One size", "priceCents": 2000 }]
    }
  ],
  "page": 1,
  "pageSize": 24,
  "total": 49,
  "totalPages": 3,
  "hasMore": true
}
```

`priceCents` 和规格价格单位仍是美分；查询 `min/max` 使用美元。`total` 是筛选后的商品总数。无结果时 `totalPages=0`、`hasMore=false`；超过最后一页返回请求的页码、空数组和 `hasMore=false`，不自动回到前一页。修改分类、关键词、价格或排序时，客户端应清空旧列表并从第 1 页开始；滚动加载时以 `hasMore` 判断是否继续。更新/删除/新增发生在两次请求之间时，OFFSET 页边界可能变化；下拉刷新重新请求第 1 页。

未知参数、重复参数、非法枚举、超范围或非整数页码、超过两位小数/非数值/负数价格，以及最低价大于最高价，均返回 HTTP 400 和 `{ "error": "..." }`。所有响应为 `Cache-Control: no-store`。

## 兼容边界

- `/api/store/products` 从本次改动起默认每页 24 条；App Shop 与首页推荐已改为通过此接口按页获取商品。
- **无任何查询参数的 `/api/store/cart-products` 保持旧 `{ products: [...] }` 全量响应与商品规则**，继续兼容现有 Web 购物车与 App 购物袋商品校验。任何非空查询参数会启用新版分页模式，并严格校验全部参数。例如 `/api/store/cart-products?page=1&pageSize=24`。
- App 已接入 Shop 分页/服务端筛选、上拉加载与独立首页推荐；Web Shop 和 Web 购物车尚未切换为分页消费方。现有分类/集合目录接口不变，真实结算仍需服务端复核商品与规格。
- 不增加依赖、不修改数据库结构、不自动部署。

## 验证

`node --test tests/product-list-api.test.mjs tests/storefront-products.test.mjs tests/storefront-performance.test.mjs` 使用独立内存 SQLite；覆盖分页、总数、排序、组合筛选、子分类、隐藏目录、价格精度、参数错误、App/环境隔离、只加载当前页及购物车旧调用兼容。未读写线上业务数据。
