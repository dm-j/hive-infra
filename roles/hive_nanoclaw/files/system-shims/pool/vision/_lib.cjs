'use strict';
// Managed by hive-infra. Helper for the vision shims (not a shim itself: the leading underscore keeps it out of the pool's tool list).
// Mirrors the fork's container/agent-runner/src/vision/* (store, detections, look_at) so both sides read and write the same files. See docs/lumen-vision.md.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');

const ID_PATTERN = /^img_[0-9a-f]{6}(\.[a-z0-9_]{1,40}){0,4}$/;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MAX_PIXELS = 40_000_000;
const MAX_FILE = 25 * 1024 * 1024;
const LIMITS = { maxDepth: 4, maxPerImage: 40, maxRecent: 16, recentMs: 5 * 60_000, minSide: 32, margin: 0.08 };

function sniff(b) {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

function dimensions(b) {
  const mime = sniff(b);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (mime === 'image/png') return b.length >= 24 ? { w: dv.getUint32(16), h: dv.getUint32(20) } : null;
    if (mime === 'image/gif') return b.length >= 10 ? { w: dv.getUint16(6, true), h: dv.getUint16(8, true) } : null;
    if (mime === 'image/jpeg') {
      for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: dv.getUint16(i + 5), w: dv.getUint16(i + 7) };
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) i += 2; else i += 2 + dv.getUint16(i + 2);
      }
      return null;
    }
    if (mime === 'image/webp') {
      const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (kind === 'VP8X' && b.length >= 30) return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      if (kind === 'VP8 ' && b.length >= 30) return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff };
      if (kind === 'VP8L' && b.length >= 25) { const v = dv.getUint32(21, true); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    }
  } catch { return null; }
  return null;
}

// ---- detections: what a detector says is untrusted ------------------------------------------------------------------------------------
function cleanLabel(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  return s || null;
}

function validateDetections(raw, dim) {
  const list = raw && raw.detections;
  if (!Array.isArray(list)) return null;
  const items = [];
  for (const d of list) {
    const label = cleanLabel(d && d.label);
    const conf = d && d.conf;
    const b = d && d.box;
    if (!label || typeof conf !== 'number' || !Number.isFinite(conf) || conf < 0.2 || conf > 1) continue;
    if (!Array.isArray(b) || b.length !== 4 || !b.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    const x0 = Math.max(0, Math.min(b[0], b[2])), y0 = Math.max(0, Math.min(b[1], b[3]));
    const x1 = Math.min(dim.w, Math.max(b[0], b[2])), y1 = Math.min(dim.h, Math.max(b[1], b[3]));
    if (x1 - x0 < 2 || y1 - y0 < 2) continue;
    items.push({ label, conf: Math.round(conf * 1000) / 1000, box: [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)] });
  }
  items.sort((a, b) => b.conf - a.conf);
  const counts = new Map();
  return items.slice(0, 40).map((d) => {
    const n = (counts.get(d.label) || 0) + 1;
    counts.set(d.label, n);
    return { id: `${d.label}${n}`, ...d };
  });
}

// HIVE_VISION_DETECTOR_URL may name several services, separated by spaces or commas, best first: each is tried in turn until one answers.
// All but the last get a quick connection check and a shorter wait, so a machine that is asleep or off costs seconds, not a minute.
const PROBE_MS = 1500;
const EARLIER_TIMEOUT_MS = 20_000;

