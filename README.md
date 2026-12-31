# Xflare.fun — 建立在 X Layer 上的公平发射台

Xflare（官方域名 **https://xflare.fun**）是一个原创的 X Layer（Chain ID 196）代币发射台：每个代币从第一笔交易起就是一个真实的 Uniswap v4 池——全部 1,000,000,000 枚代币作为单边流动性在发射交易中永久锁入池中，曲线阶段由原生 v4 AMM 成交，累计售出 793,100,000 枚时标记迁移并继续永久锁定在同一池中（hook 没有任何移除流动性或提款函数）；交易税的一部分进入回购桶，**任何地址**都可以调用 `executeBuyback(key)` 触发公开回购并把买到的代币发送到黑洞地址。

> 产品形态参考了 [xeno.cash](https://xeno.cash/) 的「联合曲线 + 迁移 + 回购销毁」范式，但品牌、界面、合约、经济参数与实现全部原创：**Xflare** 不发行平台币，使用自研 FlareHook 驱动的单边真实 v4 流动性与 EIP-191 签名，不包含 Xeno 的任何商标、素材或代码。

---

## 目录

- [功能一览](#功能一览)
- [快速开始](#快速开始)
- [环境变量与 `.env`](#环境变量与-env)
- [Demo 模式与 Live 模式](#demo-模式与-live-模式)
- [合约与部署](#合约与部署)
- [代币经济与曲线公式](#代币经济与曲线公式)
- [AI 生成介绍（可选）](#ai-生成介绍可选)
- [目录结构](#目录结构)
- [品牌与 Logo](#品牌与-logo)
- [与 Xeno 的主要差异](#与-xeno-的主要差异)
- [已知限制与路线图](#已知限制与路线图)
- [安全提示](#安全提示)

---

## 功能一览

| 模块 | 说明 |
| --- | --- |
| 首页 `/` | Hero、主打代币、涨幅榜、即将迁移榜、全部发射表格（热门 / 最新 / 即将迁移 / 已迁移 / 自选 tabs、11 个交易对筛选、搜索、加载更多）、实时成交 ticker |
| 发射 `/launch` | 4 步表单（基础信息 → 代币经济 → 首买与接收人 → 确认并签名）+ 实时预览与估值、EIP-191 发射承诺签名、成功页 |
| 代币 `/token/:address` | K 线 / 折线图、买卖面板（报价、滑点、最低收到、防抢购提示、跨迁移提示）、迁移进度、回购销毁、费用领取、成交 / 持有人 / 创作者与费用 / 关于 / 条款与签名 tabs |
| 飞轮 `/flywheel` | 全平台回购销毁聚合：累计销毁、回购资金、回购桶、SVG 飞轮循环图、各代币明细、最近回购 |
| 持仓 `/portfolio` | 纸面 / 链上余额、持仓成本与盈亏、我创建的发币与待领费用（支持领取）、最近成交；支持 `?wallet=` 只读查看他人地址 |
| 验证 `/verify` | 条款签名模式（选择代币 / 粘贴地址 / `?token=` 直达，支持签署与只读验签）与通用消息验签；EIP-191 原理说明 |
| 文档 `/docs` | 快速开始、曲线与定价、代币经济、回购销毁飞轮、防抢购、Demo 与 Live、合约地址与 ABI、FAQ |
| 条款 `/terms` `/privacy` `/risks` | 服务条款、隐私政策、风险提示（中文，含目录锚点） |
| 设计 | OKX 风格配色：纯黑底 `#000000` + 白色文字 + 标志性青柠绿 `#bdfb37` 强调，OKX 涨跌色 `#31bd65` / `#eb4b6d`，胶囊按钮与中性深灰卡片；Hanken Grotesk 本地打包、移动端底部导航；全站中文，技术术语保留英文 |

## 快速开始

需要 **Node.js ≥ 16.13**（开发环境为 Node 16.13 / npm 8）。仓库不依赖任何外部数据库或 Redis。

### 方式 A：Windows 一键启动

双击根目录的 **`start.bat`**（或在终端运行 `.\start.bat`）。脚本会：

1. 缺少依赖时自动 `npm install` 后端与前端；
2. 缺少 `app/dist` 时自动构建前端（强制重建：`.\start.bat --build`）；
3. 启动后端并打开 `http://localhost:8787`。

### 方式 B：根目录 npm 脚本

```bash
cd xflare
npm run install:all     # 安装 server / app / contracts 三个子项目依赖（首次）
npm run preview         # 构建前端并启动后端 → http://localhost:8787
# 或分开执行
npm run build           # 仅构建前端到 app/dist
npm start               # 仅启动后端（读取 .env，默认 8787 端口）
```

### 方式 C：开发模式（前端热更新）

```bash
# 终端 1
cd server && npm install && node server.js          # API: http://localhost:8787

# 终端 2
cd app && npm install && npm run dev                 # Vite: http://localhost:5173（/api 代理到 8787）
```

首次打开页面会自动生成一个**纸面钱包**（私钥仅存于浏览器 `localStorage` 的 `xflare.paper.key`），无需安装任何钱包即可完整体验发射、买卖、回购、领取、签条款与验签。

常用脚本：

| 命令 | 作用 |
| --- | --- |
| `npm run check:demo` | Demo 引擎冒烟测试（覆盖创建、交易、防抢购、迁移、回购、领取、验签） |
| `npm run test:contracts` | Hardhat 合约测试（28 项：v1 21 + v4 7，需 Node.js 22）；部署见[合约与部署](#合约与部署) |
| `npm run dev:server` | 仅启动后端（读取 `.env`，默认 `http://localhost:8787`） |
| `npm run dev:app` | 仅启动 Vite 开发服务器（`http://localhost:5173`，代理 `/api` 到 8787） |

## 环境变量与 `.env`

后端启动时会自动读取（零依赖，Node 16 兼容）：

1. 真实系统环境变量（最高优先级）；
2. `server/.env`（若存在）；
3. 项目根目录 `.env`（由 `.env.example` 复制而来，已被 `.gitignore` 忽略，**不要提交**）。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | HTTP 端口（API + 前端静态资源 + SPA fallback） |
| `HOST` | `0.0.0.0` | 监听地址 |
| `OKB_USD` | 启动时尝试 CoinGecko，失败用 `90.66` | OKB 参考美元价，用于全站 USD 折算 |
| `DATA_DIR` | `server/data` | 签名记录 `signatures.json` 与 Live 索引缓存目录 |
| `FACTORY_ADDRESS` | 空 | **设置即进入 Live 模式**；留空、或在环境变量中设为 `none` / `off` / `demo` 时为 Demo 模式（`.env` 里已有主网地址时可用 `FACTORY_ADDRESS=none` 临时覆盖为 Demo） |
| `RPC_URL` | `https://rpc.xlayer.tech` | Live 模式 RPC（测试网 `https://testrpc.xlayer.tech`） |
| `CHAIN_ID` | `196` | Live 模式链 ID（测试网 `195`，本地 Hardhat `31337`） |
| `START_BLOCK` | 未设置时由索引器自动回看 | 从指定区块开始扫描 `LaunchCreated` |
| `DEEPSEEK_API_KEY` | 空 | DeepSeek API Key，仅服务端使用；配置后启用「AI 生成介绍」 |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | OpenAI 兼容接口地址 |
| `DEEPSEEK_MODEL` | `deepseek-flash` | 模型名（`deepseek-flash` 为推理模型，需给足 `max_tokens`） |
| `DEEPSEEK_MAX_TOKENS` | `3000` | 单次生成上限（覆盖 reasoning + 正文） |
| `DEEPSEEK_TIMEOUT_MS` | `45000` | AI 请求超时（毫秒） |

合约部署相关（供 Hardhat 使用，同样可写入根 `.env`）：`DEPLOYER_PRIVATE_KEY`、`TREASURY_ADDRESS`、`XLAYER_RPC_URL`、`XLAYER_TESTNET_RPC_URL`、`FACTORY_ADDRESS`、`DEPLOY_BLOCK`。

> 注意：`FACTORY_ADDRESS` 在 `server.js` 中与部署脚本中共用同名变量——部署脚本设置它是为了跳过部署只导出地址；后端设置它是为了开启 Live 模式。两者互不影响，但请在对应终端里设置清楚。

## Demo 模式与 Live 模式

后端同时内置两套引擎（`server/demo.js` 与 `server/live.js`），输出**完全一致**的 REST schema，前端只根据 `/api/config` 的 `mode` 与环境字段切换交互方式。

| 维度 | Demo（默认） | Live |
| --- | --- | --- |
| 触发 | 不设 `FACTORY_ADDRESS` | 设置 `FACTORY_ADDRESS`（+ `RPC_URL` / `CHAIN_ID`）后重启 |
| 数据 | 35 个种子代币 + 本地模拟；bot 每 1.5s 生成 1–3 笔交易并偶尔回购 | 扫描 Factory 的 `LaunchCreated`、各 Launch 的 `Trade` / `Buyback` 事件；用链上 view 调用同步储备与价格 |
| 钱包 | 纸面钱包（`localStorage`），也可连接注入式钱包只读 | 注入式钱包（OKX Wallet / MetaMask 等），自动请求切换到配置的链 |
| 交易 / 发射 / 领取 | `POST /api/trade`、`/api/launch`、`/api/action` 由引擎记账 | 前端用 ethers 直接调用 `buy` / `buyERC20` / `sell` / `executeBuyback` / `claimCreatorFees` / `createLaunch`；对应写接口返回 `409 LiveMode` |
| 报价 | 引擎按 1:1 移植的曲线数学计算 | `POST /api/quote` 走链上 view 函数 |
| 签名与条款 | 服务端 `verifyMessage` 验签并记录到 `DATA_DIR/signatures.json` | 同左 |
| 重启持久化 | 仅内存（重启后新发射代币消失，种子数据重新生成；签名记录保留在磁盘） | 索引器直接从链上重建，签名记录保留在磁盘 |

### 切换到 Live 模式

```powershell
# 1) 部署合约（见下一节），拿到 LaunchFactory 地址

# 2) 在项目根目录 .env（或 server/.env）中写入：
#    FACTORY_ADDRESS=0x你的Factory地址
#    RPC_URL=https://rpc.xlayer.tech
#    CHAIN_ID=196
#    START_BLOCK=0            # 可选；建议填部署区块以加快首次扫描
#    OKB_USD=90.66            # 可选

# 3) 重启后端
cd server; node server.js
# [xflare] starting in LIVE mode — factory 0x... on https://rpc.xlayer.tech
```

右上角网络徽标会显示 `X LAYER 主网`（未配置 `FACTORY_ADDRESS` 或设为 `none` 时为 `DEV 开发`）。

> 首次扫描区块跨度较大时索引器需要数分钟逐步补齐；期间页面展示已索引的数据。公共 RPC 有速率限制，生产环境建议使用自己的 RPC 节点。

## 合约与部署

当前主网部署的是下一节的 **Uniswap v4 真实流动性版本**（`contracts/contracts/v4/`，Solidity `0.8.26`，EVM `cancun`）。以下为保留在仓库中的历史 v1 合约（`contracts/contracts/`，Solidity `0.8.24`，optimizer `runs = 1`，`viaIR`，EVM `paris`），其 `CurveMath` 仍被 v4 合约与本地开发引擎复用：

- `LaunchFactory.sol`：创建 `Launch` + `LaunchToken`，校验参数，托管首买与费用接收人配置；
- `Launch.sol`：曲线阶段 + 永久锁定池阶段合一的交易与回购合约，`nonReentrant`，无 `owner`/`withdraw`/`sweep`/升级入口；
- `LaunchToken.sol`：ERC-20，固定 1,000,000,000 枚总供应；
- `libraries/CurveMath.sol`：常数乘积曲线与迁移池纯数学库（全部 `ceilDiv` 向上取整）。

```bash
cd contracts
npx hardhat compile
npx hardhat test                 # 共 28 项（v1 21 + v4 7），需 Node.js 22

# 部署到 X Layer 主网（在项目根 .env 配置 DEPLOYER_PRIVATE_KEY、TREASURY_ADDRESS）
npx hardhat run scripts/deploy.js --network xlayer
# 测试网
npx hardhat run scripts/deploy.js --network xlayerTestnet
# 本地 Hardhat 节点
npx hardhat run scripts/deploy.js --network localhost
```

部署脚本会写入 `contracts/deployments/<network>.json`，并把 ABI 同步导出到 `server/abi/abi.json` 与 `app/src/contracts/abi.json`。修改合约后请重新部署/导出并重新构建前端。

**Live 模式下的本地联调**：`npx hardhat node` 启动 8545 端口，另开终端部署到 `localhost`，再设置：

```
FACTORY_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
RPC_URL=http://127.0.0.1:8545
CHAIN_ID=31337
```

> 注意：前端钱包交互会请求切换到 `CHAIN_ID` 对应的 X Layer 网络参数（`lib/wallet.js` 的 `ensureXLayer` 使用 X Layer 主网 / 测试网配置），本地 31337 网络需要自行在钱包中添加；Live 模式完整前端流程建议在 X Layer 测试网（195）验证。

### Uniswap v4 真实流动性发射台（v3，当前主网版本）

曲线阶段也由真实 Uniswap v4 池成交并持有真实流动性（单边仓位），`PoolManager` 的 `Swap` 事件从第一笔交易起就携带真实 `amount0 / amount1` 与非零 `liquidity`，GMGN、OKX DEX 等聚合器可以直接索引成交记录：

- **一个代币 = 一个公开的 Uniswap v4 池**：`FlareFactory.createLaunch` 在一笔交易内创建 `LaunchToken`、调用 `FlareHook.registerLaunch` 计算初始价格与单边流动性参数、`PoolManager.initialize(key, sqrtPriceX96)`、`FlareHook.initLiquidity(key)` 注入全部 10 亿枚代币作为单边流动性，并可选原子执行 opening buy。
- **单边真实流动性曲线**：`tickSpacing = 1`、`LP_FEE = 0`。quote 为 currency0（如原生 OKB 对）时仓位区间为 `[MIN_TICK, startTick]`，代币为 currency0（ERC-20 对）时区间为 `[startTick, MAX_TICK]`，池中只有代币、零报价种子。虚拟报价偏移 `vQuote0 = raise × LP_SUPPLY ÷ SALE_SUPPLY` 让曲线售出 793.1M 枚时池内真实报价恰好达到募资目标；hook 把真实池状态镜像为 `vQuote = vQuote0 + 池内真实报价`、`vTokens = 池内剩余代币` 用于报价与展示。每一笔买卖都是原生 v4 swap，hook 不再做任何自定义记账。
- **税费**：买税在 `beforeSwap` 中通过 hook delta 收取（`toBeforeSwapDelta(fee, 0)`，池子按净额成交），卖税在 `afterSwap` 中从报价输出扣除；税费以 ERC-6909 claim 形式保管在 `PoolManager` 内，按 `creatorFeePpm / protocolFeePpm / buybackBps / receivers` 分账。领取时 `_redeem` claim 给接收人 / treasury；回购时销毁 claim 并在同一个池子里免税买入代币发送到 `0x…dEaD`。
- **迁移**：累计售出达到 793.1M 枚时，hook 在同一笔 swap 的 `afterSwap` 中标记 `migrated = true` 并发出 `FlareMigrated`；不存在换池或移除流动性——仓位从发射起永久锁定（hook 没有任何移除流动性 / 提款 / 治理 / 升级函数），迁移后继续沿同一条曲线与同一仓位交易。防抢购窗口内禁止买入触发迁移。
- **opening buy**：在流动性注入之后由 hook 通过 `poolManager.unlock` → `poolManager.swap` 执行的真实池子 swap（滑点保护：输出 ≥ `requestedTokens`），事件为 `FlareOpeningBuy` + `FlareTrade(kind=3)`。
- **Router**：`FlareRouter.swapExactIn(key, zeroForOne, amountIn, minOut, recipient)` 支持原生 OKB 与 ERC-20 计价资产，`hookData` 携带真实交易者地址用于事件归属；仅支持 exact-input（`beforeSwap` 对 exact-output 直接 revert `OnlyExactInput`，区间内部分成交 revert `PartialFill` 防止少付）。
- **索引器**：`server/live.js` 扫描 `FlareFactory.LaunchCreated` 与 `FlareHook.FlareTrade / FlareBuyback` 事件，并从 `FlareHook.getLaunch(token)`、`pendingCreatorOf(token, wallet)` 同步链上状态（`vQuote0 / vQuote / vTokens / curveSold / poolQuote / poolTokens / synced / liquidity` 等）；`/api/config` 暴露 `factory / hook / poolManager / router / standard: 'v4-hook'`，`/api/tokens/:address` 返回 `v4 / hook / poolKey / quoteIs0 / poolRealQuote / vQuote0`。
- **限制 / 提示**：部分聚合器仍可能对自定义 hook 显示 Unknown Contract / Hook Risk 提示，这是 v4 hook 的通用提示，不影响成交索引。

当前 X Layer 主网 v3 部署：

| 项目 | 地址 / 值 |
| --- | --- |
| Uniswap v4 PoolManager（官方） | `0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32` |
| FlareFactory（`FACTORY_ADDRESS`） | `0x873272D4a559e4966872168874d384EF51fd3a59` |
| FlareHook（权限位 `0xCC`） | `0x0cc8f18795930485F9F37328F0EB53df862DC0CC` |
| FlareRouter（`FLARE_ROUTER_ADDRESS`） | `0x81DC5797425013225C2C737D1815C6183Fd9D3AC` |
| 部署交易 | factory `0xac196856c2c76e914c50890b2d928383ad22c6e50c5e4c972ab54dc498c8343a` · router `0xb57910b5047c0fc6785eccf1f6c4d344c0094a6541cf3db4f2e4a01e8df73c6a` |
| 部署区块 | `79940681`（`START_BLOCK=79940681`） |
| 记录文件 | `contracts/deployments/xlayer-v4.json` |
| 主网冒烟代币 | `Xflare Test (XFTEST)` `0x49322691102aB4c4C724d152d5F02b937F88A3Ec`（create `0x279602f6…`，买 0.01 OKB `0xbcfa426d…`，卖半 `0x10cb1b40…`）、`0xbc4E16E71863d75EBbcbF8aA97e4aC525d03747E`（create `0xc17362ab…`，买 0.01 OKB `0xb48ae7be…`）与 `Xflare Opening (XFOPEN)` `0x9A207e0F9C2F444D4D3EB9622cdc4b9cCa0838D4`（create `0x673a3aeb…`，opening buy 1,000,000 枚，含税成本 0.016153 OKB，创建交易内即产生真实 `Swap`）；三者的 `PoolManager.Swap` 事件均已验证携带真实 `amount0 / amount1` 与 `liquidity = 125112066231404327866551` |

> 主网验证：发送后数分钟内即有多个外部钱包/合约（`tx.to` 为第三方路由合约，并非 `FlareRouter`）直接在新池中完成买入 —— 说明单边真实流动性的 v4 池从第一笔起就可被外部交易者与路由合约发现并成交。

> 历史版本：v2（自定义记账 hook，曲线阶段 `Swap` 事件金额为 0，GMGN 等聚合器无法显示成交）合约 `FlareFactory 0xc7A9…d0dC / FlareHook 0x4E0E…80CC / FlareRouter 0x983F…9D80`（部署于区块 79939012）与 v1（`Launch` / `LaunchFactory`、内部锁定池）均保留在链上与仓库中，升级 v3 后不再出现在新前端中。`contracts` 工程使用 Hardhat 2.30 + solc 0.8.26（v4 源码，cancun）+ 0.8.24（v1 源码，paris），运行 Hardhat 需要 Node.js 22（本机使用 `C:\Users\Administrator\AppData\Local\Temp\opencode\node22\node-v22.14.0-win-x64` 便携版，使用前加入 `PATH`）；`npx hardhat test` 共 28 项（v1 21 + v4 7），`scripts/deploy-v4.js` 部署并导出 ABI，`scripts/smoke-v4-fork.js` 在 X Layer 主网 fork 上对真实 PoolManager 做完整 fork 冒烟（发射 → 曲线买卖 → 跨迁移 → 原生池交易 → 领取 → 回购）。

### 免费部署：GitHub Pages 前端 + 本机后端隧道（当前线上 xflare.fun）

**https://xflare.fun** 的前端静态文件托管在 **GitHub Pages**（`gh-pages` 分支，由 `app/dist` 构建产物组成，包含 `CNAME`=`xflare.fun` 与 `404.html`=SPA 回退），API 后端是本机 Node 服务（`server/server.js`，`:8787`）通过 **Cloudflare 免费 quick tunnel** 暴露的公网 HTTPS 地址：

- 前端构建时通过 `VITE_API_BASE` 指定 API 根地址（`app/src/lib/api.js` 的 `apiUrl()`，所有 `/api/*` 请求与头像 URL 都会加上该前缀；服务端所有 JSON 响应已带 `Access-Control-Allow-Origin: *`，跨域可用）。不设置时仍为同源 `/api`，所以直接 `node server/server.js` 自托管不受影响。
- GoDaddy DNS：`A @ → 185.199.108.153 / 185.199.109.153 / 185.199.110.153 / 185.199.111.153`（GitHub Pages 的四条 A 记录），`CNAME www → xflarefun.github.io`；仓库 Settings → Pages 的 Source 为 `gh-pages` 分支、Custom domain 为 `xflare.fun`、已开启 Enforce HTTPS（TLS 证书由 GitHub 通过 Let's Encrypt 自动签发，`http://` 与 `www` 均 301 跳转到 `https://xflare.fun`）。
- 本机 `C:\Users\Administrator\xflare-runtime\` 下有自动运维脚本：`start-tunnel.ps1`（cloudflared 隧道 → `localhost:8787`）、`publish-pages.ps1`（等待隧道健康 → 以隧道 URL 为 `VITE_API_BASE` 重新构建 → 用 git plumbing 生成提交并强制推送到 `gh-pages`）、`boot.ps1`（依次启动后端、隧道并发布；已在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\XflareSite.vbs` 注册登录自启）。日志：`boot.log` / `publish.log` / `tunnel.err.log` / `server.err.log`。
- **限制（临时免费方案）**：后端运行在这台常开的 Windows 主机上，关机或断网时数据/报价/发射/AI 接口不可用；quick tunnel 重启后 URL 会变化，`boot.ps1` 会自动重新构建并发布 `gh-pages`（GitHub Pages HTML 有最多约 10 分钟缓存，旧页面强刷 Ctrl+F5 即可）。要实现 7×24 稳定运行，把 `server/` 部署到任意 Node 主机（或 Render 等平台，见仓库根目录 `render.yaml`），再用 `VITE_API_BASE=https://你的后端地址 npm run build --prefix app` 重新发布前端即可。

### 聚合器集成（GMGN / DexScreener 等）

GMGN 等聚合器的代币 logo 不读取 ERC-20 或自定义 hook 的字段，而是来自其自建的代币库：**只有已接入的发射台**（X Layer 上的 xeno、flap、dyor.fun 等）才会被自动标注 `launchpad_platform` 并展示 logo / 官网 / 推特（`token_full_info.logo` 指向 `gmgn.ai/external-res/…`）。Xflare 的池子目前被识别为通用 `pool_uniswap_v4`，因此只显示字母占位头像。为了让接入更容易，仓库提供：

- **公开代币 feed**：`https://xflare.fun/tokens.json`（由 `server/scripts/export-feed.js` 在每次发布 `gh-pages` 时生成），包含工厂/hook/router 地址、metadata 格式与事件签名，以及每个代币的 `name/symbol/description/image/website/twitter/telegram/creator/poolKey/createdAt` 等字段；文件说明见 feed 内的 `metadataFormat`、`note`。
- **稳定 logo 地址**：`https://xflare.fun/logos/<token>.<ext>`。发布脚本会把每个代币的图片导出到该目录：上传的 logo（JPEG/PNG data URI）原样导出；未上传图片时使用自动生成的 SVG 头像（发射页会把头像以 `data:image/svg+xml;base64,…` 内嵌进链上 `metadataURI`，不再依赖临时 API 域名）；旧的远程图片 URL 也会被镜像到本地目录。
- **接入方式**：联系 GMGN（BD / `support@gmgn.ai` / X `@gmgnai`），提供链 `X Layer (196)`、`FlareFactory 0x873272D4a559e4966872168874d384EF51fd3a59`、`FlareHook 0x0cc8f18795930485F9F37328F0EB53df862DC0CC`、`FlareRouter 0x81DC5797425013225C2C737D1815C6183Fd9D3AC`、`metadataURI` 格式（`FlareHook.getLaunch(token).metadataURI` = `data:application/json;base64,…`）与 `tokens.json`，请其把 Xflare 加为受支持的发射台；接入后新发射代币会自动带有 logo / 官网 / 社交。单币也可先在 DexScreener / GeckoTerminal 的 token update（免费自助）提交 logo 与社交信息。

### 当前 X Layer 主网部署（v1，历史）

| 项目 | 值 |
| --- | --- |
| 网络 | X Layer 主网（Chain ID 196） |
| LaunchFactory | `0xa5178B3AF5DE09B90e7062Bf7Af06f661C8E0eFa` |
| 部署交易 | `0xb6913c033152839c7c9d39ab5fa6a441c227e92a645fac42b326fb543ee6f1ff` |
| 部署区块 | `79934096`（`START_BLOCK=79934096`） |
| Treasury / owner | `0x556520d0AFdF047A95648FDBf0AD8ece2D8F7123` |
| 索引 RPC | `https://xlayerrpc.okx.com` |
| 链上浏览器 | `https://www.oklink.com/xlayer/address/0xa5178B3AF5DE09B90e7062Bf7Af06f661C8E0eFa` |
| 记录文件 | `contracts/deployments/xlayer.json` |

部署者私钥保存在本机 `.env` 的 `DEPLOYER_PRIVATE_KEY`（已被 `.gitignore` 忽略），部署钱包同时也是当前协议金库（`owner` 可调用 `setTreasury` 更换）。本地 `.env` 已配置 `FACTORY_ADDRESS` / `RPC_URL` / `CHAIN_ID=196` / `START_BLOCK`，启动 `node server/server.js` 即进入 Live 主网模式；`.env` 中的任何变量都可以用真实环境变量临时覆盖（例如切回 Demo：`FACTORY_ADDRESS=none node server.js`；空字符串会被 `.env` 重新填充，所以使用 `none` / `off` / `demo` 作为关闭哨兵值）。

> 公共 RPC 的 TLS 连接偶有 `ECONNRESET`，Live 引擎的 `RetryingJsonRpcProvider` 已对瞬时传输错误做指数退避重试（最多 7 次），`LiveEngine.start()` 另有 4 轮启动重试；合约 revert 不会被重试。

## 代币经济与曲线公式

固定总供应 `TOTAL = 1,000,000,000` 枚（18 位小数），无增发、无预留、无预售/白名单。全部 10 亿枚从发射起就作为单边流动性存入真实 v4 池：曲线阶段最多售出 793,100,000 枚，剩余 206,900,000 枚在迁移后继续留在同一池中：

| 项目 | 数量 | 占比 |
| --- | --- | --- |
| 曲线销售 `SALE_SUPPLY` | 793,100,000 | 79.31% |
| 池内留存 `LP_SUPPLY`（= `TOTAL − SALE`） | 206,900,000 | 20.69% |
| 初始虚拟代币储备 `vTokens` | 1,000,000,000 | — |
| 虚拟报价偏移 `vQuote0`（默认 60 OKB 募资） | ≈ 15.653 OKB | — |

```
vQuote0        = raise × LP_SUPPLY ÷ SALE_SUPPLY = raise × 206,900,000 ÷ 793,100,000 ≈ raise × 0.260884
买入 tokensOut ≈ vTokens − ceil(vQuote × vTokens ÷ (vQuote + net))        // net = gross − fee；实际由 v4 池按 tick 成交
卖出 grossOut  ≈ vQuote − ceil(vQuote × vTokens ÷ (vTokens + tokensIn))   // quoteOut = grossOut − fee
fee            = amount × totalTaxPpm ÷ 1,000,000

镜像储备：vQuote = vQuote0 + 池内真实报价，vTokens = 池内剩余代币（k = vQuote × vTokens）
迁移（curveSold ≥ SALE_SUPPLY，在同一笔买入的 afterSwap 中标记 migrated = true）：
  池内真实储备 = 约 raise 报价资产 + LP_SUPPLY 枚代币（池内真实报价 = vQuote − vQuote0）
  迁移价   = (vQuote0 + raise) ÷ LP_SUPPLY
  迁移市值 = (vQuote0 + raise) ÷ LP_SUPPLY × TOTAL
  全抛地板价 = vQuote0 ÷ TOTAL = 开盘价（全部售出代币卖回池中时，真实报价储备趋于 0）
  募满倍数 = 迁移价 ÷ 开盘价 = (TOTAL ÷ LP_SUPPLY)² ≈ 23.36
```

默认 60 OKB 募资：`vQuote0 ≈ 15.653 OKB`，开盘价 ≈ `1.565×10⁻⁸ OKB`，开盘市值 ≈ **15.65 OKB**；迁移价 ≈ `3.656×10⁻⁷ OKB`，迁移市值 ≈ **365.64 OKB**（约为开盘的 23.36 倍）。tick 对齐使实际 `vQuote0` 与目标值相差 <0.01%；报价镜像与真实池输出之间可能有极少量舍入差异，前端默认滑点可覆盖。

**交易税与分账（PPM = 1e6）**

| 总税率 | `totalTaxPpm` | 创作者费用 | `creatorFeePpm` | 协议费用 |
| --- | --- | --- | --- | --- |
| 0.3%（基础） | 3000 | 0% | 0 | 0.3% |
| 1% | 10000 | 0.5% | 5000 | 0.5% |
| 1.5% | 15000 | 0.875% | 8750 | 0.625% |
| 2% | 20000 | 1.25% | 12500 | 0.75% |
| 2.5% | 25000 | 1.625% | 16250 | 0.875% |
| 3% | 30000 | 2% | 20000 | 1% |

创作者费用池再按 `buybackBps`（BPS = 10000）切出回购桶，其余按 1–5 个接收人的 `bps`（合计 10000）分配；`claimCreatorFees()` 任何人可调用但资金直接转给各接收人；协议费用由 `claimProtocolFees()` 发送到 `treasury`。

**首次买入（opening buy）**：创建交易中最多买入 50,000,000 枚（5%），在流动性注入之后作为一笔真实 v4 池子 swap 原子执行，与普通买入一样计税（`quoteOpeningBuy` 带极小安全余量），不受防抢购限制；OKB 对多退少补（不足 `BadValue`），ERC-20 对需先授权 Factory 且 `msg.value` 必须为 0。

**防抢购**：`antiSniperSeconds ∈ {0, 30, 60, 120}`。窗口内普通买入累计上限 `cap(t) = 5,000,000 + (SALE_SUPPLY − 5,000,000) × elapsed ÷ antiSniperSeconds`，超限 revert `AntiSniperLimit`；窗口内禁止通过买入触发迁移（含跨迁移）；opening buy 与回购不计入；`maxBuyQuote()` 报价再乘 `0.9999` 安全余量；窗口结束或已迁移后返回 `(type(uint256).max, false)`。

**交易对（11 个）**：原生 OKB + USDC、USD₮0、USDG、WOKB、wNVDAx、wTSLAx、wSPYx、wQQQx、wMSTRx、wSPCXx。ERC-20 对在 Demo 模式使用参考价格与模拟余额；Live 模式只支持 Factory 实际允许的资产，但合约层面 `pairAsset` 可为任意有代码的 ERC-20。

**回购销毁**：`executeBuyback(key)` 将 `buybackBucket` 全部用于在该代币的真实 v4 池中免税买入本代币并发送至 `0x…dEaD`（曲线阶段与迁移后同一池子）。Xflare 不发行平台币，`/flywheel` 聚合展示**所有已发行代币**的回购销毁数据。

**元数据**：`data:application/json;base64,…`（≤100,000 字节），无图片时使用 `/api/avatar/:seed.svg` 动态生成的原创抽象头像。

## AI 生成介绍（可选）

在根目录 `.env` 配置 `DEEPSEEK_API_KEY` 后重启服务，发射页第一步会出现 **AI 生成介绍** 按钮：

- 服务端 `POST /api/ai/describe` 接收 `{ name, symbol, description? }`，调用 DeepSeek 的 OpenAI 兼容 `/chat/completions`；
- 生成 2 句话、60–140 字的中文介绍并回填输入框，可继续修改；
- Key 只在服务端读取，**不会**打包进前端或出现在 `/api/config`、`/api/ai/status` 中；
- 未配置 Key 时按钮禁用，其余功能不受影响；
- `deepseek-flash` 是推理模型，会先消耗 `reasoning_content` token，因此默认 `DEEPSEEK_MAX_TOKENS=3000`（400 会被推理耗尽导致正文为空）；
- 生成内容由模型产生，页面已提示创建者自行核对；上游错误（401 / 402 / 429 / 超时）会以中文提示返回。

## 目录结构

```
xflare/
├─ app/                         # 前端 React 18 + Vite 4 + react-router-dom 6 + ethers 6
│  ├─ src/
│  │  ├─ pages/                 # Home / Launch / Token / Flywheel / Portfolio / Verify / Docs / Legal / NotFound
│  │  ├─ components/            # Layout、TradePanel、CandleChart、TokenBits、Icons
│  │  ├─ context/AppContext.jsx # 配置、钱包（纸面 / 注入式）、toast
│  │  ├─ lib/                   # api、curve（前端 BigInt 曲线数学）、format、wallet、contracts
│  │  ├─ contracts/abi.json     # 由部署脚本导出
│  │  └─ styles.css             # 全站样式（含 1120/1020/920/720/420 响应式断点）
│  ├─ public/                   # favicon / apple-touch-icon / PWA 图标 / og-image.png / site.webmanifest
│  └─ dist/                     # 构建产物（由 server.js 托管）
├─ brand/                       # 品牌资产（Flare X Logo SVG/PNG、字标、品牌规范图、OG 图）
├─ server/                      # 后端 Node 原生 http（CommonJS，兼容 Node 16）
│  ├─ server.js                 # 路由、静态托管、SPA fallback
│  ├─ env.js / ai.js            # .env 加载器、DeepSeek AI 代理
│  ├─ curve.js                  # CurveMath 的 1:1 BigInt 移植
│  ├─ launchModel.js            # 曲线 / 锁定池状态机（Demo 与 Live 共用）
│  ├─ candles.js / present.js   # K 线、展示字段契约（raw wei + 展示字段）
│  ├─ demo.js / live.js         # 两套引擎（相同 REST schema）
│  ├─ flywheel.js / store.js / pairs.js / util.js
│  ├─ abi/abi.json              # 由部署脚本导出
│  └─ scripts/check-demo.js     # Demo 冒烟测试
├─ contracts/                   # Hardhat 合约工程（Solidity 0.8.24）
│  ├─ contracts/                # LaunchFactory / Launch / LaunchToken / libraries/CurveMath
│  ├─ test/launch.test.js       # 21 项测试
│  └─ scripts/deploy.js         # 部署 + 导出 ABI
├─ .env / .env.example          # 本地环境变量（.env 已被 .gitignore 忽略）
├─ .gitignore
├─ package.json                 # 根脚本（install:all / build / start / preview …）
├─ start.bat                    # Windows 一键启动
└─ README.md
```

## 品牌与 Logo

官方域名：**https://xflare.fun**

![Xflare 品牌规范](brand/brand-sheet.png)

Logo 名为 **Flare X**：沿用 OKX 的模块方格语言——5×5 像素格拼出字母 X（9 个圆角方块），白色方块构成 X 主体，OKX 青柠绿 `#bdfb37` 点亮中心与右上臂，并让右上末端「点燃」为一枚四角星火花，呼应 X Layer 上的公平发射与回购销毁飞轮；外框为纯黑圆角瓦片 + 10% 白色细描边。字标 `xflare.fun` 使用 Hanken Grotesk ExtraBold（字距 −0.045em），`xflare` 为白色、`.fun` 为青柠绿。这是受 OKX 配色与模块化风格启发的**原创设计**，未使用 OKX 商标素材。

- 品牌资产目录 `brand/`：
  - `xflare-mark.svg` / `xflare-mark-512.png` / `-192` / `-180` / `-32` / `-16` / `xflare-mark-maskable-512.png`（图标）
  - `xflare-logo-horizontal.svg` / `.png`（横向锁版，透明底，用于深色背景）、`xflare-logo-horizontal-on-black.png`、`xflare-logo-stacked.svg` / `.png`
  - `xflare-wordmark.svg` / `.png`（纯字标）
  - `xflare-og-image.png`（1200×630 社交分享图）、`brand-sheet.png`（品牌规范总览）
  - 详细规范见 [`brand/README.md`](brand/README.md)
- 站点集成：`IconLogo`（`app/src/components/Icons.jsx`）内联新图标，Header / Footer 显示 `xflare.fun` 字标；`app/public/` 提供 `favicon.svg`、`favicon-32.png`、`favicon-16.png`、`apple-touch-icon.png`、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`、`site.webmanifest`、`og-image.png`；`app/index.html` 已配置 canonical `https://xflare.fun/`、Open Graph 与 Twitter Card。
- 配色：`#000000` 画布 / `#ffffff` 主文字 / `#b8b8b8`、`#909090` 次级文字 / `#bdfb37` 强调 / `#31bd65` 涨·买入 / `#eb4b6d` 跌·卖出 / `#0e0e0e`–`#262626` 表面 / `rgba(255,255,255,0.08–0.24)` 描边。

## 与 Xeno 的主要差异

| 主题 | Xeno | Xflare |
| --- | --- | --- |
| 品牌与素材 | Xeno | **Xflare** 原创品牌、原创 SVG 头像与飞轮图、原创界面 |
| 条款 / 承诺签名 | ML-DSA（Dilithium）后量子签名 | **EIP-191 `personal_sign`**：任意 X Layer 钱包可签，合约 / 服务端都能恢复地址；`/verify` 可验证 |
| 迁移后流动性 | Uniswap v4 + hook 与头寸锁定 | **Launch 合约内部常数乘积池**：无提款 / 治理 / 升级函数，迁移瞬间价格连续 |
| 平台币 | 有平台币叙事 | **不发行平台币**；Flywheel 聚合所有发射代币的回购销毁数据 |
| 演示能力 | 依赖真实链上交互 | **Demo 模式**内置 35 个种子代币与纸面钱包，无需私钥 / RPC / 部署即可走通全流程；配置 `FACTORY_ADDRESS` 重启即切换 Live |
| AI 文案 | — | 可选 DeepSeek「AI 生成介绍」（服务端代理，Key 不下发） |

## 已知限制与路线图

**已知限制**

- Demo 引擎状态保存在内存，重启后端会丢失新发射的代币（种子数据重新生成，签名记录保留在 `server/data/signatures.json`）；
- 自选列表（`localStorage` 的 `xflare.watchlist`）的自选 tab 只在前 60 个池子内本地过滤；首页「加载更多」每次 +12、最多 60 条；
- Live 模式的事件索引依赖公共 RPC，区块跨度大时首次同步较慢；公共 RPC 的 `eth_getLogs` 区块范围有限制（如 `xlayerrpc.okx.com` 上限 100 块），索引器会自动缩小分块并在瞬时连接错误时退避重试；Live 模式的交易、发射、领取由前端钱包直接发起，需要浏览器注入式钱包；
- 锁定池只服务本代币的买卖与回购，不与其他 DeFi 协议组合；
- 多资产交易对在 Demo 模式下为参考价格与模拟余额，不代表真实流动性；
- 条款、隐私政策与风险提示为演示文本，不构成正式法律文件；AI 生成文案可能不准确，需创建者自行核对；
- 前端为单页应用，尚未做 SSR / 预渲染；
- 合约已通过 Hardhat 测试，但**未经第三方安全审计**。

**路线图（建议）**

- [ ] 第三方合约审计与漏洞赏金
- [ ] Live 索引器增量检查点持久化 + 私有 RPC / multicall 加速
- [ ] 代币页社交链接与更丰富的创作者资料
- [ ] 多语言（English）与主题细化
- [ ] 合约层面的 ERC-20 交易对白名单治理（可选、时间锁）
- [ ] 更完整的 E2E 自动化测试（Playwright）

## 安全提示

- **永远不要**把私钥、助记词或 API Key 提交到版本库；`.env`、`server/.env`、`contracts/.env` 已在 `.gitignore` 中忽略。
- 本仓库中的 `.env` 仅用于本机运行；若 Key 曾经在聊天、截图或公开渠道出现过，请在服务商控制台**轮换 / 吊销**后更新 `.env`。
- 纸面钱包私钥仅保存在浏览器 `localStorage`；清除浏览器数据会永久丢失该纸面钱包，且**不要**向纸面钱包地址转入真实资产。
- 本项目不构成投资、法律或税务建议。加密资产价格波动剧烈，可能损失全部本金；请阅读站内《风险提示》。
