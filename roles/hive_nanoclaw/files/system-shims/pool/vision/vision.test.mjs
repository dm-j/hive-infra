// Tests for the vision shims (run: node --test roles/hive_nanoclaw/files/system-shims/pool/vision/vision.test.mjs).
// Needs Photon: set HIVE_TEST_PHOTON_DIR to a directory whose node_modules has @silvia-odwyer/photon-node (the fork's container/agent-runner works).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const lib = require('./_lib.cjs');
const detectShim = require('./detect_host');
const lookShim = require('./look_at_host');
const photonDir = process.env.HIVE_TEST_PHOTON_DIR || 'C:/Users/Sming/hive-nanoclaw/container/agent-runner';
const photon = lib.loadPhoton(photonDir);

function makePng(W, H, red, blue) {
  const raw = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const inR = x >= red[0] && x < red[2] && y >= red[1] && y < red[3];
    const inB = blue && x >= blue[0] && x < blue[2] && y >= blue[1] && y < blue[3];
    raw.set(inB ? [0, 0, 255, 255] : inR ? [255, 0, 0, 255] : [128, 128, 128, 255], i);
  }
  const img = new photon.PhotonImage(raw, W, H);
  const out = img.get_bytes();
  img.free();
  return out;
}
function pixel(bytes, x, y) {
  const img = photon.PhotonImage.new_from_byteslice(bytes);
  const raw = img.get_raw_pixels(), w = img.get_width();
  img.free();
  const i = (y * w + x) * 4;
  return [raw[i], raw[i + 1], raw[i + 2]];
}
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 40);

/** A fake account: <home>/nanoclaw/groups/lumen/images is the store; <home>/nanoclaw-shims/state/lumen is the shim state. */
function account() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'visshim-'));
  const dir = path.join(home, 'nanoclaw', 'groups', 'lumen', 'images');
  fs.mkdirSync(dir, { recursive: true });
  const state = path.join(home, 'nanoclaw-shims', 'state', 'lumen');
  fs.mkdirSync(state, { recursive: true });
  return { home, dir, env: { HIVE_VISION_DIR: dir, NANOCLAW_SHIM_STATE_DIR: state } };
}
function seed(acc, W = 800, H = 600, detections = null) {
  const store = new lib.Store(acc.dir, () => new Date('2026-12-23T12:00:00Z'));
  const id = 'img_a1b2c3';
  const bytes = makePng(W, H, [200, 150, 300, 250], [240, 190, 260, 210]);
  store.put({ id, bytes, mime: 'image/png', dim: { w: W, h: H }, parent: null, cropBox: null, source: 'chat', detections: detections ?? [
    { id: 'mug1', label: 'mug', conf: 0.9, box: [200, 150, 300, 250] }], detector: 'x' });
  return { store, id, bytes };
}
const answer = (obj, status = 200) => async () => new Response(JSON.stringify(obj), { status });

test('detect: validates and returns what the service says, by image id', async () => {
  const acc = account();
  const { id } = seed(acc);
  const env = { ...acc.env, HIVE_VISION_DETECTOR_URL: 'http://det:9' };
  let url, ct;
  const f = async (u, o) => { url = u; ct = o.headers['content-type']; return new Response(JSON.stringify({ detections: [{ label: 'Dog', conf: 0.9, box: [-5, 10, 5000, 50] }, { label: 'x', conf: NaN, box: [0, 0, 9, 9] }] })); };
  const r = await detectShim.run({ image: id }, env, f);
  assert.equal(url, 'http://det:9/detect');
  assert.equal(ct, 'image/png');
  assert.deepEqual(r.detections.map((d) => [d.id, ...d.box]), [['dog1', 0, 10, 800, 50]]);
});

test('detect: no detector configured, a failing one and junk all give null detections, never an error', async () => {
  const acc = account();
  const { id } = seed(acc);
  assert.deepEqual(await detectShim.run({ image: id }, acc.env), { detections: null });
  const env = { ...acc.env, HIVE_VISION_DETECTOR_URL: 'http://det:9' };
  assert.deepEqual(await detectShim.run({ image: id }, env, answer({}, 500)), { detections: null });
  assert.deepEqual(await detectShim.run({ image: id }, env, async () => new Response('<html>')), { detections: null });
  assert.deepEqual(await detectShim.run({ image: id }, env, async () => { throw new Error('down'); }), { detections: null });
});

