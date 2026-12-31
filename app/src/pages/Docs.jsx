import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext.jsx';
import { CopyButton } from '../components/TokenBits.jsx';
import { IconBook, IconArrowRight, IconExternal, IconInfo, IconAlert, IconShield, IconLoop, IconLock, IconZap } from '../components/Icons.jsx';

const SECTIONS = [
  { id: 'quickstart', label: '快速开始' },
  { id: 'curve', label: '曲线与定价' },
  { id: 'economics', label: '代币经济' },
  { id: 'flywheel', label: '回购销毁飞轮' },
  { id: 'antisniper', label: '防抢购保护' },
  { id: 'modes', label: '运行模式与网络' },
  { id: 'contracts', label: '合约地址与 ABI' },
  { id: 'faq', label: '常见问题' },
];

function Code({ children }) {
  return <pre className="formula">{children}</pre>;
}

function InlineCode({ children }) {
  return <code>{children}</code>;
}

export default function Docs() {
  const { config } = useApp();
  const { hash } = useLocation();
  const [active, setActive] = useState('quickstart');
  const lockRef = useRef(0);

  // scroll spy
  useEffect(() => {
    const obs = [];
    SECTIONS.forEach((s) => {
      const el = document.getElementById(s.id);
      if (!el || typeof IntersectionObserver === 'undefined') return;
      const o = new IntersectionObserver(
        (entries) => {
          entries.forEach((e) => {
            if (e.isIntersecting && Date.now() > lockRef.current) setActive(e.target.id);
          });
        },
        { rootMargin: '-90px 0px -65% 0px', threshold: 0 }
      );
      o.observe(el);
      obs.push(o);
    });
    return () => obs.forEach((o) => o.disconnect());
  }, []);

  useEffect(() => {
    if (hash) {
      const id = decodeURIComponent(hash.slice(1));
      if (SECTIONS.some((s) => s.id === id)) setActive(id);
    }
  }, [hash]);

  const factory = config && config.factory ? config.factory : null;
  const chainId = config ? config.chainId : 196;
  const treasury = config ? config.treasury : '0x…';
  const pairs = config ? config.pairs : [];
  const taxChoices = config ? config.taxChoices : [];

  const taxRows = useMemo(
    () =>
      taxChoices.map((t) => ({
        total: t.totalTaxPct,
        creator: t.creatorFeePct,
        protocol: t.protocolFeePct,
        label: t.label,
      })),
    [taxChoices]
  );

  const clickNav = (id) => {
    lockRef.current = Date.now() + 700;
    setActive(id);
  };

  return (
    <div className="container page">
      <div className="page-head">
        <h1>开发 <span className="grad">文档</span></h1>
        <p>从第一笔真实 Uniswap v4 成交到一个永不撤出的单边流动性仓位：这里是 Xflare 的完整机制说明、合约接口与接入指南。</p>
      </div>

      <div className="docs-layout">
        <nav className="docs-nav" aria-label="文档目录">
          <h5>目录</h5>
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={active === s.id ? 'active' : ''} onClick={() => clickNav(s.id)}>
              {s.label}
            </a>
          ))}
          <h5 style={{ marginTop: 16 }}>相关页面</h5>
          <Link to="/verify">签名验证</Link>
          <Link to="/flywheel">飞轮实时数据</Link>
          <Link to="/launch">发射代币</Link>
          <Link to="/terms">服务条款</Link>
          <Link to="/risks">风险提示</Link>
        </nav>

        <div className="docs-body">
          {/* ============================================================ quickstart */}
          <section id="quickstart">
            <h2>快速开始</h2>
            <p>
              Xflare 是建立在 <strong>X Layer（Chain ID {chainId}）</strong>上的公平发射台。每个代币从第一笔交易起就是一个<strong>真实的 Uniswap v4 池</strong>：全部 1,000,000,000 枚代币在发射交易中作为单边流动性存入池中并永久锁定，没有预售、没有白名单、没有团队解锁；当累计买入 793,100,000 枚时自动标记迁移，同一仓位继续永久锁定在同一池中，任何人（包括创建者）都无法提取流动性。
            </p>
            <h3>三种参与方式</h3>
            <ul>
              <li><strong>交易者</strong>：在 <Link to="/" style={{ color: 'var(--accent)' }}>发射台</Link>挑选代币，在代币页右侧面板用 OKB 或对应 ERC-20 经 <InlineCode>FlareRouter</InlineCode> 在真实 v4 池中买入卖出，成交价格由池内流动性决定。</li>
              <li><strong>创建者</strong>：在 <Link to="/launch" style={{ color: 'var(--accent)' }}>发射页</Link>用四步表单配置代币，钱包在 X Layer 主网上调用 <InlineCode>FlareFactory.createLaunch</InlineCode>，一步完成 <InlineCode>LaunchToken</InlineCode> 部署、v4 池初始化、单边流动性注入与可选的首次买入。</li>
              <li><strong>飞轮参与者</strong>：交易税的一部分累计在 hook 的回购桶中，<strong>任何地址</strong>都可以调用 <InlineCode>executeBuyback(key)</InlineCode> 触发公开回购，把买到的代币发送到黑洞地址。</li>
            </ul>
            <h3>本地运行</h3>
            <Code>{`cd xflare
npm run install:all    # 安装 server / app / contracts 的依赖
npm run preview        # 构建前端并启动 http://localhost:8787
# 或者 Windows 直接双击根目录的 start.bat`}</Code>
            <p>
              之后只启动后端用 <InlineCode>npm start</InlineCode>；也可以分别运行：<InlineCode>cd server &amp;&amp; npm install &amp;&amp; node server.js</InlineCode> 启动 API（默认端口 8787），<InlineCode>cd app &amp;&amp; npm install &amp;&amp; npm run dev</InlineCode> 启动 Vite 开发服务器（5173，自动代理 <InlineCode>/api</InlineCode> 到 8787）。服务启动时读取项目根目录的 <InlineCode>.env</InlineCode>，默认连接 X Layer 主网配置。
            </p>
            <div className="callout">
              <b>关于钱包：</b>Xflare 是非托管应用，所有交易都在你的钱包中签名并广播到 X Layer 主网，平台不会上传、保存或托管私钥。连接 OKX Wallet、MetaMask 等注入式钱包并切换至 X Layer 主网即可发射、交易、签署条款与领取费用；未连接钱包时也可以浏览全部链上数据与 K 线。
            </div>
            <h3>AI 生成介绍（可选）</h3>
            <p>
              在项目根目录的 <InlineCode>.env</InlineCode> 中配置 <InlineCode>DEEPSEEK_API_KEY</InlineCode> 并重启服务后，发射页第一步会出现“<strong>AI 生成介绍</strong>”按钮：服务端（<InlineCode>POST /api/ai/describe</InlineCode>）调用 DeepSeek 的 OpenAI 兼容接口，根据代币名称、符号与你的草稿生成一段 60–140 字的中文介绍，并填入输入框供你继续修改。API Key 只在服务端读取，不会下发到浏览器，也不会出现在 <InlineCode>/api/config</InlineCode> 中；未配置时该按钮自动禁用，其余功能不受影响。
            </p>
            <Code>{`# .env（已加入 .gitignore）
DEEPSEEK_API_KEY=sk-...            # 仅服务端使用
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-flash      # 推理模型，max_tokens 需覆盖 reasoning + 正文
DEEPSEEK_MAX_TOKENS=3000`}</Code>
          </section>

          {/* ============================================================ curve */}
          <section id="curve">
            <h2>曲线与定价：真实 Uniswap v4 流动性</h2>
            <p>
              每个发射都是一个<strong>从第一笔交易起就真实存在</strong>的 Uniswap v4 池（<InlineCode>tickSpacing = 1</InlineCode>，LP 费率 0，使用共享的 <InlineCode>FlareHook</InlineCode>）。全部 1,000,000,000 枚代币在发射交易中作为<strong>单边流动性</strong>存入池中：hook 是唯一流动性提供者，仓位区间的一侧端点恰好是初始价格，因此池中只有代币、没有预存任何报价资产（零种子）。没有自定义记账、没有虚拟成交：每一笔买卖都是原生 v4 swap，<InlineCode>PoolManager</InlineCode> 的 <InlineCode>Swap</InlineCode> 事件携带真实金额与非零 <InlineCode>liquidity</InlineCode>，GMGN、OKX DEX 等聚合器可以从第一笔起索引成交记录。
            </p>
            <h3>单边流动性的曲线数学</h3>
            <p>
              当集中流动性区间只包含一种资产时，v4 池的定价精确等价于一条常数乘积曲线：虚拟报价偏移为 <InlineCode>vQuote0</InlineCode>、虚拟代币储备为全部 10 亿枚，<InlineCode>vQuote = vQuote0 + 池内真实报价</InlineCode>、<InlineCode>vTokens = 池内剩余代币</InlineCode>，满足 <InlineCode>vQuote × vTokens = k</InlineCode>。选择 <InlineCode>vQuote0</InlineCode> 使曲线售出 793,100,000 枚时池内真实报价恰好等于募资目标：
            </p>
            <Code>{`总供应量        TOTAL = 1,000,000,000 枚（全部存入池中作为单边流动性）
曲线销售        SALE  =   793,100,000 枚  (79.31%，售罄即标记迁移)
永久锁定流动性  LP    =   206,900,000 枚  (20.69%，迁移时池中剩余)

vQuote0    = raise × LP ÷ SALE = raise × 206,900,000 ÷ 793,100,000
           ≈ raise × 0.260884

开盘价     = vQuote0 ÷ TOTAL
迁移价     = (vQuote0 + raise) ÷ LP
           = 开盘价 × (TOTAL ÷ LP)² ≈ 开盘价 × 23.36
全抛地板价 = 开盘价（全部售出代币卖回池中时，真实报价储备趋于 0）
迁移时池内 ≈ raise 报价资产 + 206.9M 枚代币（真实储备）`}</Code>
            <p>
              以默认的 <strong>60 OKB</strong> 募资目标为例（{config && config.okbUsd ? `OKB ≈ $${config.okbUsd}，` : ''}按当前参考价格折算）：<InlineCode>vQuote0 ≈ 15.652 OKB</InlineCode>，开盘价约 <InlineCode>1.565×10⁻⁸ OKB</InlineCode>，开盘市值（按开盘价 × 总量）约 <strong>15.65 OKB</strong>；募满时虚拟报价储备 <InlineCode>vQuote0 + raise ≈ 75.652 OKB</InlineCode>，迁移价约 <InlineCode>3.656×10⁻⁷ OKB</InlineCode>，约为开盘价的 <strong>23.36 倍</strong>，迁移市值约 <strong>365.64 OKB</strong>。迁移瞬间池内真实储备为 <strong>60 OKB + 206.9M 枚代币</strong>（即 <InlineCode>vQuote − vQuote0</InlineCode>），边际价格由虚拟储备决定，因此与曲线终点<strong>完全连续</strong>，没有换池，也没有跳空。tick 对齐会让实际 <InlineCode>vQuote0</InlineCode> 与目标值相差不到 0.01%。
            </p>

            <h3>买入与卖出</h3>
            <Code>{`# 买入（exact input）：支付 gross 报价资产，先扣税，净额 net 进入真实池子
fee       = gross × totalTaxPpm ÷ 1,000,000
net       = gross − fee
tokensOut = 真实 v4 swap 输出
          ≈ vTokens − ceil(vQuote × vTokens ÷ (vQuote + net))

# 卖出（exact input）：卖入 tokensIn 枚代币，池子输出 gross 报价资产后扣税
grossOut  = 真实 v4 swap 输出
          ≈ vQuote − ceil(vQuote × vTokens ÷ (vTokens + tokensIn))
fee       = grossOut × totalTaxPpm ÷ 1,000,000
quoteOut  = grossOut − fee`}</Code>
            <p>
              <InlineCode>vQuote / vTokens</InlineCode> 由 hook 在每次 swap 后按真实池子状态更新，用于报价、价格与市值展示；实际成交由 v4 池按 tick 精确计算，与镜像公式之间可能存在极少量舍入差异，前端默认滑点即可覆盖。只支持 exact input：如果输入在区间内被耗尽（部分成交），hook 会 revert <InlineCode>PartialFill</InlineCode>，避免用户资金被少付。买税在 <InlineCode>beforeSwap</InlineCode> 中通过 hook delta 收取，卖税在 <InlineCode>afterSwap</InlineCode> 中从输出扣除；税费全部以 ERC-6909 claim 形式保管在 <InlineCode>PoolManager</InlineCode> 内，不进入池子储备，也不影响曲线深度。
            </p>

            <h3>迁移：同一池、同一仓位、永不撤出</h3>
            <p>
              当累计售出达到 793,100,000 枚时，hook 在该笔 swap 的 <InlineCode>afterSwap</InlineCode> 中把发射标记为已迁移并发出 <InlineCode>FlareMigrated</InlineCode>。不存在“切换池子”的动作：曲线阶段与迁移后的交易始终发生在同一个 v4 池、同一个单边仓位上；迁移只是状态标记，交易规则、税率、回购与领取逻辑完全不变，池内继续保留约 60 OKB 与 206.9M 枚代币并沿同一条曲线运行。hook 合约里<strong>没有任何移除流动性、提款、治理或升级函数</strong>，仓位从发射那一刻起永久锁定。
            </p>
            <div className="callout">
              <b>为什么曲线阶段就用真实流动性？</b>聚合器与行情工具只读取 <InlineCode>PoolManager</InlineCode> 的原生 <InlineCode>Swap</InlineCode> 事件；如果曲线阶段用自定义记账模拟成交，事件金额为 0，代币在外部工具里就查不到成交记录。Xflare 让曲线阶段本身就跑在真实 v4 流动性上：代价是全部供应从发射起就锁进池子（这正是“永不撤池”的保证），收益是从第一笔交易起就与 Uniswap v4 生态和索引器兼容。部分聚合器仍可能对自定义 hook 显示“未知合约 / Hook 风险”提示，这是 v4 hook 的通用提示，不影响成交索引。
            </div>
          </section>

          {/* ============================================================ economics */}
          <section id="economics">
            <h2>代币经济</h2>
            <h3>供应分配</h3>
            <div className="docs-table-wrap"><table className="docs-table">
              <thead>
                <tr><th>项目</th><th>数量</th><th>占比</th><th>说明</th></tr>
              </thead>
              <tbody>
                <tr><td>曲线销售</td><td>793,100,000</td><td>79.31%</td><td>全部从发射起就存入真实 v4 池的单边流动性中，任何人按同一条曲线买入；累计售出 793.1M 时标记迁移</td></tr>
                <tr><td>永久锁定流动性</td><td>206,900,000</td><td>20.69%</td><td>与曲线销售代币一起存在同一个单边仓位中；迁移时作为池内剩余代币继续永久锁定，永无提款函数</td></tr>
                <tr><td>团队 / 顾问 / 预售</td><td>0</td><td>0%</td><td>不存在任何预留、解锁或白名单额度</td></tr>
              </tbody>
            </table></div>

            <h3>交易税与分账（单位 ppm）</h3>
            <p>
              总税率 <InlineCode>totalTaxPpm</InlineCode> 只能在六个档位中选择；创作者费用比例 <InlineCode>creatorFeePpm</InlineCode> 由税率档位唯一决定（<InlineCode>5000 + (totalTaxPpm − 10000) × 3 ÷ 4</InlineCode>，0.3% 档为 0），其余全部是协议费用。参数全部在合约里以 ppm（百万分之一）定点表示，0.875% 这类值也能精确表达。
            </p>
            <div className="docs-table-wrap"><table className="docs-table">
              <thead>
                <tr><th>总税率</th><th>totalTaxPpm</th><th>创作者费用</th><th>creatorFeePpm</th><th>协议费用</th><th>protocolFeePpm</th></tr>
              </thead>
              <tbody>
                {taxRows.map((r) => (
                  <tr key={r.total}>
                    <td>{r.label === '无税' ? '0.3%（基础档）' : `${r.total}%`}</td>
                    <td className="mono">{Math.round(r.total * 10000)}</td>
                    <td>{r.creator}%</td>
                    <td className="mono">{Math.round(r.creator * 10000)}</td>
                    <td>{r.protocol}%</td>
                    <td className="mono">{Math.round(r.protocol * 10000)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <p>
              创作者费用 <strong>不会全部进入回购桶</strong>。创建者需要设置 <InlineCode>buybackBps</InlineCode>（0–10000，BPS = 万分之一），表示创作者费用中用于回购销毁的比例，例如 5000 表示 50%：
            </p>
            <Code>{`effectiveBuybackPct = creatorFeePct × buybackBps ÷ 10000

每笔交易的税费去向：
  gross × totalTaxPpm        → 交易税
    ├─ creatorFeePpm 部分    → 创作者费用池
    │    ├─ buybackBps 部分  → 回购桶（任何地址可触发 executeBuyback）
    │    └─ 剩余部分         → 按 receivers 的 bps 分配给各接收人
    └─ 其余部分              → 协议费用（treasury 领取）`}</Code>
            <p>
              接收人 1–5 个，<InlineCode>receiverBps</InlineCode> 之和必须恰好等于 10000；第 1 个接收人缺省为创建者本人。接收人可随时调用 <InlineCode>claimCreatorFees()</InlineCode> 领取属于自己的待领份额（任何人都可以代调用，但资金只会按比例直接转给各接收人地址）。协议费用由 <InlineCode>claimProtocolFees()</InlineCode> 发送到 <InlineCode>treasury</InlineCode>。
            </p>
            <h3>首次买入（opening buy）</h3>
            <p>
              创建者可以在创建交易中先买入最多 <strong>50,000,000 枚（总量 5%）</strong>，称为 opening buy。它在流动性注入之后作为一笔<strong>真实的 v4 池子 swap</strong> 原子执行，成本和普通买入一样计税（<InlineCode>quoteOpeningBuy(tokensOut)</InlineCode> 返回含税总额并带极小安全余量），并且<strong>不受</strong>防抢购窗口的累计上限约束；其余买家仍受防抢购上限限制。OKB 交易对在创建交易里通过 <InlineCode>msg.value</InlineCode> 支付并退还多余部分，不足则 <InlineCode>BadValue</InlineCode>；ERC-20 交易对需要先授权 Factory 并转入 hook，此时 <InlineCode>msg.value</InlineCode> 必须为 0。
            </p>
          </section>

          {/* ============================================================ flywheel */}
          <section id="flywheel">
            <h2>回购销毁飞轮</h2>
            <p>
              Xflare 不发行平台币，也不做流动性挖矿。取而代之的是一台<strong>由真实交易税驱动的回购销毁飞轮</strong>：每一笔买入、卖出都会收税，创作者费用中按 <InlineCode>buybackBps</InlineCode> 切出的部分进入合约的 <InlineCode>buybackBucket</InlineCode>。
            </p>
            <Code>{`一笔交易成交
  → 收取交易税（totalTaxPpm）
    → 创作者费用（creatorFeePpm）
      → buybackBps 部分累计进 buybackBucket
  → 任何人调用 executeBuyback()
    → 回购桶余额全部用于在该代币的真实 v4 池中买入本代币（免税，曲线阶段与迁移后同一池子）
    → 买到的代币直接发送到 0x000000000000000000000000000000000000dEaD
    → 代币永久离开流通，总供应不变但可售供给减少`}</Code>
            <ul>
              <li><strong>无需许可</strong>：没有 keeper、没有管理员开关，回购一旦满足最小金额任何人都可以触发；抢跑回购没有意义，因为结果对所有人一致。</li>
              <li><strong>正反馈</strong>：回购本身在真实池中买入，会推高价格；价格越高，持币者越多，交易越活跃，交易税与回购桶增长越快。</li>
              <li><strong>数据透明</strong>：每个代币的累计回购金额、销毁数量、回购次数、回购桶待触发余额都会实时展示在 <Link to="/flywheel" style={{ color: 'var(--accent)' }}>飞轮页</Link> 与代币页。</li>
              <li><strong>覆盖全平台</strong>：Xflare 不发行平台币，因此飞轮聚合展示<strong>所有已发射代币</strong>的回购销毁数据，按币种以 <InlineCode>pair.usd</InlineCode> 折算为美元展示。</li>
            </ul>
            <div className="callout">
              <b>风险提示：</b>回购销毁会减少流通供给并可能推高价格，但不会创造价值，也无法保证价格上涨。若市场持续卖出，价格仍可能下跌。请阅读 <Link to="/risks" style={{ color: 'var(--accent)' }}>风险提示</Link>。
            </div>
          </section>

          {/* ============================================================ antisniper */}
          <section id="antisniper">
            <h2>防抢购保护</h2>
            <p>
              Xeno 系发射台常见机器人狙击：上线第一秒用脚本扫光低价筹码。Xflare 在合约层加入可选的 <InlineCode>antiSniperSeconds</InlineCode> 窗口（0 / 30 / 60 / 120 秒），在窗口内普通买入的<strong>累计</strong>数量被一个随时间线性放宽的上限约束：
            </p>
            <Code>{`cap(t) = 5,000,000 + (793,100,000 − 5,000,000) × elapsed ÷ antiSniperSeconds

elapsed = min(now − launchedAt, antiSniperSeconds)
窗口内累计普通买入量 + 本次买入量 > cap(t)  →  revert AntiSniperLimit`}</Code>
            <ul>
              <li>开盘瞬间最多只能买入 5,000,000 枚（总量 0.5%），随后线性放宽，窗口结束时上限达到 793,100,000 枚（等于不再限制）。</li>
              <li><strong>窗口内禁止通过买入触发迁移</strong>：即使某个买入净额足够填满曲线，只要仍在防抢购窗口内就会 revert；窗口结束后第一笔跨线买入可以正常原子迁移。</li>
              <li><strong>opening buy 与回购不受限制</strong>：创建者的首买是预先披露的、有 5% 硬上限；回购销毁只会减少流通，不属于抢购。</li>
              <li><InlineCode>maxBuyQuote()</InlineCode> 在窗口内报价时会额外乘以 0.9999 的安全余量，前端用它提示当前可买上限，避免用户交易到一半因区块时间推进而失败。</li>
              <li>窗口结束后或代币已迁移时，<InlineCode>maxBuyQuote()</InlineCode> 返回 <InlineCode>(type(uint256).max, false)</InlineCode>，不再有任何限购。</li>
            </ul>
          </section>

          {/* ============================================================ modes */}
          <section id="modes">
            <h2>运行模式与网络</h2>
            <p>
              Xflare 的前端与后端共用一套数据契约，生产环境直接连接 <strong>X Layer 主网（Chain ID {chainId}）</strong>：后端负责链上事件索引与只读查询，交易、发射、回购与领取全部由你的钱包在前端完成签名并广播。
            </p>
            <div className="docs-table-wrap"><table className="docs-table">
              <thead>
                <tr><th>维度</th><th>X Layer 主网（正式环境）</th><th>本地开发网络（可选）</th></tr>
              </thead>
              <tbody>
                <tr><td>启用方式</td><td><InlineCode>.env</InlineCode> 配置 <InlineCode>FACTORY_ADDRESS</InlineCode>、<InlineCode>RPC_URL</InlineCode>、<InlineCode>CHAIN_ID=196</InlineCode>、<InlineCode>START_BLOCK</InlineCode></td><td>未配置 <InlineCode>FACTORY_ADDRESS</InlineCode>，或将其设为 <InlineCode>none</InlineCode> 时启动本地开发引擎</td></tr>
                <tr><td>数据来源</td><td>从 X Layer RPC 扫描 FlareFactory 的 LaunchCreated 事件，按 FlareHook 的 FlareTrade / FlareOpeningBuy / FlareBuyback 事件回填每笔成交与回购，并以链上 view（<InlineCode>getLaunch</InlineCode> / <InlineCode>quoteBuy</InlineCode> / <InlineCode>quoteSell</InlineCode>）同步实时状态</td><td>本地开发引擎与内置示例数据，仅用于开发调试</td></tr>
                <tr><td>钱包</td><td>OKX Wallet / MetaMask 等注入式钱包，自动切换到 Chain ID {chainId}</td><td>本地开发钱包（私钥保存在浏览器 localStorage），无需安装钱包</td></tr>
                <tr><td>交易 / 发射 / 领取</td><td>前端用 ethers 调用 <InlineCode>FlareFactory.createLaunch</InlineCode>、<InlineCode>FlareRouter.swapExactIn</InlineCode> 与 hook 的领取 / 回购函数；写操作全部在钱包中完成</td><td>写入本地开发引擎，不广播到主网</td></tr>
                <tr><td>签名</td><td>浏览器钱包 EIP-191（personal_sign）</td><td>EIP-191（本地开发钱包或浏览器钱包）</td></tr>
                <tr><td>条款与承诺</td><td>服务端用 <InlineCode>verifyMessage</InlineCode> 验签并记录到 <InlineCode>DATA_DIR</InlineCode></td><td>同左</td></tr>
              </tbody>
            </table></div>
            <h3>主网配置与自托管部署</h3>
            <Code>{`# 1) 编译、测试并部署合约（Hardhat，需要 Node 22）
cd contracts
npx hardhat compile
npx hardhat test
npx hardhat run scripts/deploy-v4.js --network xlayer   # 需在根目录 .env 配置 DEPLOYER_PRIVATE_KEY；自动导出 ABI 与部署记录

# 2) 在项目根目录 .env 写入主网配置
FACTORY_ADDRESS=0x你的FlareFactory地址
FLARE_ROUTER_ADDRESS=0x你的FlareRouter地址
RPC_URL=https://xlayerrpc.okx.com                     # X Layer 主网，Chain ID 196
CHAIN_ID=196
START_BLOCK=79939012                                  # 填写部署区块，加快首次扫描

# 3) 启动后端
node server/server.js
# 访问 http://localhost:8787 ，右上角网络徽标会显示 X LAYER 主网`}</Code>
            <p>
              主网模式下 <InlineCode>server/live.js</InlineCode> 的索引器会定期扫描 <InlineCode>LaunchCreated</InlineCode> 事件发现新代币，拉取每个 FlareHook 的 <InlineCode>FlareTrade</InlineCode>、<InlineCode>FlareBuyback</InlineCode> 等事件生成 K 线、成交、持有人与回购数据，并以链上 view 调用获取实时价格与曲线状态。公共 RPC 对 <InlineCode>eth_getLogs</InlineCode> 的区块范围有限制时，索引器会自动缩小分块并对瞬时网络错误退避重试。
            </p>
            <p>
              如需在本地调试界面，可在启动时用 <InlineCode>FACTORY_ADDRESS=none</InlineCode> 临时切换到本地开发网络，其余配置与主网完全一致。
            </p>
            <p>
              环境变量一览：<InlineCode>PORT</InlineCode>（默认 8787）、<InlineCode>HOST</InlineCode>、<InlineCode>FACTORY_ADDRESS</InlineCode>、<InlineCode>FLARE_ROUTER_ADDRESS</InlineCode>、<InlineCode>RPC_URL</InlineCode>、<InlineCode>START_BLOCK</InlineCode>、<InlineCode>OKB_USD</InlineCode>、<InlineCode>CHAIN_ID</InlineCode>（默认 196）、<InlineCode>DATA_DIR</InlineCode>（签名记录与索引缓存目录，默认 <InlineCode>server/data</InlineCode>）、<InlineCode>DEEPSEEK_API_KEY</InlineCode> / <InlineCode>DEEPSEEK_MODEL</InlineCode>（可选的 AI 生成介绍）。所有变量既可以写成系统环境变量，也可以写在项目根目录 <InlineCode>.env</InlineCode> 或 <InlineCode>server/.env</InlineCode> 中（真实环境变量优先级最高）。
            </p>
          </section>

          {/* ============================================================ contracts */}
          <section id="contracts">
            <h2>合约地址与 ABI</h2>
            <p>
              合约源码位于 <InlineCode>contracts/contracts/v4/</InlineCode>：<InlineCode>FlareFactory.sol</InlineCode>（工厂，同时是 hook 的部署者与 owner）、<InlineCode>FlareHook.sol</InlineCode>（Uniswap v4 hook：单边流动性、曲线镜像、税费、回购与领取）、<InlineCode>FlareRouter.sol</InlineCode>（exact-input 路由器），以及 <InlineCode>LaunchToken.sol</InlineCode> 与 <InlineCode>libraries/CurveMath.sol</InlineCode>、<InlineCode>IFlareFactory.sol</InlineCode>。使用 Solidity 0.8.26（cancun）、optimizer runs = 1、viaIR。编译产物 ABI 会由部署脚本同步导出到 <InlineCode>server/abi/abi.json</InlineCode> 与 <InlineCode>app/src/contracts/abi.json</InlineCode>。
            </p>
            <div className="docs-table-wrap"><table className="docs-table">
              <thead>
                <tr><th>名称</th><th>地址 / 值</th><th>说明</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td>FlareFactory</td>
                  <td className="mono" style={{ wordBreak: 'break-all' }}>
                    {factory ? (
                      <span className="row gap-sm"><span>{factory}</span><CopyButton text={factory} className="btn btn-ghost btn-icon" title="复制地址" /></span>
                    ) : (
                      '未配置（本地开发环境）'
                    )}
                  </td>
                  <td>发射入口：<InlineCode>createLaunch</InlineCode> 创建代币、初始化 v4 池、注入单边流动性并执行可选的首次买入；生产环境通过 <InlineCode>FACTORY_ADDRESS</InlineCode> 注入</td>
                </tr>
                <tr>
                  <td>FlareHook</td>
                  <td className="mono" style={{ wordBreak: 'break-all' }}>
                    {(config && config.hook) || '—'}
                  </td>
                  <td>每个代币共享的 v4 hook（flags 0xCC）：唯一流动性提供者、税费与回购账本、报价与状态视图</td>
                </tr>
                <tr>
                  <td>FlareRouter</td>
                  <td className="mono" style={{ wordBreak: 'break-all' }}>
                    {(config && config.router) || '—'}
                  </td>
                  <td>前端买卖使用的 exact-input 路由器：<InlineCode>swapExactIn(key, zeroForOne, amountIn, minOut, recipient)</InlineCode></td>
                </tr>
                <tr>
                  <td>Uniswap v4 PoolManager</td>
                  <td className="mono" style={{ wordBreak: 'break-all' }}>{(config && config.poolManager) || '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32'}</td>
                  <td>X Layer 主网上官方部署的 v4 核心合约：所有池子、流动性、Swap 事件与 ERC-6909 claim 都在这里</td>
                </tr>
                <tr>
                  <td>LaunchToken</td>
                  <td className="mono">每个发射独立部署</td>
                  <td>固定总量 1,000,000,000 枚的 ERC-20，部署时全部铸造给 FlareHook，随后作为单边流动性进入 v4 池</td>
                </tr>
                <tr>
                  <td>协议金库 treasury</td>
                  <td className="mono" style={{ wordBreak: 'break-all' }}>{treasury}</td>
                  <td>协议费用的接收地址</td>
                </tr>
                <tr><td>Chain ID</td><td className="mono">{chainId}</td><td>{chainId === 196 ? 'X Layer 主网（测试网为 195）' : config ? config.chainName : 'X Layer'}</td></tr>
                <tr><td>RPC</td><td className="mono" style={{ wordBreak: 'break-all' }}>{config ? config.rpcUrl : 'https://rpc.xlayer.tech'}</td><td>主网公共 RPC</td></tr>
                <tr><td>区块浏览器</td><td className="mono">{(config && config.explorer) || 'https://www.oklink.com/xlayer'}</td><td>OKLink X Layer</td></tr>
              </tbody>
            </table></div>

            <h3>核心接口</h3>
            <Code>{`// FlareFactory.sol
function createLaunch(LaunchParams calldata params) external payable returns (address token, address hook);
event LaunchCreated(address indexed token, address indexed launch, address indexed creator, bytes32 poolId,
                    string name, string symbol, string metadataURI, uint256 raiseAmount, uint256 openingBuyQuote, uint256 launchTime);

// FlareRouter.sol —— 所有买卖都经路由器进入原生 v4 池（exact input）
function swapExactIn(PoolKey calldata key, bool zeroForOne, uint256 amountIn, uint256 minOut, address recipient)
    external payable returns (uint256 amountOut);

// FlareHook.sol —— 每个代币的流动性、税费、回购与视图
function getLaunch(address token) external view returns (LaunchView memory);
function poolKeyOf(address token) external view returns (PoolKey memory);
function quoteBuy(address token, uint256 quoteIn) external view returns (uint256 tokensOut, uint256 fee, bool crossesMigration, bool alreadyMigrated);
function quoteSell(address token, uint256 tokensIn) external view returns (uint256 quoteOut, uint256 fee);
function quoteOpeningBuy(address token, uint256 tokensOut) external view returns (uint256 quoteIn);
function maxBuyQuote(address token) external view returns (uint256 maxQuoteIn, bool limited);

function executeBuyback(PoolKey calldata key) external returns (uint256 tokensBurned);   // 任何人可调用，免税
function claimCreatorFees(PoolKey calldata key) external returns (uint256 total);       // 任何人可调用，按接收人比例直接发放
function claimProtocolFees(PoolKey calldata key) external returns (uint256 amount);     // 发送到 treasury`}</Code>
            <p>
              <InlineCode>getLaunch</InlineCode> 返回发射的全部状态：创作者、代币、报价资产与精度、募资目标、税率与分账参数、虚拟储备 <InlineCode>vQuote0 / vQuote / vTokens</InlineCode>、曲线已售 <InlineCode>curveSold</InlineCode>、池内真实储备 <InlineCode>poolQuote / poolTokens</InlineCode>、各级费用与待领金额、回购统计、锁定仓位 <InlineCode>liquidity / tickLower / tickUpper</InlineCode>、当前 <InlineCode>sqrtPriceX96</InlineCode>、价格、迁移进度与防抢购上限。只读辅助函数还包括 <InlineCode>getReceivers(token)</InlineCode>、<InlineCode>pendingCreatorOf(token, wallet)</InlineCode>、<InlineCode>priceWad(token)</InlineCode>、<InlineCode>progressBps(token)</InlineCode>、<InlineCode>antiSniperCapAt(token, elapsed)</InlineCode>。
            </p>
            <p>
              事件：<InlineCode>FlareLaunchRegistered</InlineCode>、<InlineCode>FlareSynced</InlineCode>（单边流动性注入完成）、<InlineCode>FlareOpeningBuy</InlineCode>、<InlineCode>FlareTrade</InlineCode>（kind：0 买入 / 1 卖出 / 3 首次买入）、<InlineCode>FlareMigrated</InlineCode>、<InlineCode>FlareBuyback</InlineCode>、<InlineCode>FlareCreatorClaimed</InlineCode>、<InlineCode>FlareProtocolClaimed</InlineCode>；所有成交同时对应 <InlineCode>PoolManager</InlineCode> 的原生 <InlineCode>Swap</InlineCode> 事件。写操作带 <InlineCode>nonReentrant</InlineCode> 与重入保护，自定义错误包括 <InlineCode>AntiSniperLimit</InlineCode>、<InlineCode>SlippageExceeded</InlineCode>、<InlineCode>PartialFill</InlineCode>、<InlineCode>OnlyExactInput</InlineCode>、<InlineCode>ZeroAmount</InlineCode>、<InlineCode>BadValue</InlineCode> 等，前端已对常见错误做中文映射。
            </p>
            <p>
              元数据以 <InlineCode>data:application/json;base64,…</InlineCode> 形式保存在链上（上限 100,000 字节），包含名称、符号、描述、图片与社交链接；没有图片时使用 <InlineCode>/api/avatar/:seed.svg</InlineCode> 动态生成的原创抽象头像。代币合约地址可通过 Factory 的 <InlineCode>LaunchCreated</InlineCode> 事件获得，也可在代币页直接复制。
            </p>
          </section>

          {/* ============================================================ faq */}
          <section id="faq" style={{ borderBottom: 'none' }}>
            <h2>常见问题</h2>
            <h3>Xflare 是 Xeno 的复制品吗？</h3>
            <p>
              不是。Xflare 借鉴了“联合曲线 + 迁移 + 回购销毁”这一被市场验证的发射台范式，但品牌、界面、合约、经济参数与实现均为原创：自研 FlareHook 让曲线阶段直接跑在真实 Uniswap v4 单边流动性上（同一池、永不撤池），EIP-191 签名取代 ML-DSA 后量子签名，不发行平台币，条款与数据口径全部重写。Xeno 的任何商标、素材与代码均未被使用。
            </p>
            <h3>为什么条款签名不用 Xeno 的 ML-DSA 后量子签名？</h3>
            <p>
              ML-DSA（Dilithium）在抗量子方向上有前瞻性，但主流 EVM 钱包不支持、X Layer 没有对应预编译，无法在链上校验，也会把没有专用插件的普通用户挡在门外。Xflare 使用 EIP-191 <InlineCode>personal_sign</InlineCode>：任何 X Layer 钱包都能签，服务端与合约都能恢复地址，体验与安全性经过十年验证。你可以在 <Link to="/verify" style={{ color: 'var(--accent)' }}>签名验证页</Link> 亲自验证任意签名。
            </p>
            <h3>创建者能撤池或跑路吗？</h3>
            <p>
              不能。每个代币的流动性以单边仓位形式由 <InlineCode>FlareHook</InlineCode> 在 <InlineCode>PoolManager</InlineCode> 内持有，hook 只提供工厂在发射时注入一次流动性的入口，没有任何移除流动性、提款、治理或升级函数；Factory 除了更新协议金库地址外也没有其他管理权限。创建者拥有的只是自己花钱买到的代币以及按规则分配的创作者费用。
            </p>
            <h3>代币价格是如何形成的？</h3>
            <p>
              每个代币的价格完全由原生 Uniswap v4 池中的单边流动性决定，没有订单簿，也没有人工做市，曲线阶段与迁移后共用同一个池子和同一条价格曲线。早期价格较低、波动较大：买入推动价格上升，卖出使其下降。页面上的价格与市值由链上最新成交与池子状态计算得出，通常有数秒延迟；在行情剧烈波动时，实际成交价格请以钱包确认页与链上记录为准。
            </p>
            <h3>“回购销毁”会增加我的收益吗？</h3>
            <p>
              回购销毁会把代币从流通中移除，在需求不变时有利于价格，但它不是分红、不是固定收益，也不保证价格上涨。所有代币都可能归零，请只用可以承受完全损失的资金参与。
            </p>
            <h3>支持哪些交易对？</h3>
            <p>
              每个代币在发射时选择一个计价资产并终身不变。当前配置支持 {pairs.length || 11} 个交易对：{pairs.length ? pairs.map((p) => p.symbol).join('、') : 'OKB、USDC、USD₮0、USDG、WOKB、wNVDAx、wTSLAx、wSPYx、wQQQx、wMSTRx、wSPCXx'}。其中原生 OKB 交易对优先，其余为 ERC-20 交易对；具体可用交易对与流动性以 Factory 配置及链上实际部署为准，美元折算基于参考价格，仅供参考。
            </p>
            <h3>我可以在本地或测试网运行吗？</h3>
            <p>
              可以。在本地 Hardhat 网络中部署时，需要先部署一个提供真实 v4 行为的 PoolManager（仓库内 <InlineCode>contracts/scripts/smoke-v4-fork.js</InlineCode> 演示了如何在 X Layer 主网 fork 上直接使用官方 PoolManager 跑通完整流程）；把 <InlineCode>FACTORY_ADDRESS</InlineCode>、<InlineCode>FLARE_ROUTER_ADDRESS</InlineCode> 与 <InlineCode>RPC_URL</InlineCode>、<InlineCode>CHAIN_ID</InlineCode> 传给 <InlineCode>server.js</InlineCode> 即可在本地运行与主网一致的流程。X Layer 测试网 Chain ID 为 195，RPC 为 <InlineCode>https://testrpc.xlayer.tech</InlineCode>。最省事的方式是设置 <InlineCode>FACTORY_ADDRESS=none</InlineCode> 启动本地开发引擎来调试界面。
            </p>
            <div className="card card-pad" style={{ marginTop: 22, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 260px' }}>
                <h3 style={{ margin: '0 0 4px', fontSize: 17 }}>准备好发射第一个代币了吗？</h3>
                <p style={{ margin: 0, color: 'var(--text-2)', fontSize: 13.5 }}>四步表单，不需要写一行代码。连接钱包，几分钟内完成主网发射并开始交易。</p>
              </div>
              <Link to="/launch" className="btn btn-primary">
                立即发射 <IconArrowRight size={16} />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
