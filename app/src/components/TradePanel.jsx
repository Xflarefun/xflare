import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserProvider, formatUnits, parseUnits } from 'ethers';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { getInjected, ensureXLayer, handleWalletError } from '../lib/wallet.js';
import { routerContract, erc20Contract, MaxUint256, friendlyTxError } from '../lib/contracts.js';
import { fmtAmount, fmtPriceWad, fmtPct, trimZeros } from '../lib/format.js';
import { IconAlert, IconInfo, IconZap, IconCheckCircle } from './Icons.jsx';

const SLIPPAGE_OPTS = [
  { bps: 50, label: '0.5%' },
  { bps: 100, label: '1%' },
  { bps: 200, label: '2%' },
  { bps: 500, label: '5%' },
];

function cleanDecimal(s) {
  const v = String(s || '').replace(/[^\d.]/g, '');
  const parts = v.split('.');
  if (parts.length === 1) return parts[0];
  return parts[0] + '.' + parts.slice(1).join('').slice(0, 18);
}

function amountToInput(raw, decimals) {
  if (raw === null || raw === undefined) return '';
  try {
    return trimZeros(formatUnits(BigInt(raw), decimals));
  } catch (_) {
    return '';
  }
}

export default function TradePanel({ detail, pair, onTraded, explorer }) {
  const { config, wallet, toast } = useApp();
  const isLive = config && config.mode === 'live';
  const tokenDecimals = 18;
  const pairDecimals = pair.decimals;
  const [side, setSide] = useState('buy');
  const [amountStr, setAmountStr] = useState('');
  const [quote, setQuote] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState(null);
  const [slippage, setSlippage] = useState(100);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [balances, setBalances] = useState({ pair: null, token: null });
  const [lastTx, setLastTx] = useState(null);
  const stepRef = useRef(null);

  const rawAmount = useMemo(() => {
    if (!amountStr || !/^\d*\.?\d+$/.test(amountStr)) return null;
    try {
      const v = parseUnits(amountStr, side === 'buy' ? pairDecimals : tokenDecimals);
      return v > 0n ? v : null;
    } catch (_) {
      return null;
    }
  }, [amountStr, side, pairDecimals]);

  const refreshBalances = useCallback(async () => {
    if (!wallet || !wallet.address) {
      setBalances({ pair: null, token: null });
      return;
    }
    try {
      if (!isLive) {
        const pf = await api.portfolio(wallet.address);
        const b = (pf.balances || []).find((x) => x.address.toLowerCase() === pair.address.toLowerCase());
        const h = (pf.holdings || []).find((x) => x.token.toLowerCase() === detail.address.toLowerCase());
        setBalances({ pair: b ? BigInt(b.balance) : null, token: h ? BigInt(h.balance) : null });
      } else {
        const inj = getInjected();
        if (!inj) return;
        const provider = new BrowserProvider(inj.provider);
        let pbal = 0n;
        if (pair.kind === 'native') pbal = await provider.getBalance(wallet.address);
        else pbal = await erc20Contract(pair.address, provider).balanceOf(wallet.address);
        const tbal = await tokenContract(detail.address, provider).balanceOf(wallet.address);
        setBalances({ pair: pbal, token: tbal });
      }
    } catch (_) {
      // keep previous balances
    }
  }, [wallet, isLive, pair, detail.address]);

  useEffect(() => {
    setBalances({ pair: null, token: null });
    refreshBalances();
  }, [refreshBalances]);

  // reset input when switching side
  const switchSide = (next) => {
    if (next === side) return;
    setSide(next);
    setAmountStr('');
    setQuote(null);
    setQuoteError(null);
    setResult(null);
    setLastTx(null);
  };

  // debounced quote
  useEffect(() => {
    if (rawAmount === null) {
      setQuote(null);
      setQuoteError(null);
      setQuoteLoading(false);
      return undefined;
    }
    let cancelled = false;
    setQuoteLoading(true);
    setQuoteError(null);
    const timer = setTimeout(async () => {
      try {
        const q = await api.quote({
          token: detail.address,
          side,
          amount: rawAmount.toString(),
          wallet: wallet && wallet.address ? wallet.address : undefined,
        });
        if (cancelled) return;
        setQuote(q);
        setQuoteError(null);
        if (q.balance !== undefined && q.balance !== null && side === 'buy') {
          setBalances((b) => ({ ...b, pair: BigInt(q.balance) }));
        }
        if (q.holderBalance !== undefined && q.holderBalance !== null && side === 'sell') {
          setBalances((b) => ({ ...b, token: BigInt(q.holderBalance) }));
        }
      } catch (e) {
        if (cancelled) return;
        setQuote(null);
        setQuoteError(e.message || '无法获取报价');
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [detail.address, side, rawAmount, wallet]);

  const unitBalance = side === 'buy' ? balances.pair : balances.token;
  const unitDecimals = side === 'buy' ? pairDecimals : tokenDecimals;
  const unitSymbol = side === 'buy' ? pair.symbol : detail.symbol;

  const setPercent = (pct) => {
    if (unitBalance === null || unitBalance === undefined) return;
    let raw = (unitBalance * BigInt(pct)) / 100n;
    if (side === 'buy' && isLive && pair.kind === 'native' && pct === 100) {
      const reserve = 10n ** 16n * 5n; // keep 0.005 OKB for gas
      raw = raw > reserve ? raw - reserve : 0n;
    }
    setAmountStr(amountToInput(raw, unitDecimals));
    setResult(null);
  };

  const outRaw = quote ? BigInt(side === 'buy' ? quote.tokensOut : quote.quoteOut) : 0n;
  const minOut = useMemo(() => {
    if (!quote) return 0n;
    return (outRaw * BigInt(10000 - slippage)) / 10000n;
  }, [quote, outRaw, slippage]);

  const blocked = !!(quote && quote.antiSniperBlocked);
  const canSubmit = !!wallet && rawAmount !== null && !!quote && !blocked && !submitting && !quoteLoading;

  const submit = async () => {
    if (!wallet) {
      toast('请先连接钱包', 'err');
      return;
    }
    if (!canSubmit) return;
    setSubmitting(true);
    setResult(null);
    setLastTx(null);
    try {
      if (!isLive) {
        const res = await api.trade({
          token: detail.address,
          wallet: wallet.address,
          side,
          amount: rawAmount.toString(),
          minOut: minOut.toString(),
        });
        if (side === 'buy') {
          setResult({
            type: 'ok',
            text: `买入成功：支付 ${fmtAmount(rawAmount, pairDecimals, 5)} ${pair.symbol}，获得 ${fmtAmount(res.tokensOut, 18, 5)} ${detail.symbol}${res.migratedNow ? '；🎉 本次交易触发了迁移，流动性已永久锁定' : ''}`,
          });
        } else {
          setResult({
            type: 'ok',
            text: `卖出成功：卖出 ${fmtAmount(rawAmount, 18, 5)} ${detail.symbol}，收到 ${fmtAmount(res.quoteOut, pairDecimals, 5)} ${pair.symbol}（税费 ${fmtAmount(res.fee, pairDecimals, 5)}）`,
          });
        }
        toast(side === 'buy' ? '买入成交' : '卖出成交', 'ok');
        setAmountStr('');
        setQuote(null);
      } else {
        const inj = getInjected();
        if (!inj) throw new Error('未检测到浏览器钱包');
        await ensureXLayer(inj.provider);
        const provider = new BrowserProvider(inj.provider);
        const signer = await provider.getSigner(wallet.address);
        const routerAddr = config && config.router;
        if (!routerAddr) throw new Error('未配置 FlareRouter 路由器地址（FLARE_ROUTER_ADDRESS）');
        if (!detail.poolKey) throw new Error('该代币不是 Uniswap v4 标准，无法通过路由器交易');
        const router = routerContract(routerAddr, signer);
        const key = {
          currency0: detail.poolKey.currency0,
          currency1: detail.poolKey.currency1,
          fee: detail.poolKey.fee,
          tickSpacing: detail.poolKey.tickSpacing,
          hooks: detail.poolKey.hooks,
        };
        let tx;
        if (side === 'buy') {
          const zeroForOne = !!detail.quoteIs0;
          if (pair.kind === 'native') {
            tx = await router.swapExactIn(key, zeroForOne, rawAmount, minOut, wallet.address, { value: rawAmount });
          } else {
            const erc = erc20Contract(pair.address, signer);
            const allowance = await erc.allowance(wallet.address, routerAddr);
            if (allowance < rawAmount) {
              toast(`先在钱包中授权 ${pair.symbol}…`, 'info');
              const at = await erc.approve(routerAddr, MaxUint256);
              await at.wait();
            }
            tx = await router.swapExactIn(key, zeroForOne, rawAmount, minOut, wallet.address);
          }
        } else {
          const zeroForOne = !detail.quoteIs0;
          const tok = erc20Contract(detail.address, signer);
          const allowance = await tok.allowance(wallet.address, routerAddr);
          if (allowance < rawAmount) {
            toast(`先在钱包中授权 ${detail.symbol}…`, 'info');
            const at = await tok.approve(routerAddr, MaxUint256);
            await at.wait();
          }
          tx = await router.swapExactIn(key, zeroForOne, rawAmount, minOut, wallet.address);
        }
        setResult({ type: 'info', text: '交易已提交，等待 X Layer 确认…' });
        const receipt = await tx.wait();
        setLastTx(receipt && receipt.hash ? receipt.hash : tx.hash);
        setResult({ type: 'ok', text: `交易已上链确认（区块 ${receipt.blockNumber}）。索引器会在几秒内同步。` });
        toast('交易已确认', 'ok');
        setAmountStr('');
        setQuote(null);
      }
      await refreshBalances();
      if (onTraded) onTraded();
    } catch (e) {
      const msg = isLive ? friendlyTxError(e) : e.message || String(e);
      setResult({ type: 'err', text: msg });
      toast(msg, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const priceImpact = quote && typeof quote.impactPct === 'number' ? Math.abs(quote.impactPct) : null;
  const feePct = quote && rawAmount ? Number((BigInt(quote.fee) * 1000000n) / (side === 'buy' ? rawAmount : BigInt(quote.grossOut || quote.quoteOut || '1'))) / 10000 : null;

  return (
    <div className="card trade-panel">
      <div className="side-switch" role="tablist">
        <button type="button" className={side === 'buy' ? 'active-buy' : ''} onClick={() => switchSide('buy')}>买入</button>
        <button type="button" className={side === 'sell' ? 'active-sell' : ''} onClick={() => switchSide('sell')}>卖出</button>
      </div>

      <div className="field">
        <div className="label">
          <span>{side === 'buy' ? `支付 ${pair.symbol}` : `卖出 ${detail.symbol}`}</span>
          <span className="opt">
            可用：{unitBalance === null ? '—' : fmtAmount(unitBalance, unitDecimals, 4)} {unitSymbol}
          </span>
        </div>
        <div className="amount-box">
          <input
            type="text"
            inputMode="decimal"
            placeholder="0.0"
            value={amountStr}
            onChange={(e) => {
              setAmountStr(cleanDecimal(e.target.value));
              setResult(null);
            }}
            aria-label="交易数量"
          />
          <button
            type="button"
            className="amount-max"
            onClick={() => setPercent(100)}
            disabled={!unitBalance}
            title="全部余额"
          >
            MAX
          </button>
          <span className="amount-suffix">{unitSymbol}</span>
        </div>
        <div className="quick-amounts">
          {[25, 50, 75, 100].map((p) => (
            <button type="button" key={p} onClick={() => setPercent(p)} disabled={!unitBalance || unitBalance === 0n}>
              {p === 100 ? '全部' : `${p}%`}
            </button>
          ))}
        </div>
      </div>

      <div className="quote-box">
        <div className="quote-row out">
          <span>{side === 'buy' ? '预计获得' : '预计收到'}</span>
          <b>
            {quote
              ? `${fmtAmount(outRaw, side === 'buy' ? tokenDecimals : pairDecimals, 5)} ${side === 'buy' ? detail.symbol : pair.symbol}`
              : quoteLoading
                ? '报价中…'
                : '—'}
          </b>
        </div>
        <div className="quote-row">
          <span>成交均价（{pair.symbol}）</span>
          <b>{quote ? fmtPriceWad(quote.execPriceWad) : '—'}</b>
        </div>
        <div className="quote-row">
          <span>交易税{quote && feePct !== null ? `（${trimZeros(feePct.toFixed(2))}%）` : ''}</span>
          <b className="dim">
            {quote ? `${fmtAmount(quote.fee, pairDecimals, 4)} ${pair.symbol}` : '—'}
          </b>
        </div>
        <div className="quote-row">
          <span>价格影响</span>
          <b className={priceImpact !== null && priceImpact > 5 ? 'down' : ''}>
            {priceImpact !== null ? `-${priceImpact.toFixed(2)}%` : '—'}
          </b>
        </div>
        <div className="quote-row">
          <span>最低收到（滑点 {SLIPPAGE_OPTS.find((s) => s.bps === slippage).label}）</span>
          <b className="dim">
            {quote ? `${fmtAmount(minOut, side === 'buy' ? tokenDecimals : pairDecimals, 4)} ${side === 'buy' ? detail.symbol : pair.symbol}` : '—'}
          </b>
        </div>
      </div>

      <div className="slippage-row">
        <span>滑点保护</span>
        <div className="slippage-opts">
          {SLIPPAGE_OPTS.map((s) => (
            <button key={s.bps} type="button" className={slippage === s.bps ? 'active' : ''} onClick={() => setSlippage(s.bps)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {quoteError && !quoteLoading ? (
        <div className="trade-alert err"><IconAlert size={15} /><span>{quoteError}</span></div>
      ) : null}

      {quote && blocked ? (
        <div className="trade-alert warn">
          <IconAlert size={15} />
          <span>
            {quote.limited && quote.maxQuoteIn && rawAmount > BigInt(quote.maxQuoteIn)
              ? `防抢购窗口内单笔最多买入 ${fmtAmount(quote.maxQuoteIn, pairDecimals, 4)} ${pair.symbol}，请减少数量后重试。`
              : '防抢购窗口内无法通过该笔交易触发迁移，请减少买入数量。'}
            {quote.maxQuoteIn && BigInt(quote.maxQuoteIn) > 0n ? ` 当前窗口上限约 ${fmtAmount(quote.maxQuoteIn, pairDecimals, 4)} ${pair.symbol}。` : ''}
          </span>
        </div>
      ) : null}

      {quote && !blocked && quote.crossesMigration ? (
        <div className="trade-alert info">
          <IconInfo size={15} />
          <span>这笔买入将跨过迁移线：全部在同一个真实 Uniswap v4 池中成交，并在同一笔交易内自动标记迁移，流动性保持永久锁定。</span>
        </div>
      ) : null}

      {detail.antiSniperActive && !detail.migrated && side === 'buy' && !blocked && quote ? (
        <div className="trade-alert info">
          <IconInfo size={15} />
          <span>防抢购窗口进行中：累计普通买入不得超过动态上限（开盘 500 万枚，随时间线性放宽）。</span>
        </div>
      ) : null}

      {result ? (
        <div className={`trade-alert ${result.type}`}>
          {result.type === 'ok' ? <IconCheckCircle size={15} /> : result.type === 'err' ? <IconAlert size={15} /> : <IconInfo size={15} />}
          <span>{result.text}</span>
        </div>
      ) : null}

      {lastTx && explorer ? (
        <a className="link-more" style={{ marginTop: 8, fontSize: 12.5 }} href={`${explorer}/tx/${lastTx}`} target="_blank" rel="noreferrer">
          在区块浏览器查看交易 ↗
        </a>
      ) : null}

      <button type="button" className={`btn btn-block trade-submit ${side === 'buy' ? 'btn-buy' : 'btn-sell'}`} disabled={!canSubmit} onClick={submit}>
        {submitting ? <span className="spinner" /> : <IconZap size={17} />}
        {submitting
          ? isLive ? '等待钱包确认…' : '撮合中…'
          : !wallet
            ? '请先连接钱包'
            : rawAmount === null
              ? '输入数量'
              : quoteLoading && !quote
                ? '获取报价中…'
                : blocked
                  ? '超出防抢购上限'
                  : `${side === 'buy' ? '买入' : '卖出'} ${detail.symbol}`
        }
      </button>

      <div className="hint" style={{ marginTop: 10, textAlign: 'center' }}>
        {isLive
          ? '交易由你的钱包签名并广播到 X Layer 主网，成交价格以链上为准。'
          : '当前为本地开发环境，交易由本地开发引擎处理，不会广播到 X Layer 主网。'}
        {pair.kind === 'native' ? '' : ` 本代币以 ${pair.symbol} 计价。`}
      </div>
    </div>
  );
}