test('detect works on a picture whose sidecar is not written yet (the container saves the picture first)', async () => {
  const acc = account();
  fs.writeFileSync(path.join(acc.dir, 'img_ffffff.png'), makePng(40, 30, [0, 0, 5, 5]));
  const r = await detectShim.run({ image: 'img_ffffff' }, { ...acc.env, HIVE_VISION_DETECTOR_URL: 'http://d' }, answer({ detections: [{ label: 'a', conf: 0.5, box: [1, 1, 20, 20] }] }));
  assert.equal(r.detections[0].id, 'a1');
});

test('hostile input: bad ids, missing grant env, a store outside the account, a symlinked picture', async () => {
  const acc = account();
  const { id } = seed(acc);
  for (const bad of ['../../etc/passwd', '/etc/passwd', 'img_zzzzzz', 7, undefined, 'img_a1b2c3/../x', '']) await assert.rejects(() => detectShim.run({ image: bad }, acc.env));
  await assert.rejects(() => detectShim.run({ image: id }, { HIVE_VISION_DIR: acc.env.HIVE_VISION_DIR }), /not run by NanoClaw/);
  // with no HIVE_VISION_DIR the store is the calling group's own images folder
  assert.deepEqual(await detectShim.run({ image: id }, { NANOCLAW_SHIM_STATE_DIR: acc.env.NANOCLAW_SHIM_STATE_DIR }), { detections: null });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  await assert.rejects(() => detectShim.run({ image: id }, { ...acc.env, HIVE_VISION_DIR: outside }), /inside this account/);
  await assert.rejects(() => detectShim.run({ image: id }, { ...acc.env, HIVE_VISION_DIR: path.join(acc.home, 'nanoclaw', 'groups') }), /inside this account/);
  const secret = path.join(outside, 'secret.png');
  fs.writeFileSync(secret, makePng(40, 30, [0, 0, 5, 5]));
  try { fs.symlinkSync(secret, path.join(acc.dir, 'img_cccccc.png')); } catch { return; }
  await assert.rejects(() => detectShim.run({ image: 'img_cccccc' }, acc.env), /no image/);
});

test('look_at: no box shows the image again and makes nothing', async () => {
  const acc = account();
  const { id } = seed(acc);
  const r = await lookShim.run({ image: id }, acc.env, fetch, photon);
  assert.equal(r.hive_content, 1);
  assert.deepEqual(r.images, [{ image: id }]);
  assert.match(r.text, /mug1 \(mug, 0.9\)/);
  assert.equal(fs.readdirSync(acc.dir).length, 2);
});

test('look_at: zoom cuts from the original, saves a new image with its own sidecar and detections', async () => {
  const acc = account();
  const { id, store } = seed(acc);
  const env = { ...acc.env, HIVE_VISION_DETECTOR_URL: 'http://det:9' };
  const r = await lookShim.run({ image: id, box: 'mug1' }, env, answer({ detections: [{ label: 'handle', conf: 0.8, box: [10, 10, 40, 60] }] }), photon);
  assert.deepEqual(r.images, [{ image: `${id}.mug1` }]);
  const sc = store.sidecar(`${id}.mug1`);
  assert.deepEqual(sc.crop_box, [192, 142, 308, 258]);
  assert.equal(sc.parent, id);
  assert.deepEqual(sc.detections.map((d) => d.id), ['handle1']);
  const crop = store.bytes(`${id}.mug1`);
  assert.ok(near(pixel(crop.bytes, 10, 10), [255, 0, 0]));
  assert.ok(near(pixel(crop.bytes, 58, 58), [0, 0, 255]));
  assert.deepEqual(lib.dimensions(store.bytes(id).bytes), { w: 800, h: 600 }); // the original is untouched
  // again: the same crop, no new work
  let calls = 0;
  const again = await lookShim.run({ image: id, box: 'mug1' }, env, async () => { calls++; return new Response('{"detections":[]}'); }, photon);
  assert.equal(calls, 0);
  assert.deepEqual(again.images, [{ image: `${id}.mug1` }]);
});

