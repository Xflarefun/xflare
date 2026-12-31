'use strict';

const { keccak256, toUtf8Bytes, getAddress } = require('ethers');

function seedFrom(str) {
  const h = keccak256(toUtf8Bytes(String(str)));
  return parseInt(h.slice(2, 10), 16) >>> 0;
}

function mulberry32(a) {
  let s = a >>> 0;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addrFrom(label) {
  const h = keccak256(toUtf8Bytes('xflare-addr:' + label));
  return getAddress('0x' + h.slice(-40)).toLowerCase();
}

function hashOf(text) {
  return keccak256(toUtf8Bytes(String(text)));
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

/** Deterministic abstract SVG avatar for a seed string. */
function avatarSvg(seed) {
  const h = keccak256(toUtf8Bytes('xflare-avatar-v1:' + String(seed)));
  const b = (i) => parseInt(h.slice(2 + i * 2, 4 + i * 2), 16);
  const hue1 = b(0) * 360 / 256;
  const hue2 = (hue1 + 60 + (b(1) % 150)) % 360;
  const hue3 = (hue1 + 180 + (b(2) % 60)) % 360;
  const dark1 = 8 + (b(3) % 8);
  const dark2 = 14 + (b(4) % 10);
  const variant = b(5) % 8;
  const rot = (b(6) % 60) - 30;
  const c1 = `hsl(${hue1.toFixed(0)} 85% ${58 + (b(7) % 14)}%)`;
  const c2 = `hsl(${hue3.toFixed(0)} 90% 76%)`;
  const bgA = `hsl(${hue2.toFixed(0)} 55% ${dark2}%)`;
  const bgB = `hsl(${hue1.toFixed(0)} 45% ${dark1}%)`;
  const cx = 30 + (b(8) % 40);
  const cy = 26 + (b(9) % 36);
  const r = 26 + (b(10) % 16);
  const bx = 70 + (b(11) % 30);
  const by = 70 + (b(12) % 30);

  const glyphs = [
    // bolt
    `<path d="M72 22 42 68h20l-8 38 34-52H68z" fill="${c1}" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/>`,
    // diamond
    `<path d="M64 22 98 60 64 106 30 60z" fill="${c1}" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/><path d="M30 60h68M64 22 50 60l14 46 14-46z" stroke="${c2}" stroke-width="1.6" fill="none" opacity=".75"/>`,
    // planet + ring
    `<circle cx="64" cy="64" r="24" fill="${c1}" stroke="${c2}" stroke-width="2.5"/><ellipse cx="64" cy="64" rx="44" ry="13" fill="none" stroke="${c2}" stroke-width="3" transform="rotate(-22 64 64)"/>`,
    // flame
    `<path d="M64 20c8 18 26 24 24 48-1 18-12 32-24 38-12-6-23-20-24-38-2-24 16-30 24-48z" fill="${c1}" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/><path d="M64 58c4 8 11 12 10 24-1 7-5 13-10 17-5-4-9-10-10-17-1-12 6-16 10-24z" fill="${c2}" opacity=".9"/>`,
    // hex ring
    `<path d="M64 20 100 41v46L64 108 28 87V41z" fill="${c1}" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/><path d="M64 42 82 52.5v23L64 86 46 75.5v-23z" fill="none" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/>`,
    // cube
    `<path d="M64 20 100 41v46L64 108 28 87V41z" fill="${c1}" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/><path d="M28 41l36 21 36-21M64 62v46" stroke="${c2}" stroke-width="2.5" fill="none"/>`,
    // waves
    `<path d="M20 46c12-14 24 14 36 0s24 14 36 0 24 14 36 0M20 68c12-14 24 14 36 0s24 14 36 0 24 14 36 0M20 90c12-14 24 14 36 0s24 14 36 0 24 14 36 0" fill="none" stroke="${c1}" stroke-width="7" stroke-linecap="round"/><path d="M20 46c12-14 24 14 36 0s24 14 36 0 24 14 36 0" fill="none" stroke="${c2}" stroke-width="2.5" stroke-linecap="round"/>`,
    // star burst
    `<path d="M64 18l11 30 32 2-25 20 8 31-26-17-26 17 8-31-25-20 32-2z" fill="${c1}" stroke="${c2}" stroke-width="2.5" stroke-linejoin="round"/>`,
  ];

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bgA}"/><stop offset="1" stop-color="${bgB}"/></linearGradient>` +
    `<radialGradient id="r" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${c1}" stop-opacity=".55"/><stop offset="1" stop-color="${c1}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="128" height="128" rx="30" fill="url(#g)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r + 22}" fill="url(#r)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${(r * 0.45).toFixed(0)}" fill="${c2}" opacity=".28"/>` +
    `<circle cx="${bx}" cy="${by}" r="${12 + (b(13) % 10)}" fill="none" stroke="${c2}" stroke-width="2" opacity=".38"/>` +
    `<circle cx="${128 - bx}" cy="${128 - by}" r="${4 + (b(14) % 5)}" fill="${c2}" opacity=".55"/>` +
    `<g transform="rotate(${rot} 64 64)">${glyphs[variant]}</g>` +
    `<rect x="1.5" y="1.5" width="125" height="125" rx="28.5" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="3"/>` +
    `</svg>`
  );
}

module.exports = { seedFrom, mulberry32, addrFrom, hashOf, randInt, pick, avatarSvg };
