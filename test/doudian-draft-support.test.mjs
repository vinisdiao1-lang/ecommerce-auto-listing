import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSupport } from '../src/ego-create-draft.mjs';

// 测试数据：用户未说明的类目与规格字段用合成值补齐，只校验程序规则，不写商家后台。
function testProduct(overrides = {}) {
  return {
    spu: 'TEST-DOWN-JACKET-20261206',
    title: '测试羽绒服外套',
    categoryPath: ['服装', '女装', '棉衣'],
    attributes: {},
    skus: [{
      code: 'TEST-DOWN-JACKET-20261206-M',
      specs: { 颜色: '黄色', 尺码: 'M' },
      price: '99',
      stock: 110,
    }],
    ...overrides,
  };
}

test('测试数据满足自动草稿规则，并正确映射草稿字段', () => {
  const sku = assertSupport(testProduct());
  assert.deepEqual(sku, {
    code: 'TEST-DOWN-JACKET-20261206-M',
    color: '黄色',
    size: 'M',
    price: '99',
    stock: '110',
  });
});

test('颜色和尺码字段支持 颜色分类/尺码大小 别名', () => {
  const product = testProduct();
  product.skus[0].specs = { 颜色分类: '米色', 尺码大小: 'L' };
  const sku = assertSupport(product);
  assert.equal(sku.color, '米色');
  assert.equal(sku.size, 'L');
});

test('价格保留两位小数前的原始值，库存转为字符串', () => {
  const product = testProduct();
  product.skus[0].price = '199.90';
  product.skus[0].stock = 0;
  const sku = assertSupport(product);
  assert.equal(sku.price, '199.90');
  assert.equal(sku.stock, '0');
});

test('任务原始类目 服装-羽绒服 不被自动草稿支持', () => {
  const product = testProduct({ categoryPath: ['服装-羽绒服'] });
  assert.throws(() => assertSupport(product), /自动保存草稿仅支持服装 → 女装 → 棉衣/);
});

test('任务原始规格是两组颜色值，缺少独立尺码，不被支持', () => {
  const product = testProduct();
  product.skus[0].specs = { 黄色: '黑色', 米色: '粉色' };
  assert.throws(() => assertSupport(product), /SKU 需要独立的颜色和尺码值/);
});

test('需要填写属性的商品在自动草稿前停下', () => {
  const product = testProduct({ attributes: { 材质: '鸭绒' } });
  assert.throws(() => assertSupport(product), /需填写的商品属性/);
});