function reachable(url, ms = PROBE_MS) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { return resolve(false); }
    const socket = net.connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(ms, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function detectAt(url, bytes, mime, dim, fetchImpl, timeoutMs) {
  try {
    const res = await fetchImpl(`${url.replace(/\/+$/, '')}/detect`, { method: 'POST', headers: { 'content-type': mime }, body: bytes, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 256 * 1024) return null;
    return validateDetections(JSON.parse(text), dim);
  } catch { return null; }
}

async function detect(urls, bytes, mime, dim, fetchImpl = fetch, timeoutMs = 60_000, probe = reachable) {
  const list = String(urls || '').split(/[\s,]+/).filter(Boolean);
  for (let i = 0; i < list.length; i++) {
    const last = i === list.length - 1;
    if (!last && !(await probe(list[i]))) continue;
    const found = await detectAt(list[i], bytes, mime, dim, fetchImpl, last ? timeoutMs : Math.min(timeoutMs, EARLIER_TIMEOUT_MS));
    if (found !== null) return found;
  }
  return null;
}

// ---- the store (a plain directory; ids are the only names a caller gives) -------------------------------------------------------------
class Store {
  constructor(root, now = () => new Date()) {
    if (!root || !path.isAbsolute(root)) throw new Error('the image store directory is not configured');
    this.root = root;
    this.now = now;
  }
  file(id, ext) {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('bad image id');
    return path.join(this.root, `${id}.${ext}`);
  }
  readRegular(file) {
    const st = fs.lstatSync(file); // a symlink is not followed
    if (!st.isFile() || st.size > MAX_FILE) return null;
    return fs.readFileSync(file);
  }
  sidecar(id) {
    try {
      const raw = this.readRegular(this.file(id, 'json'));
      const sc = raw && JSON.parse(raw.toString('utf8'));
      return sc && sc.image === id ? sc : null;
    } catch { return null; }
  }
  bytes(id) {
    const sc = this.sidecar(id);
    if (!sc || !EXT[sc.mime]) return null;
    try { const b = this.readRegular(this.file(id, EXT[sc.mime])); return b ? { bytes: b, mime: sc.mime } : null; } catch { return null; }
  }
  /** The picture file for an id even when its sidecar is not written yet (the container saves the picture first, then asks for detections). */
  rawBytes(id) {
    for (const ext of Object.values(EXT)) {
      try { const b = this.readRegular(this.file(id, ext)); if (b) return { bytes: b, mime: sniff(b) }; } catch { /* next */ }
    }
    return null;
  }
  write(file, data) {
    fs.mkdirSync(this.root, { recursive: true });
    const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, data, { mode: 0o644 });
    fs.renameSync(tmp, file);
  }
  put({ id, bytes, mime, dim, parent, cropBox, source, detections, detector }) {
    this.write(this.file(id, EXT[mime]), bytes);
    const sc = { image: id, w: dim.w, h: dim.h, mime, parent, crop_box: cropBox, source, detections, detector, made: this.now().toISOString() };
    this.write(this.file(id, 'json'), JSON.stringify(sc, null, 2) + '\n');
    return sc;
  }
  descendants(id) {
    try { return fs.readdirSync(this.root).filter((f) => f.startsWith(`${id}.`) && f.endsWith('.json')).length; } catch { return 0; }
  }
  recentCrops() {
    const since = this.now().getTime() - LIMITS.recentMs;
    try {
      return fs.readdirSync(this.root).filter((f) => f.endsWith('.json') && f.indexOf('.') !== f.lastIndexOf('.')).filter((f) => {
        try { return fs.statSync(path.join(this.root, f)).mtimeMs >= since; } catch { return false; }
      }).length;
    } catch { return 0; }
  }
}

// ---- cropping (Photon wasm, from the NanoClaw checkout's node_modules) -----------------------------------------------------------------
let photonMod = null;
function loadPhoton(fromDir) {
  if (photonMod) return photonMod;
  const req = createRequire(path.join(fromDir, 'noop.js'));
  photonMod = req('@silvia-odwyer/photon-node');
  return photonMod;
}

function padBox(b, margin, d) {
  const mx = (b.x1 - b.x0) * margin, my = (b.y1 - b.y0) * margin;
  return { x0: Math.max(0, Math.floor(b.x0 - mx)), y0: Math.max(0, Math.floor(b.y0 - my)), x1: Math.min(d.w, Math.ceil(b.x1 + mx)), y1: Math.min(d.h, Math.ceil(b.y1 + my)) };
}

function cropToJpeg(photon, src, box, quality = 92) {
  const d = dimensions(src);
  if (!d || d.w * d.h > MAX_PIXELS) throw new Error('image is not decodable or is too large');
  const img = photon.PhotonImage.new_from_byteslice(src);
  try {
    const x1 = Math.min(Math.max(0, Math.floor(box.x0)), img.get_width() - 1);
    const y1 = Math.min(Math.max(0, Math.floor(box.y0)), img.get_height() - 1);
    const x2 = Math.min(img.get_width(), Math.max(x1 + 1, Math.ceil(box.x1)));
    const y2 = Math.min(img.get_height(), Math.max(y1 + 1, Math.ceil(box.y1)));
    const c = photon.crop(img, x1, y1, x2, y2);
    try { return { bytes: c.get_bytes_jpeg(quality), mime: 'image/jpeg', w: c.get_width(), h: c.get_height() }; } finally { c.free(); }
  } finally { img.free(); }
}

function parseBox(box) {
  if (typeof box !== 'string') return null;
  const s = box.trim();
  if (/^[a-z0-9_]{1,40}$/.test(s)) return { det: s };
  const p = s.split(',').map((x) => Number(x.trim()));
  if (p.length !== 4 || !p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) || !(p[2] > p[0] && p[3] > p[1])) return null;
  return { frac: p };
}