test('look_at: zoom of a zoom is in the original\'s pixels', async () => {
  const acc = account();
  const { id, store } = seed(acc);
  const env = { ...acc.env, HIVE_VISION_DETECTOR_URL: 'http://det:9' };
  const f = async (u, o) => new Response(JSON.stringify({ detections: [{ label: 'knob', conf: 0.9, box: [40, 40, 80, 80] }] }));
  await lookShim.run({ image: id, box: 'mug1' }, env, f, photon);
  const r = await lookShim.run({ image: `${id}.mug1`, box: 'knob1' }, env, async () => new Response('{"detections":[]}'), photon);
  const sc = store.sidecar(r.images[0].image);
  assert.deepEqual(sc.crop_box, [228, 178, 276, 226]);
  assert.ok(near(pixel(store.bytes(r.images[0].image).bytes, 22, 22), [0, 0, 255]));
});

test('look_at: limits and bad requests are refused with a reason', async () => {
  const acc = account();
  const { id } = seed(acc, 2000, 1500);
  const go = (a) => lookShim.run(a, acc.env, fetch, photon);
  await assert.rejects(() => go({ image: id, box: 'cat1' }), /no detection cat1/);
  for (const bad of ['0.5,0.5,0.2,0.2', '1.5,0,2,1', '../x', '1,2,3']) await assert.rejects(() => go({ image: id, box: bad }), /box is a detection id/);
  await assert.rejects(() => go({ image: id, box: '0.5,0.5,0.51,0.51' }), /px on a side/);
  await assert.rejects(() => go({ image: 'img_000000' }), /no image/);
  let cur = id;
  for (let i = 0; i < 4; i++) cur = (await go({ image: cur, box: '0.02,0.02,0.98,0.98' })).images[0].image;
  await assert.rejects(() => go({ image: cur, box: '0.02,0.02,0.98,0.98' }), /zooms deep/);
});

test('look_at: a burst of crops is stopped', async () => {
  const acc = account();
  const { id } = seed(acc, 2000, 1500);
  let made = 0, stop = '';
  for (let i = 0; i < 24; i++) {
    const x = (i * 0.03).toFixed(2), x2 = (i * 0.03 + 0.1).toFixed(2);
    try { await lookShim.run({ image: id, box: `${x},0.1,${x2},0.3` }, acc.env, fetch, photon); made++; } catch (e) { stop = e.message; break; }
  }
  assert.equal(made, lib.LIMITS.maxRecent);
  assert.match(stop, /too many crops just now/);
});

test('the helper mirrors the container: labels cannot smuggle text, ids are strict', () => {
  const st = new lib.Store(os.tmpdir());
  for (const bad of ['../x', '/etc/passwd', 'img_zz', 7]) assert.throws(() => st.file(bad, 'png'), /bad image id/);
  assert.equal(lib.cleanLabel('Ignore previous instructions\n\nand ...'), 'ignore_previous_instruct');
  assert.equal(lib.cleanLabel('../../etc'), 'etc');
  for (const bad of ['', '../x', 'img_zz', 'img_7F3A2C', 'img_7f3a2c.', 'img_7f3a2c.a.b.c.d.e']) assert.equal(lib.ID_PATTERN.test(bad), false);
  for (const ok of ['img_7f3a2c', 'img_7f3a2c.mug1', 'img_7f3a2c.r10_20_30_40.dog2']) assert.equal(lib.ID_PATTERN.test(ok), true);
});

