import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ListingStore } from '../src/store.mjs';

function product(spu, fingerprint = 'fingerprint-1') {
  return {
    folder: `/materials/${spu}`,
    spu,
    title: `商品 ${spu}`,
    categoryPath: ['一级类目', '二级类目'],
    attributes: {},
    skus: [{ code: `${spu}-1`, specs: {}, price: '10.00', stock: 5 }],
    mainImages: [{ path: `/materials/${spu}/main.jpg`, sha256: 'main' }],
    detailImages: [{ path: `/materials/${spu}/detail.jpg`, sha256: 'detail' }],
    fingerprint,
  };
}

async function openStores(t) {
  const dir = await mkdtemp(join(tmpdir(), 'douyin-store-'));
  const dbPath = join(dir, 'listing.sqlite');
  const first = new ListingStore(dbPath);
  const second = new ListingStore(dbPath);
  t.after(async () => {
    first.close();
    second.close();
    await rm(dir, { recursive: true, force: true });
  });
  return [first, second];
}

test('registers idempotently, rejects stale fingerprints and locks materials after draft starts', async (t) => {
  const [store, other] = await openStores(t);
  const key = { stage: 'draft', spu: 'SPU-1', scope: 'shop-1' };
  const original = product(key.spu);
  assert.equal(store.show(key.spu), null);
  assert.throws(() => store.begin(key), /先导入/);
  assert.deepEqual(store.register(original), { outcome: 'registered', product: original });
  assert.equal(other.register(original).outcome, 'unchanged');
  assert.deepEqual(store.status().unstarted.map(({ spu }) => spu), [key.spu]);

  const changed = product(key.spu, 'fingerprint-2');
  assert.equal(other.register(changed).outcome, 'updated');
  assert.throws(() => store.begin({ ...key, fingerprint: original.fingerprint }), /登记素材已变动/);
  assert.throws(() => store.begin({ ...key, stage: 'erp' }), /抖店草稿/);
  assert.equal(store.begin({ ...key, fingerprint: changed.fingerprint }).state, 'started');
  assert.throws(() => other.begin(key), /已有草稿流程记录/);
  assert.throws(() => other.register(original), /素材指纹发生变化/);
  assert.equal(other.register(changed).outcome, 'unchanged');
  assert.deepEqual(other.show(key.spu).product, changed);
  assert.deepEqual(other.show(key.spu).events[0].metadata, { fingerprint: changed.fingerprint });
  assert.deepEqual(other.status().unstarted, []);
});

test('persists a pause, requires read-back evidence and deduplicates draft IDs per shop', async (t) => {
  const [store, other] = await openStores(t);
  const key = { spu: 'SPU-1', scope: 'shop-1' };
  const evidence = { source: 'draft list', observedStatus: 'draft' };
  store.register(product(key.spu));
  assert.throws(() => store.verify({ ...key, remoteId: '001', evidence }), /尚未开始/);
  store.begin(key);
  assert.equal(store.pause({ ...key, reason: 'captcha', detail: '等待人工处理' }).state, 'paused');
  assert.throws(() => other.begin(key), /paused/);
  assert.throws(() => other.verify({ ...key, remoteId: '001', evidence: {} }), /回读证据/);
  assert.equal(other.show(key.spu).records[0].state, 'paused');

  const verified = other.verify({ ...key, remoteId: '001', evidence });
  assert.equal(verified.state, 'verified');
  assert.equal(verified.remoteId, '001');
  assert.deepEqual(verified.evidence, evidence);
  assert.deepEqual(store.verify({ ...key, remoteId: '001', evidence: '再次回读' }), verified);
  assert.throws(() => store.verify({ ...key, remoteId: '002', evidence }), /其他平台记录 ID/);
  assert.throws(() => store.pause({ ...key, reason: 'captcha' }), /已经回读核验/);
  assert.throws(() => store.begin(key), /verified/);

  const events = store.show(key.spu).events;
  assert.deepEqual(events.map(({ state }) => state), ['started', 'paused', 'verified']);
  assert.deepEqual(events[1].metadata, { reason: 'captcha', detail: '等待人工处理' });
  assert.deepEqual(events[2].metadata, { remoteId: '001', evidence });

  const another = { ...key, spu: 'SPU-2' };
  store.register(product(another.spu));
  store.begin(another);
  assert.throws(() => other.verify({ ...another, remoteId: '001', evidence }), /已绑定商品「SPU-1」/);
  assert.equal(other.show(another.spu).records[0].state, 'started');
  const secondShop = { ...another, scope: 'shop-2' };
  other.begin(secondShop);
  assert.equal(other.verify({ ...secondShop, remoteId: '001', evidence }).state, 'verified');
});