const idDepth = (id) => id.split('.').length - 1;

/** View an image again (no box) or zoom into a box of it. Returns {ok:true, id, sidecar, created} or {ok:false, reason}. */
async function lookAt(store, photon, detectorUrl, image, box, opts = {}) {
  const no = (reason) => ({ ok: false, reason });
  const L = LIMITS;
  if (typeof image !== 'string' || !ID_PATTERN.test(image)) return no('that is not an image id (they look like img_7f3a2c)');
  const parent = store.sidecar(image);
  if (!parent || !store.bytes(image)) return no(`no image ${image} here`);
  if (box === undefined || box === null || box === '') return { ok: true, id: image, sidecar: parent, created: false };
  const want = parseBox(box);
  if (!want) return no('box is a detection id from that image (such as mug1) or four fractions x0,y0,x1,y1 between 0 and 1');
  let name, px;
  if (want.det) {
    const d = (parent.detections || []).find((x) => x.id === want.det);
    if (!d) return no(`image ${image} has no detection ${want.det}${parent.detections ? '' : ' (no detections were made for it)'}`);
    name = d.id; px = d.box;
  } else {
    px = [want.frac[0] * parent.w, want.frac[1] * parent.h, want.frac[2] * parent.w, want.frac[3] * parent.h].map(Math.round);
    name = `r${px.join('_')}`;
  }
  const id = `${image}.${name}`;
  if (idDepth(image) + 1 > L.maxDepth) return no(`already ${L.maxDepth} zooms deep; go back to a shallower image`);
  if (!ID_PATTERN.test(id)) return no('that crop would have an invalid id');
  const existing = store.sidecar(id);
  if (existing && store.bytes(id)) return { ok: true, id, sidecar: existing, created: false };
  const rootId = image.split('.')[0];
  const root = store.sidecar(rootId), rootBytes = store.bytes(rootId);
  if (!root || !rootBytes) return no(`the original ${rootId} is missing`);
  let b = px;
  if (parent.parent) {
    if (!parent.crop_box) return no('could not place that box on the original');
    b = [px[0] + parent.crop_box[0], px[1] + parent.crop_box[1], px[2] + parent.crop_box[0], px[3] + parent.crop_box[1]];
  } else if (parent.image !== root.image) return no('could not place that box on the original');
  if (store.descendants(rootId) >= L.maxPerImage) return no(`this picture already has ${L.maxPerImage} crops`);
  if (store.recentCrops() >= L.maxRecent) return no('too many crops just now; look at what you have first');
  const dim = { w: root.w, h: root.h };
  if (dim.w * dim.h > MAX_PIXELS) return no('the original is too large to crop');
  const padded = padBox({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }, L.margin, dim);
  if (padded.x1 - padded.x0 < L.minSide || padded.y1 - padded.y0 < L.minSide) return no(`that region is under ${L.minSide} px on a side in the original; there is nothing more to see`);
  let crop;
  try { crop = cropToJpeg(photon, rootBytes.bytes, padded); } catch (e) { return no(`could not cut that crop: ${e.message}`); }
  const cd = dimensions(crop.bytes) || { w: crop.w, h: crop.h };
  const detections = await detect(detectorUrl, crop.bytes, crop.mime, cd, opts.fetch);
  const sc = store.put({ id, bytes: crop.bytes, mime: crop.mime, dim: cd, parent: image, cropBox: [padded.x0, padded.y0, padded.x1, padded.y1], source: null, detections, detector: detectorUrl ? 'shim' : null });
  return { ok: true, id, sidecar: sc, created: true };
}

function describeSidecar(sc) {
  const head = `[image ${sc.image}: ${sc.w}x${sc.h}${sc.parent ? `, a zoom into ${sc.parent}` : ''}`;
  if (sc.detections === null || sc.detections === undefined) return `${head}; objects: not available]`;
  if (sc.detections.length === 0) return `${head}; no objects found]`;
  const f = (n, of) => (n / of).toFixed(3);
  const lines = sc.detections.map((d) => `  ${d.id} (${d.label}, ${d.conf}) box ${f(d.box[0], sc.w)},${f(d.box[1], sc.h)},${f(d.box[2], sc.w)},${f(d.box[3], sc.h)}`);
  return `${head}; objects (box = x0,y0,x1,y1 as fractions of the image):\n${lines.join('\n')}]`;
}

module.exports = { ID_PATTERN, EXT, LIMITS, sniff, dimensions, cleanLabel, validateDetections, detect, reachable, Store, loadPhoton, padBox, cropToJpeg, parseBox, lookAt, describeSidecar };