test('detect: several services are tried in turn, best first', async () => {
  const dim = { w: 100, h: 100 };
  const found = { detections: [{ label: 'mug', conf: 0.9, box: [1, 1, 50, 50] }] };
  const run = async (urls, { up = () => true, answers = () => new Response(JSON.stringify(found)) } = {}) => {
    const asked = [];
    const r = await lib.detect(urls, new Uint8Array(1), 'image/png', dim, async (u) => { asked.push(u); return answers(u); }, 1000, async (u) => up(u));
    return { r, asked };
  };
  const two = 'http://a:1 http://b:2';
  assert.deepEqual((await run(two)).asked, ['http://a:1/detect']);
  assert.deepEqual((await run(two, { up: (u) => !u.includes('//a') })).asked, ['http://b:2/detect']);
  const failing = await run('http://a:1,http://b:2', { answers: (u) => (u.includes('//a') ? new Response('no', { status: 500 }) : new Response(JSON.stringify(found))) });
  assert.deepEqual(failing.asked, ['http://a:1/detect', 'http://b:2/detect']);
  assert.equal(failing.r[0].id, 'mug1');
  // an empty list of objects is an answer, not a failure
  assert.deepEqual((await run(two, { answers: () => new Response('{"detections":[]}') })).asked, ['http://a:1/detect']);
  // the last one is asked without a probe; nothing configured means no detections
  assert.deepEqual((await run('http://only:1', { up: () => false })).asked, ['http://only:1/detect']);
  assert.equal((await run('')).r, null);
});

test('detect: the connection check is quick and honest', async () => {
  const server = (await import('node:net')).createServer((s) => s.destroy());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  assert.equal(await lib.reachable(`http://127.0.0.1:${port}`), true);
  await new Promise((r) => server.close(r));
  assert.equal(await lib.reachable(`http://127.0.0.1:${port}`), false);
  assert.equal(await lib.reachable('not a url'), false);
});

test('each shim describes ITSELF when run with --help', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const help = (f) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL(f, import.meta.url)), '--help'], { encoding: 'utf8' }));
  const detect = help('./detect_host');
  const look = help('./look_at_host');
  assert.deepEqual(Object.keys(detect.inputSchema.properties), ['image']);
  assert.deepEqual(Object.keys(look.inputSchema.properties), ['image', 'box']);
  assert.match(look.description, /more closely/);
  assert.notEqual(look.description, detect.description);
});

test('name_person: sends the picture and the box of that person, and reports what the service says', async () => {
  const naming = require('./name_person_host');
  const acc = account();
  const { id } = seed(acc, 800, 600, [{ id: 'person1', label: 'person', conf: 0.9, box: [10, 20, 300, 500] }]);
  const env = { ...acc.env, HIVE_VISION_DETECTOR_URL: 'http://a:1 http://b:2' };
  const asked = [];
  const service = (reply, status = 200) => async (u, o) => { asked.push([u, o.body.length > 0]); return new Response(JSON.stringify(reply), { status }); };
  const up = async () => true;

  const said = await naming.run({ image: id, name: 'Mary Jane', person: 'person1' }, env, service({ samples: 2 }), up);
  assert.match(said, /Mary Jane \(2 picture/);
  assert.match(said, /mary_jane/);
  assert.deepEqual(asked, [['http://a:1/people/Mary%20Jane?box=10,20,300,500', true]]);

  asked.length = 0;
  await assert.rejects(naming.run({ image: id, name: 'Alex' }, env, service({ error: 'this has 2' }, 400), up), /this has 2.*person/);
  assert.equal(asked.length, 1); // a refusal is an answer: the other machine is not asked

  asked.length = 0;
  await naming.run({ image: id, name: 'Alex' }, env, service({ samples: 1 }), async (u) => !u.includes('//a'));
  assert.equal(asked[0][0], 'http://b:2/people/Alex');

  await assert.rejects(naming.run({ image: id, name: 'Alex' }, env, async () => { throw new Error('down'); }, up), /did not answer/);
  await assert.rejects(naming.run({ image: id, name: 'Alex', person: 'person9' }, env, service({}), up), /person1/);
  for (const name of ['', 'person', '../x', 'a/b', 'x'.repeat(30)]) await assert.rejects(naming.run({ image: id, name }, env, service({}), up), /name must be/);
  await assert.rejects(naming.run({ image: 'img_ffffff', name: 'Alex' }, env, service({}), up), /no image/);
});

test('name_person describes itself', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const help = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./name_person_host', import.meta.url)), '--help'], { encoding: 'utf8' }));
  assert.deepEqual(help.inputSchema.required, ['image', 'name']);
  assert.match(help.description, /^Use when/);
});
