'use strict';

const fs = require('fs');
const path = require('path');

/** Tiny JSON-file backed store for EIP-191 terms signatures (shared by demo and live mode). */
class SignatureStore {
  constructor(file) {
    this.file = file;
    this.records = [];
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (Array.isArray(raw)) this.records = raw;
      }
    } catch (e) {
      console.warn('[store] failed to read', this.file, e.message);
      this.records = [];
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.records, null, 2));
    } catch (e) {
      console.warn('[store] failed to write', this.file, e.message);
    }
  }

  forToken(token) {
    const t = String(token || '').toLowerCase();
    return this.records
      .filter((r) => String(r.token).toLowerCase() === t)
      .sort((a, b) => a.signedAt - b.signedAt);
  }

  /** @returns {{ record: object, existing: boolean }} */
  add(rec) {
    const token = String(rec.token).toLowerCase();
    const wallet = String(rec.wallet).toLowerCase();
    const found = this.records.find(
      (r) => String(r.token).toLowerCase() === token && String(r.wallet).toLowerCase() === wallet && r.signature === rec.signature
    );
    if (found) return { record: found, existing: true };
    const record = {
      id: 'sig_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e6).toString(36),
      token,
      launch: String(rec.launch || '').toLowerCase(),
      wallet,
      signature: rec.signature,
      termsHash: rec.termsHash,
      termsText: rec.termsText,
      signedAt: rec.signedAt,
    };
    this.records.push(record);
    this.save();
    return { record, existing: false };
  }

  count() {
    return this.records.length;
  }
}

module.exports = { SignatureStore };
