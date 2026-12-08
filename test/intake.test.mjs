import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readBatch, readProduct } from '../src/intake.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII=', 'base64');

function material() {
  return {
    spu: 'TEST-SPU',
    title: '素材解析测试',
    categoryPath: ['目录', '子类目'],
    attributes: { 品牌: '测试' },
    skus: [{ code: 'SKU-1', specs: { 颜色: '黑色', 尺码: 'M' }, price: '29.9', stock: 0 }],
  };
}

async function makeSandbox(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'listing-intake-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return realpath(folder);
}

async function writeManifest(folder, manifest = material()) {
  await writeFile(path.join(folder, 'product.json'), JSON.stringify(manifest));
}

async function createMaterial(folder) {
  const main = path.join(folder, '主图');
  const detail = path.join(folder, '详情图');
  await mkdir(main, { recursive: true });
  await mkdir(detail);
  await writeFile(path.join(main, '10.PNG'), PNG);
  await writeFile(path.join(main, '2.png'), PNG);
  await writeFile(path.join(main, '说明.txt'), '说明');
  await writeFile(path.join(detail, '1.png'), PNG);
  await writeManifest(folder);
}

test('图片按数字顺序读取，相同素材换目录后指纹保持一致', async (t) => {
  const sandbox = await makeSandbox(t);
  const first = path.join(sandbox, '原图');
  const second = path.join(sandbox, '副本');
  await createMaterial(first);
  await cp(first, second, { recursive: true });

  const product = await readProduct(first);
  assert.equal(product.folder, first);
  assert.equal(product.skus[0].price, '29.90');
  assert.deepEqual(product.mainImages.map(({ path: filename }) => path.basename(filename)), ['2.png', '10.PNG']);
  assert.equal((await readProduct(second)).fingerprint, product.fingerprint);

  await writeFile(path.join(second, '主图', '10.PNG'), Buffer.concat([PNG, Buffer.from('changed')]));
  const changed = await readProduct(second);
  assert.notEqual(changed.fingerprint, product.fingerprint);

  await writeManifest(second, { ...material(), mainImages: ['主图/10.PNG', '主图/2.png'] });
  const reordered = await readProduct(second);
  assert.equal(path.basename(reordered.mainImages[0].path), '10.PNG');
  assert.notEqual(reordered.fingerprint, changed.fingerprint);
});

test('拒绝目录外素材和重复规格组合', async (t) => {
  const sandbox = await makeSandbox(t);
  const folder = path.join(sandbox, '商品');
  await createMaterial(folder);
  const outside = path.join(sandbox, '外部.png');
  await writeFile(outside, PNG);
  await symlink(outside, path.join(folder, '主图', '3.png'));
  await assert.rejects(readProduct(folder), /指向商品目录之外/);

  const manifest = material();
  const secondSku = { code: 'SKU-2', specs: { 尺码: 'M', 颜色: '黑色' }, price: '8.20', stock: 1 };
  manifest.skus.push(secondSku);
  await writeManifest(folder, manifest);
  await assert.rejects(readProduct(folder), /规格组合重复/);
});

test('批量读取返回有效商品及各失败目录的原因', async (t) => {
  const root = await makeSandbox(t);
  const valid = path.join(root, '商品1');
  const invalid = path.join(root, '商品2');
  await createMaterial(valid);
  await mkdir(invalid);

  const result = await readBatch(root);
  assert.deepEqual(result.products.map(({ folder }) => folder), [valid]);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].folder, invalid);
  assert.match(result.failures[0].message, /无法读取商品清单/);
});
