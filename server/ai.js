'use strict';

/**
 * Optional AI helper backed by DeepSeek's OpenAI-compatible chat completions API.
 * The API key is read from the server environment only and is never sent to the browser.
 *
 *   DEEPSEEK_API_KEY   required to enable
 *   DEEPSEEK_BASE_URL  default https://api.deepseek.com
 *   DEEPSEEK_MODEL     default deepseek-flash
 *   DEEPSEEK_MAX_TOKENS default 3000 (reasoning + answer)
 *   DEEPSEEK_TIMEOUT_MS default 45000
 */

const http = require('http');
const https = require('https');
const { URL } = require('url');

class AiError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

function apiKey() {
  return String(process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || '').trim();
}

function baseUrl() {
  return String(process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
}

function model() {
  return String(process.env.DEEPSEEK_MODEL || 'deepseek-flash').trim();
}

function isConfigured() {
  return apiKey().length > 0;
}

function publicInfo() {
  return { enabled: isConfigured(), model: isConfigured() ? model() : null, provider: 'deepseek' };
}

function postJson(urlStr, headers, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (_) {
      reject(new AiError('AiBadConfig', 'AI 服务地址配置无效', 500));
      return;
    }
    const mod = u.protocol === 'http:' ? http : https;
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        method: 'POST',
        headers: Object.assign(
          {
            'Content-Type': 'application/json',
            'Content-Length': body.length,
            Accept: 'application/json',
          },
          headers
        ),
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            json = null;
          }
          resolve({ status: res.statusCode || 0, json, text });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new AiError('AiTimeout', 'AI 服务响应超时，请稍后重试', 504));
    });
    req.on('error', (err) => {
      if (err instanceof AiError) reject(err);
      else reject(new AiError('AiUnreachable', '无法连接 AI 服务，请检查网络或稍后重试', 502));
    });
    req.write(body);
    req.end();
  });
}

function upstreamMessage(json) {
  if (!json) return '';
  if (typeof json.error === 'string') return json.error;
  if (json.error && typeof json.error.message === 'string') return json.error.message;
  if (typeof json.message === 'string') return json.message;
  return '';
}

function cleanText(s, max) {
  let t = String(s || '')
    .replace(/```[a-zA-Z]*/g, '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
    .replace(/\r/g, '')
    .trim();
  // keep it as a single short paragraph: collapse blank lines
  t = t.replace(/\n{2,}/g, '\n').replace(/\s*\n\s*/g, ' ');
  if (max && t.length > max) t = t.slice(0, max).trim();
  return t;
}

/**
 * Generate a concise Chinese token introduction for the launch form.
 * @param {{name?:string, symbol?:string, description?:string}} input
 * @returns {Promise<{text:string, model:string}>}
 */
async function describeToken(input) {
  if (!isConfigured()) {
    throw new AiError('AiNotConfigured', '服务端尚未配置 DEEPSEEK_API_KEY（请在项目根目录 .env 中设置后重启）', 503);
  }
  const name = String((input && input.name) || '').trim().slice(0, 64);
  const symbol = String((input && input.symbol) || '').trim().toUpperCase().slice(0, 16);
  const draft = String((input && input.description) || '').trim().slice(0, 500);
  if (!name && !symbol) {
    throw new AiError('BadRequest', '请先填写代币名称或符号，再生成介绍', 400);
  }

  const sys =
    '你是一位加密社区文案写手，为 X Layer 上的公平发射台 Xflare 撰写代币介绍。' +
    '写作要求：使用简体中文（技术名词保留英文）；2 句话、60–140 个汉字；只描述代币定位、社区与回购销毁/交易税机制带来的叙事，' +
    '不要编造团队背景、融资金额、交易所上线、审计或任何保本/固定收益/暴涨承诺；不要使用 emoji、话题标签或引号包裹全文；直接输出介绍正文，不要标题和前缀。';
  let user = `代币名称：${name || '未命名'}\n代币符号：${symbol || 'TBD'}\n交易机制：每笔买卖收取交易税，创作者费用的一部分自动回购并发送到黑洞销毁；未来迁移后流动性永久锁定。`;
  if (draft) user += `\n创建者的草稿想法（请在此基础上润色扩写，保留原意）：${draft}`;

  const url = baseUrl() + '/chat/completions';
  const timeoutMs = Math.max(5000, Math.min(120000, Number(process.env.DEEPSEEK_TIMEOUT_MS || 45000)));
  const res = await postJson(
    url,
    { Authorization: `Bearer ${apiKey()}` },
    {
      model: model(),
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature: 0.9,
      // deepseek-flash is a reasoning model: it spends tokens on hidden `reasoning_content`
      // before writing the answer, so max_tokens must cover both (400 was not enough).
      max_tokens: Math.max(512, Math.min(8000, Number(process.env.DEEPSEEK_MAX_TOKENS || 3000))),
      stream: false,
    },
    timeoutMs
  );

  if (res.status === 401 || res.status === 403) {
    throw new AiError('AiAuth', 'AI 服务鉴权失败：DEEPSEEK_API_KEY 无效或已过期', 502);
  }
  if (res.status === 402) {
    throw new AiError('AiBalance', 'AI 服务余额不足，请为 DeepSeek 账户充值后重试', 502);
  }
  if (res.status === 429) {
    throw new AiError('AiRateLimit', 'AI 服务请求过于频繁，请稍后再试', 429);
  }
  if (res.status < 200 || res.status >= 300 || !res.json) {
    const up = upstreamMessage(res.json).slice(0, 160);
    throw new AiError('AiUpstream', `AI 服务返回错误${res.status ? `（${res.status}）` : ''}${up ? '：' + up : ''}`, 502);
  }
  const choice = res.json.choices && res.json.choices[0];
  const content = choice && choice.message && choice.message.content;
  const text = cleanText(content, 260);
  if (!text) throw new AiError('AiEmpty', 'AI 服务没有返回内容，请重试', 502);
  return { text, model: res.json.model || model() };
}

module.exports = { describeToken, isConfigured, publicInfo, cleanText, AiError };
