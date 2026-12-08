import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planImages } from '../src/ai-assets.mjs';
import { groupBlocks, readGroupCopy, readProductAnalysis } from '../src/product-editorial.mjs';

test('产品证据和待核实内容共同进入出图约束', () => {
  assert.throws(() => readProductAnalysis({ features: '短款连帽' }), /目标人群/);
  const analysis = readProductAnalysis({features:'明黄色短款外套，前襟有拉链',scenario:'短途通勤的人想先看领口是否好搭',unknowns:'填充物成分未确认'});
  const { mainPrompt, detailPrompt } = planImages({ title:'外套', categoryPath:['服装'], productImages:[{}], referenceImages:[], analysis });
  for (const prompt of [mainPrompt, detailPrompt]) {
    assert.match(prompt, /前襟有拉链.*短途通勤.*填充物成分未确认/);
    assert.match(prompt, /待核实信息.*不要出现在画面中/);
  }
});

test('快团团文案检查和图文交替排序', () => {
  const input = { title:'明黄色连帽外套', opening:'早上通勤想搭短款外套，怕衣摆遮住高腰裤时，可以先看衣长。🧥',
    recommendation:'照片里是连帽和拉链，搭简单的内搭就可以。', tips:'本次为 M 码，请先看规格。' };
  assert.throws(() => readGroupCopy({ ...input, title:'全网最低！' }), /绝对化/);
  assert.throws(() => readGroupCopy({ ...input, recommendation:'100人已跟团' }), /口碑/);
  assert.throws(() => readGroupCopy({ ...input, tips:'' }), /选购提示/);
  assert.deepEqual(groupBlocks(readGroupCopy(input), ['main.jpg','detail.jpg']), [
    { kind: 'text', value: input.opening },
    { kind: 'image', value: 'main.jpg' },
    { kind: 'text', value: input.recommendation },
    { kind: 'image', value: 'detail.jpg' },
    { kind: 'text', value: input.tips },
  ]);
});
