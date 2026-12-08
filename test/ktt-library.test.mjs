import assert from 'node:assert/strict';
import test from 'node:test';
import { kttLibraryInput } from '../src/ego-ktt-library.mjs';

const fixture = {
  title: '测试棉服',
  categoryPath: ['服装', '女装', '棉衣'],
  skus: [{ code: 'KTT-TEST', specs: { 颜色: '明黄色', 尺码: 'M' }, price: '199.00', stock: 10 }],
  mainImages: [{ path: '/test/main/01.jpg' }],
  detailImages: [{ path: '/test/detail/01.jpg' }],
};

test('快团团映射本平台类目，主图保持在详情图片之前', () => {
  const input = kttLibraryInput(fixture);
  assert.equal(input.category, '女装/女士精品>棉衣/棉服>棉衣/棉服');
  assert.deepEqual(input.paths, ['/test/main/01.jpg', '/test/detail/01.jpg']);
  assert.equal(input.stock, '10');
});

test('快团团拒绝未验证的 SKU 组合和过长商家编码', () => {
  assert.throws(() => kttLibraryInput({ ...fixture, skus: [...fixture.skus, ...fixture.skus] }), /一个/);
  assert.throws(() => kttLibraryInput({ ...fixture, skus: [{ ...fixture.skus[0], code: 'K'.repeat(31) }] }), /30/);
});
