'use strict';

/**
 * Zero-dependency .env loader (Node 16 compatible).
 * Reads `server/.env` first, then the project root `.env`; keys already present
 * in `process.env` are never overridden. Supports `#` comments, blank lines,
 * `export KEY=value`, and single/double quoted values.
 */

const fs = require('fs');
const path = require('path');

function parse(text) {
  const out = {};
  String(text || '')
    .split(/\r?\n/)
    .forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) return;
      const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) return;
      const key = m[1];
      let value = m[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        value = value.slice(1, -1);
      } else {
        // strip an unquoted trailing comment (" # ...")
        const hash = value.search(/\s#/);
        if (hash >= 0) value = value.slice(0, hash).trim();
      }
      value = value.replace(/\\n/g, '\n');
      out[key] = value;
    });
  return out;
}

function loadFile(file, override) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (_) {
    return [];
  }
  const parsed = parse(text);
  const loaded = [];
  Object.keys(parsed).forEach((key) => {
    if (override || process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = parsed[key];
      loaded.push(key);
    }
  });
  return loaded;
}

let done = false;

function loadEnv() {
  if (done) return [];
  done = true;
  const rootDir = path.join(__dirname, '..');
  // server/.env has priority over the root .env; real environment variables always win.
  loadFile(path.join(__dirname, '.env'), false);
  return loadFile(path.join(rootDir, '.env'), false);
}

module.exports = { loadEnv, parse };
