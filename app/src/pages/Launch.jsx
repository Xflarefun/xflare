import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrowserProvider, ZeroAddress, formatUnits, isAddress, parseUnits } from 'ethers';
import { api, apiUrl } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { getInjected, ensureXLayer } from '../lib/wallet.js';
import { flareFactoryContract, erc20Contract, MaxUint256, friendlyTxError } from '../lib/contracts.js';
import {
  launchEconomics,
  creatorFeePpm,
  E18,
  MAX_OPENING_BUY,
  ANTI_SNIPER_CHOICES,
  BPS as BPS_UNIT,
} from '../lib/curve.js';
import { TokenAvatar, CopyButton, shortAddress } from '../components/TokenBits.jsx';
import { fmtAmount, fmtPrice, fmtPriceWad, fmtUsd, parseAmount, trimZeros } from '../lib/format.js';
import {
  IconRocket,
  IconUpload,
  IconTrash,
  IconPlus,
  IconCheck,
  IconCheckCircle,
  IconAlert,
  IconInfo,
  IconArrowLeft,
  IconArrowRight,
  IconKey,
  IconLock,
  IconLoop,
  IconSparkles,
  IconZap,
} from '../components/Icons.jsx';

const STEPS = ['基础信息', '代币经济', '首买与接收人', '确认并签名'];
const MAX_RECEIVERS = 5;

const EMPTY_FORM = {
  name: '',
  symbol: '',
  description: '',
  image: '',
  website: '',
  twitter: '',
  telegram: '',
  pairSymbol: 'OKB',
  raiseAmount: '60',
  taxPpm: 30000,
  buybackBps: 5000,
  antiSniperSeconds: 60,
  openingBuyTokens: '0',
  receivers: [{ address: '', bps: 10000 }],
};

function byteLength(s) {
  try {
    return new TextEncoder().encode(String(s)).length;
  } catch (_) {
    return String(s).length;
  }
}

function fmtPair(raw, pair, digits = 5) {
  return `${fmtAmount(raw, pair.decimals, digits)} ${pair.symbol}`;
}

async function compressImage(file) {
  if (!file.type || !file.type.startsWith('image/')) throw new Error('请选择图片文件（PNG / JPG / SVG 等）');
  if (file.size > 8 * 1024 * 1024) throw new Error('图片不能超过 8MB');
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('无法解析这张图片'));
    im.src = dataUrl;
  });
  let dim = 256;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const scale = Math.min(1, dim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 1) * scale));
    const h = Math.max(1, Math.round((img.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0e0e0e';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of [0.86, 0.74, 0.6, 0.45]) {
      const out = canvas.toDataURL('image/jpeg', q);
      if (out.length <= 16000) return out;
    }
    dim = Math.round(dim * 0.75);
  }
  throw new Error('图片压缩后仍然过大，请换一张更简单的图片');
}

function bytesToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export default function Launch() {
  const navigate = useNavigate();
  const { config, wallet, toast, signText } = useApp();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [pairBalance, setPairBalance] = useState(null);
  const [signTs, setSignTs] = useState(() => Math.floor(Date.now() / 1000));
  const [signature, setSignature] = useState(null);
  const [signing, setSigning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [result, setResult] = useState(null);
  const [indexed, setIndexed] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(null);
  const fileRef = useRef(null);

  const pairs = config ? config.pairs : [];
  const pair = pairs.find((p) => p.symbol === form.pairSymbol) || pairs[0] || null;
  const taxChoices = config ? config.taxChoices : [];
  const isLive = config && config.mode === 'live';
  const tax = taxChoices.find((t) => t.totalTaxPpm === form.taxPpm) || null;

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
    setSubmitError(null);
  };

  const setField = (key, value) => set({ [key]: value });

  const aiInfo = config && config.ai ? config.ai : { enabled: false, model: null };
  const aiEnabled = !!aiInfo.enabled;

  const generateDescription = async () => {
    setAiError(null);
    if (!form.name.trim() || !form.symbol.trim()) {
      setAiError('请先填写代币名称与符号，AI 会据此撰写介绍');
      return;
    }
    if (form.description.trim() && typeof window !== 'undefined' && !window.confirm('已有介绍内容，AI 生成后会替换当前文本，是否继续？')) {
      return;
    }
    setAiLoading(true);
    try {
      const res = await api.aiDescribe({ name: form.name.trim(), symbol: form.symbol.trim(), description: form.description.trim() });
      setField('description', res.text);
      toast('AI 已生成项目介绍，可继续修改', 'ok');
    } catch (e) {
      const msg = (e && e.message) || 'AI 生成失败，请稍后重试';
      setAiError(msg);
      toast(msg, 'err');
    } finally {
      setAiLoading(false);
    }
  };

  const creator = wallet && wallet.address ? wallet.address : '';

  // keep default raise in sync with pair
  const onPickPair = (p) => {
    setForm((f) => ({ ...f, pairSymbol: p.symbol, raiseAmount: p.defaultRaise || '', openingBuyTokens: '0' }));
    setErrors({});
    setSubmitError(null);
  };

  // demo wallet pair balance (for opening buy hint)
  useEffect(() => {
    let cancelled = false;
    if (!creator || isLive || !pair) {
      setPairBalance(null);
      return undefined;
    }
    api
      .portfolio(creator)
      .then((pf) => {
        if (cancelled) return;
        const b = (pf.balances || []).find((x) => x.address.toLowerCase() === pair.address.toLowerCase());
        setPairBalance(b ? BigInt(b.balance) : null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [creator, isLive, pair, result]);

  const raiseRaw = useMemo(() => (pair ? parseAmount(form.raiseAmount, pair.decimals) : null), [form.raiseAmount, pair]);
  const openingRaw = useMemo(() => parseAmount(form.openingBuyTokens || '0', 18), [form.openingBuyTokens]);

  const econ = useMemo(() => {
    if (!pair || raiseRaw === null || raiseRaw <= 0n) return null;
    const opening = openingRaw !== null && openingRaw > 0n && openingRaw <= MAX_OPENING_BUY ? openingRaw : 0n;
    return launchEconomics({
      raiseAmount: raiseRaw,
      pairDecimals: pair.decimals,
      taxPpm: form.taxPpm,
      buybackBps: form.buybackBps,
      openingTokens: opening,
    });
  }, [pair, raiseRaw, openingRaw, form.taxPpm, form.buybackBps]);

  const receiverSum = useMemo(() => form.receivers.reduce((s, r) => s + (Number.isFinite(Number(r.bps)) ? Number(r.bps) : 0), 0), [form.receivers]);

  const normalizedReceivers = useMemo(
    () =>
      form.receivers.map((r, i) => ({
        address: i === 0 && !r.address.trim() ? creator : r.address.trim(),
        bps: Math.round(Number(r.bps) || 0),
      })),
    [form.receivers, creator]
  );

  const openHuman = openingRaw !== null ? trimZeros(formatUnits(openingRaw, 18)) : '0';

  const commitmentMessage = useMemo(() => {
    if (!creator || !pair) return '';
    const lines = [
      'Xflare 发射承诺 v1',
      `creator: ${creator.toLowerCase()}`,
      `name: ${form.name.trim()}`,
      `symbol: ${form.symbol.trim().toUpperCase()}`,
      `pair: ${pair.symbol} (${pair.address.toLowerCase()})`,
      `raise: ${form.raiseAmount || pair.defaultRaise} ${pair.symbol}`,
      `taxPpm: ${form.taxPpm} | creatorFeePpm: ${creatorFeePpm(form.taxPpm)} | protocolFeePpm: ${form.taxPpm - creatorFeePpm(form.taxPpm)}`,
      `buybackBps: ${form.buybackBps} | antiSniperSeconds: ${form.antiSniperSeconds}`,
      `openingBuyTokens: ${openHuman}`,
      `openingBuyCost: ${econ ? formatUnits(econ.openingBuyCost, pair.decimals) : '0'} ${pair.symbol}`,
      `receivers: ${normalizedReceivers.map((r) => `${r.address}:${r.bps}`).join(', ')}`,
      `metadata: ${form.description.trim().slice(0, 80)}${form.image ? ' [含图片]' : ''}`,
      `timestamp: ${signTs}`,
      '',
      '声明：我确认以上发射参数真实、准确，已阅读并同意《Xflare 服务条款》与《风险提示》；',
      '我理解本平台不托管资产、不承诺任何回报，代币上线后的价格由市场决定，流动性将在迁移后永久锁定。',
    ];
    return lines.join('\n');
  }, [creator, pair, form, openHuman, econ, normalizedReceivers, signTs]);

  const validators = {
    0: () => {
      const e = {};
      const name = form.name.trim();
      const symbol = form.symbol.trim().toUpperCase();
      if (!name) e.name = '请输入代币名称';
      else if (byteLength(name) > 64) e.name = '名称最多 64 字节（约 21 个汉字）';
      if (!symbol) e.symbol = '请输入代币符号';
      else if (!/^[A-Z0-9._-]{1,16}$/.test(symbol)) e.symbol = '符号需为 1–16 位大写字母、数字或 . _ -';
      if (byteLength(form.description.trim()) > 2000) e.description = '项目介绍最多 2000 字节（约 600 个汉字）';
      ['website', 'twitter', 'telegram'].forEach((k) => {
        if (form[k].trim().length > 200) e[k] = '链接过长（最多 200 字符）';
      });
      setErrors(e);
      return !Object.keys(e).length;
    },
    1: () => {
      const e = {};
      if (!pair) e.raiseAmount = '未找到交易对';
      if (form.raiseAmount === '' || raiseRaw === null || raiseRaw <= 0n) e.raiseAmount = '请输入大于 0 的募资目标';
      else if (pair.kind === 'native' && raiseRaw < parseUnits('1', 18)) e.raiseAmount = 'OKB 交易对的募资目标至少为 1 OKB';
      else if (raiseRaw > 10n ** 30n) e.raiseAmount = '募资目标过大（上限 1e12 枚）';
      setErrors(e);
      return !Object.keys(e).length;
    },
    2: () => {
      const e = {};
      if (openingRaw === null) e.openingBuyTokens = '首次买入数量格式错误';
      else if (openingRaw > MAX_OPENING_BUY) e.openingBuyTokens = '首次买入最多 50,000,000 枚（总量的 5%）';
      form.receivers.forEach((r, i) => {
        const a = i === 0 && !r.address.trim() ? creator : r.address.trim();
        if (!a) e[`recv-${i}`] = '请填写接收人地址';
        else if (!isAddress(a)) e[`recv-${i}`] = '地址格式无效';
        else if (r.address && !/^0x[0-9a-fA-F]{40}$/.test(r.address.trim())) e[`recv-${i}`] = '地址需为 0x 开头的 42 位十六进制';
      });
      if (!Number.isInteger(Number(form.buybackBps)) || Number(form.buybackBps) < 0 || Number(form.buybackBps) > 10000) e.buybackBps = '回购比例无效';
      if (receiverSum !== 10000) e.receivers = `分成之和必须为 100%（当前 ${trimZeros((receiverSum / 100).toFixed(2))}%）`;
      setErrors(e);
      return !Object.keys(e).length;
    },
  };

  const validateAll = () => validators[0]() && validators[1]() && validators[2]();

  const goTo = (target) => {
    if (target === step) return;
    if (target > step) {
      if (target === 3) {
        if (!validateAll()) {
          // jump to the first step with errors
          const e0 = validators[0]();
          if (!e0) validators[1]();
          return;
        }
        setSignTs(Math.floor(Date.now() / 1000));
        setSignature(null);
        setSubmitError(null);
      } else if (target === 1 || target === 2) {
        if (!validators[0]()) return;
        if (target === 2 && !validators[1]()) return;
      }
    }
    if (target <= step) {
      setErrors({});
      if (target === 3) {
        setSignTs(Math.floor(Date.now() / 1000));
        setSignature(null);
      }
    }
    setStep(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const sign = async () => {
    if (!wallet) {
      toast('请先在右上角连接钱包', 'err');
      return;
    }
    setSigning(true);
    setSubmitError(null);
    try {
      const sig = await signText(commitmentMessage);
      setSignature(sig);
      toast('发射承诺签名完成', 'ok');
    } catch (e) {
      const msg = e && e.code === 'ACTION_REJECTED' ? '你已取消签名' : e.message || String(e);
      toast(msg, 'err');
    } finally {
      setSigning(false);
    }
  };

  // Default avatars are embedded into the on-chain metadata as a self-contained data: URI so the image never
  // depends on the (temporary) API host. Falls back to the avatar URL if the fetch fails.
  const defaultAvatar = async (symbol) => {
    const url = apiUrl(`/api/avatar/${encodeURIComponent(symbol.toLowerCase())}.svg`);
    try {
      const res = await fetch(url);
      if (!res.ok) return url;
      const svg = await res.text();
      if (!svg || svg.length > 60000) return url;
      return `data:image/svg+xml;base64,${bytesToBase64(svg)}`;
    } catch (_) {
      return url;
    }
  };

  const payload = async () => {
    const symbol = form.symbol.trim().toUpperCase();
    const image = form.image || (await defaultAvatar(symbol));
    return {
      creator,
      name: form.name.trim(),
      symbol,
      description: form.description.trim(),
      image,
      website: form.website.trim(),
      twitter: form.twitter.trim(),
      telegram: form.telegram.trim(),
      pairSymbol: pair.symbol,
      raiseAmount: form.raiseAmount.trim() || pair.defaultRaise,
      taxPpm: form.taxPpm,
      buybackBps: form.buybackBps,
      antiSniperSeconds: form.antiSniperSeconds,
      openingBuyTokens: openHuman,
      receivers: normalizedReceivers,
      commitment: { message: commitmentMessage, signature },
    };
  };

  const submit = async () => {
    if (!wallet) {
      toast('请先在右上角连接钱包', 'err');
      return;
    }
    if (!signature) {
      setSubmitError('请先使用创建者钱包签署发射承诺');
      return;
    }
    if (!validateAll()) return;
    setSubmitting(true);
    setSubmitError(null);
    let p;
    try {
      p = await payload();
    } catch (e) {
      setSubmitting(false);
      setSubmitError(e.message || '生成元数据失败');
      return;
    }
    try {
      if (!isLive) {
        const res = await api.launch(p);
        setResult({ token: res.token, launch: res.launch, live: false });
        toast('发射成功！代币已创建', 'ok');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        if (!config.factory) throw new Error('缺少 Factory 合约地址配置');
        const inj = getInjected();
        if (!inj) throw new Error('未检测到浏览器钱包');
        await ensureXLayer(inj.provider);
        const provider = new BrowserProvider(inj.provider);
        const signer = await provider.getSigner(wallet.address);
        const factory = flareFactoryContract(config.factory, signer);
        const symbol = p.symbol;
        const metadataURI =
          'data:application/json;base64,' +
          bytesToBase64(
            JSON.stringify({
              version: 1,
              name: p.name,
              symbol,
              description: p.description,
              image: p.image,
              website: p.website,
              twitter: p.twitter,
              telegram: p.telegram,
              pair: pair.symbol,
              raise: p.raiseAmount,
            })
          );
        if (byteLength(metadataURI) > 100000) throw new Error('元数据超过 100,000 字节，请缩短介绍或压缩图片');
        const openingTokens = openingRaw !== null && openingRaw > 0n ? openingRaw : 0n;
        let value = 0n;
        if (pair.kind === 'native') {
          if (openingTokens > 0n) {
            if (!econ) throw new Error('无法计算首次买入成本');
            value = econ.openingBuyCost + econ.openingBuyCost / 1000n + 10n ** 12n;
          }
        } else if (openingTokens > 0n) {
          const erc = erc20Contract(pair.address, signer);
          const allowance = await erc.allowance(wallet.address, config.factory);
          if (allowance < econ.openingBuyCost) {
            toast(`授权 ${pair.symbol} 用于首次买入…`, 'info');
            const at = await erc.approve(config.factory, MaxUint256);
            await at.wait();
          }
        }
        toast('请在钱包中确认发射交易…', 'info');
        const params = {
          name: p.name,
          symbol,
          metadataURI,
          pairAsset: pair.kind === 'native' ? ZeroAddress : pair.address,
          raiseAmount: raiseRaw,
          totalTaxPpm: p.taxPpm,
          buybackBps: p.buybackBps,
          antiSniperSeconds: p.antiSniperSeconds,
          openingBuyTokens: openingTokens,
          receivers: p.receivers.map((r) => r.address),
          receiverBps: p.receivers.map((r) => r.bps),
        };
        const tx = await factory.createLaunch(params, { value });
        toast('交易已提交，等待 X Layer 确认…', 'info');
        const receipt = await tx.wait();
        let tokenAddr = null;
        let launchAddr = null;
        for (const log of receipt.logs || []) {
          try {
            if (String(log.address).toLowerCase() !== config.factory.toLowerCase()) continue;
            const parsed = factory.interface.parseLog(log);
            if (parsed && parsed.name === 'LaunchCreated') {
              tokenAddr = parsed.args.token;
              launchAddr = parsed.args.launch;
              break;
            }
          } catch (_) {
            // skip unrelated log
          }
        }
        if (!tokenAddr) throw new Error('交易已确认，但未能从事件中解析出代币地址');
        setResult({ token: tokenAddr, launch: launchAddr, live: true });
        toast('发射成功！代币已部署到 X Layer', 'ok');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        // wait briefly for the indexer to pick up the new launch
        for (let i = 0; i < 8; i += 1) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((r) => setTimeout(r, 1800));
          try {
            // eslint-disable-next-line no-await-in-loop
            await api.token(tokenAddr);
            setIndexed(true);
            break;
          } catch (_) {
            // keep waiting
          }
        }
      }
    } catch (e) {
      const msg = isLive ? friendlyTxError(e) : e.message || String(e);
      setSubmitError(msg);
      toast(msg, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const resetAll = () => {
    setForm(EMPTY_FORM);
    setStep(0);
    setErrors({});
    setSignature(null);
    setResult(null);
    setSubmitError(null);
    setIndexed(false);
    setSubmitError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // ------------------------------------------------------------------ success
  if (result) {
    return (
      <div className="container page" style={{ maxWidth: 760 }}>
        <div className="card success-card">
          <div className="success-icon"><IconCheckCircle size={36} /></div>
          <h2>{form.name || '新代币'} <span className="dim">${form.symbol}</span> 已成功发射</h2>
          <p>
            {result.live
              ? '代币与发射合约已部署到 X Layer 主网。索引器正在同步，代币页通常会在数秒内可用。'
              : '代币已写入本地开发环境，你可以立刻在代币页买卖、触发回购并体验完整流程。'}
          </p>
          <div className="kv-list" style={{ textAlign: 'left', maxWidth: 520, margin: '0 auto 22px' }}>
            <div className="kv">
              <span>代币合约</span>
              <b className="row gap-sm"><span className="mono">{shortAddress(result.token, 6)}</span><CopyButton text={result.token} className="btn btn-ghost btn-icon" title="复制代币地址" /></b>
            </div>
            <div className="kv">
              <span>发射合约</span>
              <b className="row gap-sm"><span className="mono">{shortAddress(result.launch, 6)}</span><CopyButton text={result.launch} className="btn btn-ghost btn-icon" title="复制发射合约地址" /></b>
            </div>
            <div className="kv"><span>交易对 / 募资目标</span><b>{pair ? pair.symbol : form.pairSymbol} · {form.raiseAmount || (pair && pair.defaultRaise)}</b></div>
            <div className="kv"><span>首次买入</span><b>{openHuman} {form.symbol}</b></div>
            <div className="kv"><span>税率 / 回购比例</span><b>{form.taxPpm / 10000}% / {form.buybackBps / 100}%</b></div>
            {result.live ? <div className="kv"><span>索引状态</span><b>{indexed ? '已可访问' : '同步中，代币页会自动重试'}</b></div> : null}
          </div>
          <div className="row row-wrap" style={{ justifyContent: 'center' }}>
            <Link to={`/token/${result.token}`} className="btn btn-primary btn-lg">
              打开代币页 <IconArrowRight size={16} />
            </Link>
            <Link to="/portfolio" className="btn btn-outline btn-lg">查看我的持仓</Link>
            <button type="button" className="btn btn-ghost btn-lg" onClick={resetAll}>再发一个</button>
          </div>
        </div>
      </div>
    );
  }

  const openingCostTooHigh = !isLive && pair && pairBalance !== null && econ && numberFromRaw(econ.openingBuyCost, pair.decimals) > numberFromRaw(pairBalance, pair.decimals);

  return (
    <div className="container page">
      <div className="page-head">
        <h1>发射你的 <span className="grad">X Layer 代币</span></h1>
        <p>四步完成：填写信息、设计经济模型、设置首次买入与费用接收人，最后用钱包签署发射承诺。全程无需编写代码。</p>
      </div>

      <div className="stepper">
        {STEPS.map((label, i) => (
          <div key={label} style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button
              type="button"
              className={`step-item ${step === i ? 'active' : ''} ${step > i ? 'done' : ''}`}
              onClick={() => (i < step ? goTo(i) : null)}
              style={{ cursor: i < step ? 'pointer' : 'default' }}
            >
              <i>{step > i ? <IconCheck size={13} /> : i + 1}</i>
              <span>{label}</span>
            </button>
            {i < STEPS.length - 1 ? <span className="step-line" /> : null}
          </div>
        ))}
      </div>

      <div className="launch-layout">
        {/* ------------------------------ main form ------------------------------ */}
        <div className="card launch-main">
          {step === 0 ? (
            <div>
              <h2 className="step-title">基础信息</h2>
              <p className="step-sub">名称、符号与介绍会写入链上元数据（data URI），任何人都可以读取和验证。</p>
              <div className="form-grid">
                <div className="field">
                  <div className="label"><span>代币名称 *</span><span className="opt">{byteLength(form.name.trim())} / 64 字节</span></div>
                  <input
                    className={`input ${errors.name ? 'invalid' : ''}`}
                    value={form.name}
                    maxLength={64}
                    placeholder="例如：星火狗"
                    onChange={(e) => setField('name', e.target.value)}
                  />
                  {errors.name ? <div className="err">{errors.name}</div> : null}
                </div>
                <div className="field">
                  <div className="label"><span>代币符号 *</span><span className="opt">大写字母 / 数字 / . _ -</span></div>
                  <input
                    className={`input mono ${errors.symbol ? 'invalid' : ''}`}
                    value={form.symbol}
                    maxLength={16}
                    placeholder="例如：XDOG"
                    onChange={(e) => setField('symbol', e.target.value.toUpperCase().replace(/[^A-Z0-9._-]/g, ''))}
                  />
                  {errors.symbol ? <div className="err">{errors.symbol}</div> : null}
                </div>
                <div className="field span-2">
                  <div className="label"><span>项目介绍</span><span className="opt">{byteLength(form.description)} / 2000 字节</span></div>
                  <div className="row between row-wrap" style={{ gap: 8 }}>
                    <span className="hint" style={{ margin: 0 }}>
                      {aiEnabled
                        ? `可让 DeepSeek（${aiInfo.model}）根据名称与符号生成一段介绍草稿，生成后仍可自由修改`
                        : '服务端未配置 DEEPSEEK_API_KEY，AI 生成介绍暂不可用'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={generateDescription}
                      disabled={aiLoading || !aiEnabled}
                      title={aiEnabled ? '调用 DeepSeek 生成项目介绍' : '在项目根目录 .env 中配置 DEEPSEEK_API_KEY 后重启服务'}
                    >
                      {aiLoading ? <span className="spinner" /> : <IconSparkles size={14} />}
                      {aiLoading ? '生成中…' : 'AI 生成介绍'}
                    </button>
                  </div>
                  {aiError ? <div className="err">{aiError}</div> : null}
                  <textarea
                    className={`textarea ${errors.description ? 'invalid' : ''}`}
                    value={form.description}
                    placeholder="用一两句话介绍你的代币：它是什么、为什么值得持有、税费和回购会怎样使用。"
                    onChange={(e) => setField('description', e.target.value)}
                  />
                  {errors.description ? <div className="err">{errors.description}</div> : null}
                </div>
                <div className="field span-2">
                  <div className="label"><span>代币图片</span><span className="opt">可选 · 自动压缩到 256px 以内的 JPEG</span></div>
                  <div className="img-upload">
                    <button type="button" className="img-drop" onClick={() => fileRef.current && fileRef.current.click()} title="上传图片">
                      {form.image ? <img src={form.image} alt="代币图片预览" /> : <IconUpload size={22} />}
                    </button>
                    <div className="grow">
                      <div className="row row-wrap">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current && fileRef.current.click()}>
                          <IconUpload size={14} /> {form.image ? '更换图片' : '选择图片'}
                        </button>
                        {form.image ? (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setField('image', '')}>
                            <IconTrash size={14} /> 移除
                          </button>
                        ) : null}
                      </div>
                      <div className="hint mt-8">不上传时，将根据代币符号自动生成一个原创抽象头像（SVG）。</div>
                    </div>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files && e.target.files[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const out = await compressImage(file);
                          setField('image', out);
                          toast('图片已压缩并读取', 'ok');
                        } catch (err) {
                          toast(err.message || '图片处理失败', 'err');
                        }
                      }}
                    />
                  </div>
                </div>
                <div className="field">
                  <div className="label"><span>官网</span><span className="opt">可选</span></div>
                  <input className="input" value={form.website} placeholder="https://…" onChange={(e) => setField('website', e.target.value)} />
                </div>
                <div className="field">
                  <div className="label"><span>X / Twitter</span><span className="opt">可选</span></div>
                  <input className="input" value={form.twitter} placeholder="https://x.com/…" onChange={(e) => setField('twitter', e.target.value)} />
                </div>
                <div className="field span-2">
                  <div className="label"><span>Telegram</span><span className="opt">可选</span></div>
                  <input className="input" value={form.telegram} placeholder="https://t.me/…" onChange={(e) => setField('telegram', e.target.value)} />
                </div>
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div>
              <h2 className="step-title">代币经济</h2>
              <p className="step-sub">固定总供应 1,000,000,000 枚，没有增发与团队预留。选择交易对、募资目标、税率与防抢购窗口，下方会实时计算开盘与迁移时的估值。</p>

              <div className="field mb-24">
                <div className="label"><span>计价交易对 *</span><span className="opt">代币始终以该资产计价与回购</span></div>
                <div className="choice-grid cols-3">
                  {pairs.map((p) => (
                    <button key={p.symbol} type="button" className={`choice ${pair && pair.symbol === p.symbol ? 'active' : ''}`} onClick={() => onPickPair(p)}>
                      <b>
                        <span className="pair-choice">
                          <span className="pair-icon" style={{ width: 26, height: 26, fontSize: 11, background: `linear-gradient(140deg, ${p.color}, ${p.color}aa)` }}>{p.symbol.slice(0, 1)}</span>
                          {p.symbol}
                        </span>
                        {pair && pair.symbol === p.symbol ? <span className="dot" /> : null}
                      </b>
                      <span>{p.kind === 'native' ? '原生 OKB · 默认募资 60' : p.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <div className="label"><span>募资目标（{pair ? pair.symbol : ''}）*</span><span className="opt">{pair && pair.kind === 'native' ? '至少 1 OKB' : '必须大于 0'}</span></div>
                  <div className="input-wrap">
                    <input
                      className={`input mono ${errors.raiseAmount ? 'invalid' : ''}`}
                      value={form.raiseAmount}
                      inputMode="decimal"
                      placeholder={pair ? pair.defaultRaise : '60'}
                      onChange={(e) => setField('raiseAmount', e.target.value.replace(/[^\d.]/g, ''))}
                    />
                    <span className="input-suffix">{pair ? pair.symbol : ''}</span>
                  </div>
                  {errors.raiseAmount ? <div className="err">{errors.raiseAmount}</div> : null}
                  <div className="hint">
                    募资额越高，曲线与迁移后的价格区间越大。默认值 {pair ? pair.defaultRaise : '60'} {pair ? pair.symbol : ''}
                    {pair && pair.usd > 0 && raiseRaw ? ` ≈ ${fmtUsd(Number(formatUnits(raiseRaw, pair.decimals)) * pair.usd)}` : ''}。
                  </div>
                </div>
                <div className="field">
                  <div className="label"><span>防抢购窗口 *</span><span className="opt">开盘后的限购保护时长</span></div>
                  <div className="choice-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                    {ANTI_SNIPER_CHOICES.map((s) => (
                      <button key={s} type="button" className={`choice ${form.antiSniperSeconds === s ? 'active' : ''}`} style={{ padding: '11px 8px', textAlign: 'center', alignItems: 'center' }} onClick={() => setField('antiSniperSeconds', s)}>
                        <b style={{ justifyContent: 'center', fontSize: 13.5 }}>{s === 0 ? '关闭' : `${s} 秒`}</b>
                      </button>
                    ))}
                  </div>
                  <div className="hint" style={{ marginTop: 8 }}>
                    {form.antiSniperSeconds === 0
                      ? '不设防抢购保护，任何地址都可以在开盘瞬间买入任意数量。'
                      : `开盘 ${form.antiSniperSeconds} 秒内累计普通买入上限从 500 万枚线性放宽到 7.931 亿枚，期间无法通过买入触发迁移；回购与首次买入不受限制。`}
                  </div>
                </div>
              </div>

              <div className="field mt-24">
                <div className="label"><span>总交易税率 *</span><span className="opt">买卖双向收取，按成交额计提</span></div>
                <div className="choice-grid cols-3">
                  {taxChoices.map((t) => {
                    const active = form.taxPpm === t.totalTaxPpm;
                    return (
                      <button key={t.totalTaxPpm} type="button" className={`choice ${active ? 'active' : ''}`} onClick={() => setField('taxPpm', t.totalTaxPpm)}>
                        <b>
                          {t.totalTaxPpm === 3000 ? '0.3%（基础）' : `${t.totalTaxPct}%`}
                          {active ? <span className="dot" /> : null}
                        </b>
                        <span>创作者 {t.creatorFeePct}% · 协议 {t.protocolFeePct}%</span>
                        {t.totalTaxPpm === 30000 ? <span className="choice-badge" style={{ alignSelf: 'flex-start', marginTop: 3 }}>回购力度最大</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field mt-24">
                <div className="label">
                  <span>创作者费用中用于回购销毁的比例</span>
                  <b style={{ color: 'var(--accent)', fontSize: 15 }}>{trimZeros((form.buybackBps / 100).toFixed(0))}%</b>
                </div>
                <input
                  type="range"
                  className="range"
                  min="0"
                  max="10000"
                  step="500"
                  value={form.buybackBps}
                  onChange={(e) => setField('buybackBps', Number(e.target.value))}
                />
                <div className="row row-wrap between">
                  <div className="chips">
                    {[0, 2500, 5000, 7500, 10000].map((v) => (
                      <button key={v} type="button" className={`chip ${form.buybackBps === v ? 'active' : ''}`} onClick={() => setField('buybackBps', v)} style={{ height: 28 }}>
                        {v / 100}%
                      </button>
                    ))}
                  </div>
                  <span className="hint">
                    {tax && form.buybackBps > 0
                      ? `有效回购税率 ≈ 每笔成交额的 ${trimZeros((tax.creatorFeePct * (form.buybackBps / 10000)).toFixed(4))}%`
                      : form.buybackBps === 0
                        ? '不自动回购：创作者费用全部归接收人'
                        : ''}
                  </span>
                </div>
              </div>

              <div className="econ-box">
                <div className="econ-grid">
                  <div className="econ-item">
                    <span>开盘市值（按开盘价）</span>
                    <b>{econ && pair ? `${fmtAmount(econ.openingMcapRaw, pair.decimals, 4)} ${pair.symbol}` : '—'}</b>
                    {econ && pair && pair.usd > 0 ? <div className="hint">≈ {fmtUsd(numberFromRaw(econ.openingMcapRaw, pair.decimals) * pair.usd)}</div> : null}
                  </div>
                  <div className="econ-item">
                    <span>迁移市值（募满时）</span>
                    <b>{econ && pair ? `${fmtAmount(econ.migrationMcapRaw, pair.decimals, 4)} ${pair.symbol}` : '—'}</b>
                    {econ && pair && pair.usd > 0 ? <div className="hint">≈ {fmtUsd(numberFromRaw(econ.migrationMcapRaw, pair.decimals) * pair.usd)}</div> : null}
                  </div>
                  <div className="econ-item">
                    <span>开盘价 / 迁移价</span>
                    <b>{econ ? `${fmtPriceWad(econ.openingPriceWad)} → ${fmtPriceWad(econ.migrationPriceWad)}` : '—'} <span className="dim" style={{ fontSize: 12, fontWeight: 500 }}>{pair ? pair.symbol : ''}</span></b>
                  </div>
                  <div className="econ-item">
                    <span>募满倍数 / 全抛地板价</span>
                    <b>{econ ? `${econ.multiple.toFixed(2)}× · 开盘价的 ${(econ.floorRatio * 100).toFixed(1)}%` : '—'}</b>
                    <div className="hint">若全部售出的 793,100,000 枚代币都被卖回池中，真实报价储备趋于 0，边际价格回到开盘价。</div>
                  </div>
                </div>
                <div className="hint" style={{ marginTop: 10 }}>
                  单边真实流动性曲线：全部 10 亿枚代币作为单边流动性存入真实 Uniswap v4 池，虚拟报价偏移 vQuote0 = 募资额 × 206,900,000 ÷ 793,100,000 = 募资额 × 0.260884…；随着池内代币被买走，价格按常数乘积上升。售出 793,100,000 枚时真实报价恰好达到募资额并标记迁移：206,900,000 枚与全部募资永久锁定在同一池中，曲线阶段与迁移后共用同一仓位和同一条价格曲线，没有换池。
                </div>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div>
              <h2 className="step-title">首次买入与费用接收人</h2>
              <p className="step-sub">你可以在发射交易中用自己的资金先买入最多 5% 的代币（opening buy，与普通买入一样计税），并指定 1–5 个创作者费用接收人。</p>

              {!isLive && wallet && pair ? (
                <div className="callout" style={{ marginTop: 0 }}>
                  <b>开发余额：</b>当前本地钱包有 {pairBalance === null ? '…' : fmtPair(pairBalance, pair, 4)}，足够支付首次买入；发射本身不需要支付募资额，募资来自后续买家。
                </div>
              ) : null}

              <div className="field">
                <div className="label">
                  <span>首次买入数量（{form.symbol || '代币'}）</span>
                  <span className="opt">0 – 50,000,000 枚（总量 5%）</span>
                </div>
                <div className="input-wrap">
                  <input
                    className={`input mono input-lg ${errors.openingBuyTokens ? 'invalid' : ''}`}
                    value={form.openingBuyTokens}
                    inputMode="decimal"
                    placeholder="0"
                    onChange={(e) => setField('openingBuyTokens', e.target.value.replace(/[^\d.]/g, ''))}
                  />
                  <span className="input-suffix">{form.symbol || 'TOKEN'}</span>
                </div>
                {errors.openingBuyTokens ? <div className="err">{errors.openingBuyTokens}</div> : null}
                <input
                  type="range"
                  className="range"
                  min="0"
                  max="50000000"
                  step="1000000"
                  value={Math.min(50000000, Math.max(0, Number(formatUnits(openingRaw !== null && openingRaw <= MAX_OPENING_BUY ? openingRaw : 0n, 18))))}
                  onChange={(e) => setField('openingBuyTokens', Number(e.target.value).toLocaleString('en-US').replace(/,/g, ''))}
                />
                <div className="row row-wrap between">
                  <div className="chips">
                    {[0, 5000000, 10000000, 25000000, 50000000].map((v) => (
                      <button key={v} type="button" className={`chip ${openingRaw === BigInt(v) * E18 ? 'active' : ''}`} style={{ height: 28 }} onClick={() => setField('openingBuyTokens', String(v))}>
                        {v === 0 ? '不首买' : `${(v / 1000000).toFixed(0)}M`}
                      </button>
                    ))}
                  </div>
                  <span className="hint">首买立即进入曲线，并计入防抢购窗口之外的独立额度。</span>
                </div>
              </div>

              {pair && econ ? (
                <div className="econ-box">
                  <div className="row between row-wrap mb-8">
                    <b style={{ fontSize: 14.5 }}>首次买入成本预览</b>
                    <span className="pill pill-accent">预计支付 {fmtPair(econ.openingBuyCost, pair, 6)}{pair.usd > 0 ? ` ≈ ${fmtUsd(numberFromRaw(econ.openingBuyCost, pair.decimals) * pair.usd)}` : ''}</span>
                  </div>
                  <div className="econ-grid">
                    <div className="econ-item"><span>成交金额（进入曲线）</span><b>{fmtPair(econ.openingBuyCost - econ.openingFee, pair, 6)}</b></div>
                    <div className="econ-item"><span>交易税（{(form.taxPpm / 10000)}%）</span><b>{fmtPair(econ.openingFee, pair, 6)}</b></div>
                    <div className="econ-item"><span>税费 → 回购桶</span><b>{fmtPair(econ.openingBuybackPart, pair, 6)}</b></div>
                    <div className="econ-item"><span>税费 → 创作者 / 协议</span><b>{fmtPair(econ.openingCreatorPart - econ.openingBuybackPart, pair, 6)} / {fmtPair(econ.openingProtocolPart, pair, 6)}</b></div>
                  </div>
                  {openingCostTooHigh ? (
                    <div className="trade-alert err" style={{ marginTop: 10 }}>
                      <IconAlert size={15} /><span>当前钱包的 {pair.symbol} 余额不足以支付首次买入成本，请减少数量或更换钱包。</span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="field mt-24">
                <div className="label">
                  <span>创作者费用接收人 *</span>
                  <span className="opt">{form.receivers.length} / {MAX_RECEIVERS} 人 · 已分配 {trimZeros((receiverSum / 100).toFixed(2))}%</span>
                </div>
                {form.receivers.map((r, i) => (
                  <div key={i} style={{ marginBottom: 4 }}>
                    <div className="receiver-row">
                      <input
                        className={`input mono ${errors[`recv-${i}`] ? 'invalid' : ''}`}
                        value={r.address}
                        placeholder={i === 0 ? `${creator || '0x…'}（留空默认使用创作者钱包）` : '0x…'}
                        onChange={(e) => {
                          const next = form.receivers.slice();
                          next[i] = { ...next[i], address: e.target.value.trim() };
                          set({ receivers: next });
                        }}
                      />
                      <div className="input-wrap">
                        <input
                          className="input mono"
                          value={r.bps}
                          inputMode="numeric"
                          onChange={(e) => {
                            const next = form.receivers.slice();
                            next[i] = { ...next[i], bps: Math.max(0, Math.min(10000, Number(e.target.value.replace(/[^\d]/g, '') || 0))) };
                            set({ receivers: next });
                          }}
                        />
                        <span className="input-suffix">{(Number(r.bps) / 100).toFixed(0)}%</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        disabled={form.receivers.length <= 1}
                        onClick={() => {
                          const next = form.receivers.filter((_, j) => j !== i);
                          set({ receivers: next });
                        }}
                        title="移除接收人"
                      >
                        <IconTrash size={15} />
                      </button>
                    </div>
                    {errors[`recv-${i}`] ? <div className="err" style={{ marginBottom: 6 }}>{errors[`recv-${i}`]}</div> : null}
                  </div>
                ))}
                <div className="row row-wrap" style={{ marginTop: 6 }}>
                  {form.receivers.length < MAX_RECEIVERS ? (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        const next = form.receivers.slice();
                        const remaining = Math.max(0, 10000 - receiverSum);
                        next.push({ address: '', bps: remaining > 0 ? Math.min(remaining, Math.floor(10000 / (next.length + 1) / 100) * 100) : 0 });
                        set({ receivers: next });
                      }}
                    >
                      <IconPlus size={14} /> 添加接收人
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      const n = form.receivers.length;
                      const base = Math.floor(10000 / n / 100) * 100;
                      const next = form.receivers.map((r, i) => ({ ...r, bps: i === n - 1 ? 10000 - base * (n - 1) : base }));
                      set({ receivers: next });
                    }}
                  >
                    平均分配
                  </button>
                  <span className={`pill ${receiverSum === 10000 ? 'pill-green' : 'pill-amber'}`}>
                    {receiverSum === 10000 ? <IconCheck size={12} /> : <IconAlert size={12} />} 合计 {trimZeros((receiverSum / 100).toFixed(2))}% / 100%
                  </span>
                </div>
                {errors.receivers ? <div className="err" style={{ marginTop: 8 }}>{errors.receivers}</div> : null}
                <div className="hint" style={{ marginTop: 8 }}>
                  创作者费用会先按接收人比例分配，其中回购比例（当前 {form.buybackBps / 100}%）对应的部分直接进入合约回购桶；接收人可随时调用 claimCreatorFees 领取属于自己的份额。第一行留空时默认使用你当前连接的钱包（{shortAddress(creator || '未连接', 4)}）。
                </div>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div>
              <h2 className="step-title">确认并签名</h2>
              <p className="step-sub">请核对以下全部参数。最后一步需要创建者钱包对发射承诺消息进行一次 EIP-191 签名（personal_sign），服务端会校验签名者与创建者地址一致。</p>

              <div className="form-grid">
                <div>
                  <h4 style={{ fontSize: 14.5, marginBottom: 4 }}>基础信息</h4>
                  <div className="summary-list">
                    <div className="summary-row"><span>名称 / 符号</span><b>{form.name || '—'} · ${form.symbol || '—'}</b></div>
                    <div className="summary-row"><span>图片</span><b>{form.image ? '自定义图片（JPEG data URI）' : `自动生成抽象头像（/api/avatar/${(form.symbol || 'token').toLowerCase()}.svg）`}</b></div>
                    <div className="summary-row"><span>官网 / 社交</span><b>{[form.website, form.twitter, form.telegram].filter(Boolean).join(' · ') || '未填写'}</b></div>
                  </div>
                  <h4 style={{ fontSize: 14.5, margin: '16px 0 4px' }}>经济模型</h4>
                  <div className="summary-list">
                    <div className="summary-row"><span>计价交易对</span><b>{pair ? `${pair.symbol}（${pair.kind === 'native' ? '原生' : 'ERC-20'}）` : '—'}</b></div>
                    <div className="summary-row"><span>募资目标</span><b>{form.raiseAmount || (pair && pair.defaultRaise)} {pair ? pair.symbol : ''}</b></div>
                    <div className="summary-row"><span>总税率</span><b>{form.taxPpm / 10000}%（创作者 {creatorFeePpm(form.taxPpm) / 10000}% · 协议 {(form.taxPpm - creatorFeePpm(form.taxPpm)) / 10000}%）</b></div>
                    <div className="summary-row"><span>回购销毁比例</span><b>创作者费用的 {form.buybackBps / 100}%</b></div>
                    <div className="summary-row"><span>防抢购窗口</span><b>{form.antiSniperSeconds > 0 ? `${form.antiSniperSeconds} 秒` : '关闭'}</b></div>
                    <div className="summary-row"><span>首次买入</span><b>{openHuman} {form.symbol}{econ && pair ? `（约 ${fmtPair(econ.openingBuyCost, pair, 6)}）` : ''}</b></div>
                  </div>
                </div>
                <div>
                  <h4 style={{ fontSize: 14.5, marginBottom: 4 }}>估值快照</h4>
                  <div className="summary-list">
                    <div className="summary-row"><span>开盘市值</span><b>{econ && pair ? fmtPair(econ.openingMcapRaw, pair, 4) : '—'}</b></div>
                    <div className="summary-row"><span>迁移市值</span><b>{econ && pair ? fmtPair(econ.migrationMcapRaw, pair, 4) : '—'}</b></div>
                    <div className="summary-row"><span>开盘价 → 迁移价</span><b>{econ ? `${fmtPriceWad(econ.openingPriceWad)} → ${fmtPriceWad(econ.migrationPriceWad)}` : '—'}</b></div>
                    <div className="summary-row"><span>总供应量</span><b>1,000,000,000 {form.symbol}</b></div>
                    <div className="summary-row"><span>曲线 / 锁定流动性</span><b>793,100,000（79.31%） / 206,900,000（20.69%）</b></div>
                  </div>
                  <h4 style={{ fontSize: 14.5, margin: '16px 0 4px' }}>费用接收人</h4>
                  <div className="summary-list">
                    {normalizedReceivers.map((r, i) => (
                      <div className="summary-row" key={i}>
                        <span>接收人 {i + 1}{r.address.toLowerCase() === (creator || '').toLowerCase() ? '（创作者）' : ''}</span>
                        <b className="mono" style={{ fontSize: 12.5 }}>{shortAddress(r.address || '—', 5)} · {trimZeros((r.bps / 100).toFixed(2))}%</b>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="sign-box">
                <div className="row between row-wrap mb-12">
                  <b style={{ fontSize: 14.5 }} className="row"><IconKey size={15} /> 发射承诺（EIP-191 personal_sign）</b>
                  <span className={`pill ${signature ? 'pill-green' : 'pill-amber'}`}>{signature ? <><IconCheck size={12} /> 已签名</> : '等待签名'}</span>
                </div>
                <pre className="commit-pre">{commitmentMessage}</pre>
                {signature ? (
                  <div>
                    <div className="trade-alert ok" style={{ marginTop: 0 }}>
                      <IconCheckCircle size={15} />
                      <span>签名完成，签名者 <b className="mono">{creator}</b>。该签名将随发射请求一起提交并永久记录在代币详情页。</span>
                    </div>
                    <div className="sig-item" style={{ marginTop: 8 }}>
                      <span className="sig-text"><b>签名</b> <span className="mono">{signature}</span></span>
                      <CopyButton text={signature} className="btn btn-ghost btn-icon" title="复制签名" />
                    </div>
                  </div>
                ) : (
                  <div className="row row-wrap">
                    <button type="button" className="btn btn-primary" onClick={sign} disabled={signing || !wallet}>
                      {signing ? <span className="spinner" /> : <IconKey size={16} />}
                      {wallet ? '用钱包签署发射承诺' : '请先连接钱包'}
                    </button>
                    <span className="hint">
                      {wallet && wallet.kind === 'paper' ? '当前使用本地开发钱包签名，无需弹窗。' : '浏览器钱包会弹出签名确认窗口，此操作不消耗 Gas。'}
                    </span>
                  </div>
                )}
              </div>

              {submitError ? (
                <div className="trade-alert err" style={{ marginTop: 12 }}>
                  <IconAlert size={15} /><span>{submitError}</span>
                </div>
              ) : null}

              {isLive && !config.factory ? (
                <div className="trade-alert warn" style={{ marginTop: 12 }}>
                  <IconAlert size={15} /><span>当前未配置 Factory 合约地址，无法发射。请设置 FACTORY_ADDRESS 环境变量后重启服务。</span>
                </div>
              ) : null}

              <div className="trade-alert info" style={{ marginTop: 12 }}>
                <IconInfo size={15} />
                <span>
                  {isLive
                    ? '点击发射后，你的钱包会调用 FlareFactory.createLaunch 并支付 Gas：一笔交易内完成代币部署、真实 Uniswap v4 池初始化、单边流动性注入与首次买入（原生 OKB 对的首买成本会作为 msg.value 一并发送，多余部分自动退回）。上链成功后索引器会在几秒内同步。'
                    : '点击发射后，代币会写入本地开发环境，不需要支付 Gas。你可以立即开始测试交易。'}
                </span>
              </div>
            </div>
          ) : null}

          <div className="launch-foot">
            <button type="button" className="btn btn-ghost" disabled={step === 0 || submitting} onClick={() => goTo(step - 1)}>
              <IconArrowLeft size={16} /> 上一步
            </button>
            {step < 3 ? (
              <button type="button" className="btn btn-primary" onClick={() => goTo(step + 1)}>
                下一步：{STEPS[step + 1]} <IconArrowRight size={16} />
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-lg" onClick={submit} disabled={!signature || submitting || (isLive && !config.factory)}>
                {submitting ? <span className="spinner" /> : <IconRocket size={18} />}
                {submitting ? (isLive ? '等待链上确认…' : '发射中…') : '签署并发射代币'}
              </button>
            )}
          </div>
        </div>

        {/* ------------------------------ side summary ------------------------------ */}
        <aside className="launch-side">
          <div className="card preview-card">
            <div className="wallet-menu-label" style={{ margin: '0 0 12px' }}>实时预览</div>
            <div className="token-card" style={{ background: 'transparent', border: 'none', padding: 0, gap: 12 }}>
              <div className="token-card-top">
                <TokenAvatar token={{ image: form.image, symbol: form.symbol || '?' }} size={46} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="token-card-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{form.name || '未命名代币'}</div>
                  <div className="token-card-sym">${form.symbol || 'SYMBOL'} · {pair ? pair.symbol : 'OKB'} 对</div>
                </div>
                <span className="pill status-live" style={{ height: 22, fontSize: 11 }}>新发射</span>
              </div>
              <p className="token-card-desc" style={{ minHeight: 0 }}>{form.description || '项目介绍会显示在这里。'}</p>
              <div className="token-card-metrics" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div><span>开盘市值</span><b>{econ && pair ? fmtAmount(econ.openingMcapRaw, pair.decimals, 4) : '—'} <span className="dim" style={{ fontSize: 11 }}>{pair ? pair.symbol : ''}</span></b></div>
                <div><span>迁移市值</span><b>{econ && pair ? fmtAmount(econ.migrationMcapRaw, pair.decimals, 4) : '—'} <span className="dim" style={{ fontSize: 11 }}>{pair ? pair.symbol : ''}</span></b></div>
              </div>
            </div>
          </div>
          <div className="card info-card">
            <div className="info-head"><h4><IconSparkles size={16} /> 发射须知</h4></div>
            <div className="kv-list">
              <div className="kv"><span>总供应量</span><b>1,000,000,000 枚（固定）</b></div>
              <div className="kv"><span>曲线销售</span><b>793,100,000 枚 · 79.31%</b></div>
              <div className="kv"><span>永久锁定流动性</span><b>206,900,000 枚 · 20.69%</b></div>
              <div className="kv"><span>预售 / 白名单 / 团队份额</span><b>无</b></div>
              <div className="kv"><span>迁移后流动性</span><b>永久锁定，无提款函数</b></div>
              <div className="kv"><span>当前网络</span><b>{isLive ? 'X Layer 主网' : '本地开发网络'}</b></div>
            </div>
          </div>
          <div className="card info-card">
            <div className="info-head"><h4><IconLoop size={16} /> 回购销毁飞轮</h4></div>
            <p className="hint">
              每笔买卖都会收税：协议部分进入金库，创作者部分按你选择的回购比例进入合约回购桶。任何人调用 executeBuyback 后，回购桶会在该代币的真实 Uniswap v4 池中买入代币并直接发送到黑洞地址。
            </p>
            <div className="row row-wrap mt-12">
              <span className="pill pill-violet"><IconLock size={12} /> 无管理员提款</span>
              <span className="pill"><IconZap size={12} /> 自动执行</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function numberFromRaw(raw, decimals) {
  try {
    return Number(formatUnits(BigInt(raw), decimals));
  } catch (_) {
    return 0;
  }
}
