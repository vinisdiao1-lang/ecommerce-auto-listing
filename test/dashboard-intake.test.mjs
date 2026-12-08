import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { planImages } from '../src/ai-assets.mjs';
import { createCatalog } from '../src/dashboard-catalog.mjs';
import { prepareDashboardInput } from '../src/dashboard-intake.mjs';
import { readProduct, readSourceProduct } from '../src/intake.mjs';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVJ8AAAAASUVORK5CYII=', 'base64');
const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
const upload = (name, file = image) => ({ name, base64: file.toString('base64') });
const base = {
  title: '测试棉衣', categoryPath: ['女装', '棉衣'], merchantCode: 'TEST-COTTON',
  specs: { 颜色: '黑色', 尺码: 'M' }, price: '39.90', stock: 8,
};

async function sandbox(t) {
  const folder = await mkdtemp(join(tmpdir(), 'dashboard-intake-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test('保留现成商品图的上传顺序和附件内容并合并重复登记', async (t) => {
  const folder = await sandbox(t);
  const request = {
    ...base, assetMode: 'ready',
    mainImages: [upload('主图.png')],
    detailImages: [upload('第二页.png'), upload('第一页.png')],
    customInfo: [{ name: '材质', value: '纯棉' }],
    attachments: [{ name: '质检报告', files: [upload('报告.pdf', pdf)] }],
  };
  const [first, duplicate] = await Promise.all([
    prepareDashboardInput(request, folder), prepareDashboardInput(request, folder),
  ]);
  assert.equal(first.fingerprint, duplicate.fingerprint);
  assert.equal(first.folder, duplicate.folder);
  const { metadata } = first;
  const product = await readProduct(first.folder);
  assert.deepEqual(metadata.detail.map(({ name }) => name), ['第二页.png', '第一页.png']);
  assert.deepEqual(product.detailImages.map(({ path }) => path), metadata.detail.map(({ path }) => join(product.folder, path)));
  assert.equal(metadata.white, null);
  assert.deepEqual(metadata.customInfo, request.customInfo);
  assert.deepEqual(await readFile(join(first.folder, metadata.attachments[0].files[0].path)), pdf);
  assert.deepEqual(product.attributes, {});
});

test('白底图任务保留历史防重复指纹，并拒绝无效上传组合', async (t) => {
  const folder = await sandbox(t);
  const task = await prepareDashboardInput({ ...base, image: upload('白底图.png') }, folder);
  assert.equal(task.metadata.assetMode, 'ai');
  assert.equal(task.fingerprint, (await readSourceProduct(task.folder)).fingerprint);
  await assert.rejects(prepareDashboardInput({
    ...base, assetMode: 'ready', mainImages: [upload('主图.png')],
  }, folder), /至少上传一张主图和一张详情图/);
  await assert.rejects(prepareDashboardInput({
    ...base, image: upload('伪装图片.png', pdf),
  }, folder), /文件格式无效/);
  await assert.rejects(prepareDashboardInput({
    ...base, image: upload('白底图.png'), attachments: [{ name: '凭证', files: [upload('../报告.pdf', pdf)] }],
  }, folder), /文件名包含无效字符/);
});

test('分类模板保存通用字段，同图保留识别码且换图产生新编码', async (t) => {
  const folder = await sandbox(t);
  const db = new DatabaseSync(join(folder, 'dashboard.sqlite'));
  t.after(() => db.close());
  const catalog = createCatalog(db);
  const fields = {
    ...base, platform: 'doudian', assetMode: 'ai',
    customInfo: [{ name: '面料', value: '棉' }], attachmentCategories: ['检测资料'],
  };
  const template = catalog.save({ category: '女装', name: '常用棉衣', fields });
  assert.deepEqual(catalog.get(template.id).fields, fields);
  assert.throws(() => catalog.save({ category: '女装', name: '常用棉衣', fields }), /已有同名模板/);
  assert.equal(catalog.save({ category: '保暖服饰', name: '常用棉衣', fields }, template.id).id, template.id);

  const { id, name, category } = catalog.list()[0];
  const request = { ...fields, newImageIdentity: true };
  const source = { id, name, category };
  const first = await prepareDashboardInput({ ...request, whiteImages: [upload('正面.png'), upload('细节.png')] }, folder, source);
  const second = await prepareDashboardInput({ ...request, whiteImages: [upload('另一商品.png', Buffer.concat([image, Buffer.from([1])]))] }, folder, source);
  const repeated = await prepareDashboardInput({ ...request, whiteImages: [upload('正面.png'), upload('细节.png')] }, folder, source);
  assert.match(first.merchantCode, /^TEST-COTTON-[A-F0-9]{12}$/);
  assert.match(first.title, /^测试棉衣 [A-F0-9]{10}$/);
  assert.equal(repeated.fingerprint, first.fingerprint);
  assert.notEqual(first.merchantCode, second.merchantCode);
  const prepared = await readSourceProduct(first.folder);
  assert.equal(prepared.whiteImages.length, 2);
  assert.equal(prepared.whiteImages[0].path, join(prepared.folder, 'white/1.png'));
  assert.equal(prepared.skus[0].code, first.merchantCode);
  assert.deepEqual(first.metadata.catalog, source);
  const sameTitle = await prepareDashboardInput(
    { ...request, newImageIdentity: false, whiteImages: [upload('正面.png')] }, folder, source,
  );
  assert.equal(sameTitle.title, base.title);
  assert.equal(sameTitle.merchantCode, base.merchantCode);
  await assert.rejects(prepareDashboardInput(
    { ...request, whiteImages: Array(7).fill(upload('正面.png')) }, folder, source,
  ), /最多 6 项/);
});

test('出图素材按产品与设计参考分组，共用六张限额和独立的商品身份', async (t) => {
  const folder = await sandbox(t);
  const catalog = { id: 'unit-test', name: '模板', category: '女装' };
  const fields = { ...base, platform: 'doudian', newImageIdentity: true };
  const products = [upload('正面.png'), upload('模特.png')];
  const design = upload('风格.png', Buffer.concat([image, Buffer.from([1])]));
  const differentDesign = upload('另一风格.png', Buffer.concat([image, Buffer.from([2])]));
  const first = await prepareDashboardInput({ ...fields, productImages: products, referenceImages: [design] }, folder, catalog);
  const second = await prepareDashboardInput({ ...fields, productImages: products, referenceImages: [differentDesign] }, folder, catalog);
  assert.equal(first.merchantCode, second.merchantCode);
  assert.notEqual(first.fingerprint, second.fingerprint);
  assert.deepEqual(first.metadata.productImages.map(({ name }) => name), ['正面.png', '模特.png']);
  assert.deepEqual(first.metadata.referenceImages.map(({ name }) => name), ['风格.png']);
  const source = await readSourceProduct(first.folder);
  assert.equal(source.productImages.length, 2);
  assert.equal(source.referenceImages.length, 1);
  assert.match(planImages(source).detailPrompt, /第 1 至 2 张是产品图。.*第 3 张是设计参考图/);
  await assert.rejects(prepareDashboardInput({
    ...base, productImages: Array(6).fill(products[0]), referenceImages: [design],
  }, folder), /合计最多 6 张/);
  await assert.rejects(prepareDashboardInput({
    ...base, productImages: [], referenceImages: [design],
  }, folder), /至少上传一张产品图/);
});
