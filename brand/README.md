# Xflare.fun 品牌规范 · Flare X

官方域名：**https://xflare.fun**

![Xflare 品牌规范](brand-sheet.png)

## 设计概念

- **灵感来源**：OKX 的模块方格（pixel-block）Logo 语言与黑 / 白 / 青柠绿配色；仅借鉴风格与配色，未使用 OKX 商标图形。
- **图标（Flare X）**：在 512×512 的纯黑圆角瓦片中，9 个圆角方块沿两条对角线排成 5×5 像素格的字母 **X**：
  - 6 个白色方块构成 X 的左、下、右三条臂；
  - 中心方块与右上臂为 **OKX 青柠绿 `#bdfb37`**；
  - 右上末端是一枚四角星**火花**，象征在 X Layer 上「点燃」一枚新代币、并随回购销毁飞轮持续燃烧。
  - 黑色瓦片带 10% 白色细描边，保证在纯黑页面上仍可辨识。
- **字标**：`xflare.fun`，Hanken Grotesk ExtraBold（已转为路径，不依赖字体环境），字距 −0.045em；`xflare` 白色，`.fun` 青柠绿。
- **来源文件**：`xflare-mark.svg`、`xflare-logo-horizontal.svg`、`xflare-logo-stacked.svg`、`xflare-wordmark.svg`。

## 配色

| 角色 | 色值 | 说明 |
| --- | --- | --- |
| Canvas | `#000000` | 纯黑页面底色 |
| Surface | `#0E0E0E` / `#171717` / `#262626` | 卡片 / 浮层 / 悬停 |
| Text | `#FFFFFF` / `#B8B8B8` / `#909090` | 主 / 次 / 弱文字 |
| Accent | `#BDFB37` | OKX 青柠绿：按钮、标题高亮、选中态、火花 |
| Up / Buy | `#31BD65` | 上涨、买入 |
| Down / Sell | `#EB4B6D` | 下跌、卖出 |
| Warning | `#FFB648` | 即将迁移、提醒 |
| Border | `rgba(255,255,255,0.08 / 0.14 / 0.24)` | 细描边 |

## 资产清单

| 文件 | 用途 |
| --- | --- |
| `xflare-mark.svg` | 主图标（512 矢量，站点 favicon 源文件） |
| `xflare-mark-512.png` / `-192` / `-180` / `-32` / `-16` | 图标 PNG（透明圆角） |
| `xflare-mark-maskable-512.png` | PWA maskable 图标（满版黑底 + 安全区内图标） |
| `xflare-logo-horizontal.svg` / `.png` | 横向锁版（透明底，深色背景使用，PNG 为 2×） |
| `xflare-logo-horizontal-on-black.png` | 黑底不透明横向锁版（README / 通用场景） |
| `xflare-logo-stacked.svg` / `.png` | 上下堆叠锁版（透明底） |
| `xflare-wordmark.svg` / `.png` | 纯字标 `xflare.fun` |
| `xflare-og-image.png` | 1200×630 社交分享图 |
| `brand-sheet.png` | 品牌规范总览（1600×1370） |

站点使用的文件位于 `app/public/`：`favicon.svg`、`favicon-32.png`、`favicon-16.png`、`apple-touch-icon.png`、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`、`og-image.png`、`site.webmanifest`。Header / Footer 的图标来自 `app/src/components/Icons.jsx` 的 `IconLogo` 内联组件（与 `xflare-mark.svg` 同源）。

## 使用规范

1. 图标四周留出不小于 1 个方块边长的安全空间；不要拉伸、旋转、改色或重排方块。
2. 深色背景使用白色文字横向锁版；浅色背景只使用圆角瓦片图标（黑底），不要直接把白色文字放在浅色上。
3. 青柠绿 `#BDFB37` 仅作强调色（按钮、标题高亮、选中态、火花、进度），不要大面积铺底。
4. 图标最小建议尺寸：16px（favicon）；小于 24px 时请直接使用 `xflare-mark.svg` 栅格版本，避免自行描边或加阴影。
5. 品牌资产为 Xflare 原创；请勿与 OKX 官方标识混淆或暗示官方背书。
