import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { kttFlexibleLibraryInput, resolveKttCategory } from '../src/ego-ktt-library.mjs';
import { kttGroupInput } from '../src/ego-ktt-group.mjs';
import { readGroupBlocks } from '../src/product-editorial.mjs';
import {
  KttAutoStore,
  expandManifestSkus,
  loadKttAutoPackage,
  runKttAutoBatch,
  runKttAutoProduct,
} from '../src/ktt-auto-listing.mjs';

// Minimal valid 1x1 JPEG bytes for fast unit tests without needing external fixtures.
const tinyJpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64',
);

async function makeTempProduct(parent, name, manifestOverrides = {}, copyOverrides = undefined) {
  const dir = join(parent, name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '01-cover.jpg'), tinyJpeg);
  await writeFile(join(dir, '02-detail.jpg'), tinyJpeg);
  const manifest = {
    spu: `SPU-${name.toUpperCase()}`,
    title: `测试针织开衫 ${name}（藏青色 S/M/L）`,
    categoryPath: ['女装', '针织开衫'],
    price: '99',
    stock: 50,
    colors: ['藏青色'],
    sizes: ['S', 'M', 'L'],
    productAnalysis: {
      features: '深藏青正肩圆领针织开衫，7颗同色系哑光四孔扣，罗纹收口。',
      scenario: '早八通勤怕穿纯黑沉闷或落肩显壮。',
      unknowns: '具体面料成分比例待核实。',
    },
    ...manifestOverrides,
  };
  await writeFile(join(dir, 'product.json'), JSON.stringify(manifest, null, 2));
  if (copyOverrides !== null) {
    const copy = {
      title: `🧶99元测试预览｜${name} 藏青色正肩针织开衫✨`,
      blocks: [
        { kind: 'text', value: '救命🆘！早八通勤不知道穿什么？看这件正肩藏青开衫👇' },
        { kind: 'image', imageIndex: 0 },
        { kind: 'text', value: '✨细节特写：罗纹收口 + 7颗同色系哑光四孔扣👌' },
        { kind: 'image', imageIndex: 1 },
        { kind: 'text', value: '📌可选尺码 S/M/L，均价 99 元，具体成分下单前可联系团长确认💌' },
      ],
      ...copyOverrides,
    };
    await writeFile(join(dir, 'group-copy.json'), JSON.stringify(copy, null, 2));
  }
  return dir;
}

test('支持任意快团团类目别名与多 SKU 规格展开及校验', () => {
  assert.deepEqual(resolveKttCategory(['女装', '针织开衫']), {
    category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫',
    keyword: '针织开衫',
  });
  assert.deepEqual(resolveKttCategory(['食品保健', '零食', '坚果']), {
    category: '食品保健>零食>坚果',
    keyword: '坚果',
  });

  const expanded = expandManifestSkus({ price: 99, stock: 50, colors: ['藏青色', '燕麦色'], sizes: ['S', 'M'] }, 'KNIT-01');
  assert.equal(expanded.length, 4);
  assert.equal(expanded[0].price, '99.00');
  assert.deepEqual(expanded[0].specs, { 颜色: '藏青色', 尺码: 'S' });

  const flexible = kttFlexibleLibraryInput({
    title: '多色多码针织开衫',
    categoryPath: ['女装', '针织开衫'],
    skus: expanded,
    mainImages: [{ path: '/tmp/01.jpg' }],
    detailImages: [{ path: '/tmp/02.jpg' }],
  });
  assert.equal(flexible.category, '女装/女士精品>毛衣/针织衫>毛衣/针织衫');
  assert.equal(flexible.specGroups.length, 2);
  assert.equal(flexible.skus.length, 4);

  // Incomplete Cartesian product (missing one combination) must be rejected.
  assert.throws(() => kttFlexibleLibraryInput({
    title: '不完整组合',
    categoryPath: ['女装', '针织开衫'],
    skus: expanded.slice(0, 3),
    mainImages: [{ path: '/tmp/01.jpg' }],
  }), /2×2=4/);
});

