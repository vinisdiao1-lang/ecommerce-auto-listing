const inflated = /全网(?:最低|第一)|销量第一|绝对安全|零刺激|百分之百|100%有效|闭眼[囤入]|永不起球|永久有效|包治|根治|买了都说好|无限回购|无效退款|敏感肌都(?:能|可)|\d+人(?:在抢|已购买|已跟团)/u;

function field(input, key, label, max, required = true) {
  const text = typeof input?.[key] === 'string' ? input[key].trim() : '';
  if ((required && !text) || text.length > max) throw new Error(`${label}需要填写，最多 ${max} 字。`);
  return text;
}

export function readProductAnalysis(input) {
  if (!input) return null;
  return {
    features: field(input, 'features', '已核实产品特点', 1000),
    scenario: field(input, 'scenario', '目标人群与使用痛点', 500),
    unknowns: field(input, 'unknowns', '未核实信息', 500, false),
  };
}

export function readGroupCopy(input) {
  const parts = [
    field(input, 'opening', '使用场景与痛点', 1000),
    field(input, 'recommendation', '特点与推荐理由', 1000),
    field(input, 'tips', '规格或选购提示', 1000),
  ];
  const title = field(input, 'title', '活动标题', 200);
  if ([title, ...parts].some((text) => inflated.test(text))) {
    throw new Error('团购图文含绝对化、促销压力或未核实口碑表述，请改成具体、自然的商品描述。');
  }
  return parts;
}

export function assertEditorialSafe(text, label = '文案') {
  if (typeof text !== 'string' || !text.trim()) throw new Error(`${label}不能为空。`);
  if (inflated.test(text)) {
    throw new Error('团购图文含绝对化、促销压力或未核实口碑表述，请改成具体、自然的商品描述。');
  }
  return text.trim();
}

export function readGroupBlocks(input) {
  const title = field(input, 'title', '活动标题', 200);
  assertEditorialSafe(title, '活动标题');
  if (!Array.isArray(input?.blocks) || !input.blocks.length) {
    throw new Error('blocks 需为非空图文模块数组。');
  }
  if (input.blocks.length > 30) {
    throw new Error('团购图文模块最多 30 个。');
  }
  let textCount = 0;
  let imageCount = 0;
  const blocks = input.blocks.map((block, index) => {
    if (!block || !['text', 'image'].includes(block.kind)) {
      throw new Error(`第 ${index + 1} 个图文模块 kind 必须为 text 或 image。`);
    }
    if (block.kind === 'text') {
      const value = typeof block.value === 'string' ? block.value.trim() : '';
      if (!value || value.length > 1000) {
        throw new Error(`第 ${index + 1} 个文字模块不能为空且最多 1000 字。`);
      }
      assertEditorialSafe(value, `第 ${index + 1} 个文字模块`);
      textCount += 1;
      return { kind: 'text', value };
    }
    const value = typeof block.value === 'string' ? block.value.trim() : '';
    if (!value) throw new Error(`第 ${index + 1} 个图片模块路径不能为空。`);
    imageCount += 1;
    return { kind: 'image', value };
  });
  if (!textCount) throw new Error('团购图文至少需要一段文字说明。');
  if (!imageCount || imageCount > 9) throw new Error('团购图文需要 1 至 9 张商品图片。');
  return { title, blocks };
}

export function groupBlocks(parts, images) {
  return [
    { kind: 'text', value: parts[0] },
    { kind: 'image', value: images[0] },
    { kind: 'text', value: parts[1] },
    ...images.slice(1).map((value) => ({ kind: 'image', value })),
    { kind: 'text', value: parts[2] },
  ];
}