test('小红书风多段图文 blocks 支持表情符号并拦截违禁绝对化词', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ktt-blocks-'));
  try {
    const img1 = join(dir, '01.jpg');
    const img2 = join(dir, '02.jpg');
    await writeFile(img1, tinyJpeg);
    await writeFile(img2, tinyJpeg);

    const parsed = await kttGroupInput({
      productTitle: '藏青色正肩针织开衫',
      title: '🧶99元拿捏清冷知识分子风✨',
      analysis: { features: '正肩圆领7颗扣', scenario: '早八通勤显瘦' },
      savePreview: true,
      blocks: [
        { kind: 'text', value: '救命🆘！早八通勤必看👇' },
        { kind: 'image', value: img1 },
        { kind: 'text', value: '✨正肩显瘦细节看这里👌' },
        { kind: 'image', value: img2 },
      ],
    });
    assert.equal(parsed.savePreview, true);
    assert.equal(parsed.blocks.length, 4);
    assert.deepEqual(parsed.images, [img1, img2]);

    assert.throws(() => readGroupBlocks({
      title: '闭眼入的针织开衫',
      blocks: [{ kind: 'text', value: '好看' }, { kind: 'image', value: img1 }],
    }), /绝对化/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('单品自动上架支持 dry-run、入库+保存预览、防重复跳过与断点续传', async () => {
  const work = await mkdtemp(join(tmpdir(), 'ktt-auto-run-'));
  const dataDir = join(work, '.local');
  try {
    const productDir = await makeTempProduct(work, 'cardigan');
    const pkg = await loadKttAutoPackage(productDir, { dataDir });
    assert.equal(pkg.libraryPayload.skus.length, 3);
    assert.equal(pkg.groupPayload.blocks.length, 5);

    const dry = await runKttAutoProduct({
      folder: productDir,
      args: { shop: '江鸟创意小铺', space: '2', page: 'p1' },
      dryRun: true,
      dataDir,
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.state, 'simulated');
    assert.equal(dry.skus, 3);
    assert.equal(dry.savePreview, true);

    let libCalls = 0;
    let groupCalls = 0;
    const drivers = {
      async saveLibrary({ onSave }) {
        libCalls += 1;
        await onSave({ rows: 3 });
        return { state: 'library-verified', materialId: '99887766', evidence: { combinations: 3 } };
      },
      async prepareGroup({ input }) {
        groupCalls += 1;
        assert.equal(input.savePreview, true);
        return {
          state: 'group-preview-verified',
          title: input.title,
          productTitle: input.productTitle,
          previewStatus: '预览中',
          priceLine: '¥99',
          modules: input.blocks.length,
          images: 2,
          saved: true,
          published: false,
        };
      },
    };

    // First live run executes library + savePreview.
    const first = await runKttAutoProduct({
      folder: productDir,
      args: { shop: '江鸟创意小铺', space: '2', page: 'p1' },
      dataDir,
      drivers,
    });
    assert.equal(first.ok, true);
    assert.equal(first.state, 'preview-verified');
    assert.equal(first.materialId, '99887766');
    assert.equal(first.published, false);
    assert.equal(libCalls, 1);
    assert.equal(groupCalls, 1);

    // Second run with same content must skip cleanly (dedup).
    const second = await runKttAutoProduct({
      folder: productDir,
      args: { shop: '江鸟创意小铺', space: '2', page: 'p1' },
      dataDir,
      drivers,
    });
    assert.equal(second.ok, true);
    assert.equal(second.state, 'skipped-duplicate');
    assert.equal(libCalls, 1);
    assert.equal(groupCalls, 1);

    // Simulate interruption right after library-verified: resume must skip library and only run group preview!
    const store = new KttAutoStore(join(dataDir, 'listing.sqlite'));
    store.upsert({
      shop: '江鸟创意小铺',
      spu: pkg.spu,
      title: pkg.libraryPayload.title,
      folder: pkg.folder,
      fingerprint: pkg.fingerprint,
      stage: 'library-verified',
      materialId: '99887766',
      attempts: 1,
    });
    store.close();

    const resumed = await runKttAutoProduct({
      folder: productDir,
      args: { shop: '江鸟创意小铺', space: '2', page: 'p1' },
      dataDir,
      drivers,
    });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.state, 'preview-verified');
    assert.equal(libCalls, 1);
    assert.equal(groupCalls, 2);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('批量自动上架忽略 _TEMPLATE 目录、遇人工暂停后续并输出汇总报告', async () => {
  const work = await mkdtemp(join(tmpdir(), 'ktt-auto-batch-'));
  const queue = join(work, 'queue');
  const dataDir = join(work, '.local');
  try {
    await mkdir(join(queue, '_TEMPLATE'), { recursive: true });
    await makeTempProduct(queue, '01-item-a');
    await makeTempProduct(queue, '02-item-b');
    await makeTempProduct(queue, '03-item-c');

    let count = 0;
    const batch = await runKttAutoBatch({
      batchDir: queue,
      args: { shop: '江鸟创意小铺', space: '2', page: 'p1' },
      dataDir,
      maxRetries: 0,
      drivers: {
        async saveLibrary({ onSave }) {
          count += 1;
          await onSave({ step: count });
          if (count === 2) return { state: 'manual', detail: '快团团要求人工授权或验证' };
          return { state: 'library-verified', materialId: `MAT-${count}` };
        },
        async prepareGroup({ input }) {
          return {
            state: 'group-preview-verified',
            title: input.title,
            productTitle: input.productTitle,
            previewStatus: '预览中',
            modules: input.blocks.length,
            images: 2,
            saved: true,
            published: false,
          };
        },
      },
    });
    assert.equal(batch.total, 3);
    assert.equal(batch.state, 'manual');
    assert.equal(batch.results[0].state, 'preview-verified');
    assert.equal(batch.results[1].state, 'manual');
    assert.equal(batch.results[2].state, 'pending-paused');
    assert.match(batch.reportJsonPath, /ktt-batch-.*\.json$/);
    assert.match(batch.reportMdPath, /ktt-batch-.*\.md$/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
