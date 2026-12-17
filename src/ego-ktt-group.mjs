import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { withMerchantBrowser } from './merchant-lock.mjs';
import { groupBlocks, readGroupBlocks, readGroupCopy, readProductAnalysis } from './product-editorial.mjs';

const origin = 'https://ktt.pinduoduo.com';
const receipt = 'KTT_GROUP ';
const spaceName = '快团团商品库自动化';

export async function kttGroupInput(input) {
  function text(key, limit, label) {
    const value = typeof input?.[key] === 'string' ? input[key].trim() : '';
    if (!value || value.length > limit) throw new Error(`${label}不能为空且最多 ${limit} 字。`);
    return value;
  }
  const productTitle = text('productTitle', 120, '商品库标题');
  const title = text('title', 200, '活动标题');
  const analysis = readProductAnalysis(input.analysis);
  if (!analysis) throw new Error('请先分析商品特点和使用痛点，再填写团购图文。');

  let blocks;
  let images;
  if (Array.isArray(input.blocks) && input.blocks.length) {
    ({ blocks } = readGroupBlocks({ title, blocks: input.blocks }));
    images = blocks.filter((b) => b.kind === 'image').map((b) => b.value);
  } else {
    const parts = readGroupCopy(input);
    images = input.images;
    if (!Array.isArray(images) || !images.length || images.length > 9 || new Set(images).size !== images.length) {
      throw new Error('请提供 1 至 9 张不重复的团购图片。');
    }
    blocks = groupBlocks(parts, images);
  }

  if (!images.length || images.length > 9 || new Set(images).size !== images.length) {
    throw new Error('请提供 1 至 9 张不重复的团购图片。');
  }
  for (const path of images) {
    if (typeof path !== 'string' || !isAbsolute(path) || !/\.(?:jpg|jpeg|png)$/i.test(path)
        || !(await stat(path)).isFile()) {
      throw new Error(`团购图片须为可读的 JPG 或 PNG 绝对路径：${path}`);
    }
  }
  return {
    productTitle,
    title,
    images,
    blocks,
    savePreview: input.savePreview === true,
    keepControl: input.keepControl === true,
  };
}

// Serialized and executed by ego-browser using an authorized merchant session.
async function editIntroduction({ mode, space, pageLabel, shop, origin, spaceName, product }) {
  const spaces = await listTaskSpaces();
  const found = spaces.find((item) => item.id === space && item.name === spaceName)
    ?? spaces.find((item) => item.name === spaceName);
  const task = !found ? await createTaskSpace(spaceName)
    : found.ownership === 'user' ? await claimTaskSpace(found.id)
    : found.ownership === 'agentDelegatedToUser' ? await takeOverTaskSpace(found.id)
    : await useTaskSpace(spaceName);
  const tabs = await task.tabs();
  const eligible = tabs.filter((tab) => {
    try { return new URL(tab.url).origin === origin; } catch { return false; }
  });
  const source = eligible.find((tab) => tab.label === pageLabel) ?? eligible[0] ?? tabs[0];
  let page = source ? (source.label ? task.page(source.label) : await task.adopt(source.page)) : task.page('p1');

  const groupPath = '/groups/create';
  const groupsListPath = '/groups';
  const titleField = 'textarea[placeholder="请输入团购活动标题"]';
  const bodyField = 'textarea[placeholder="请输入活动内容"]';
  const picker = 'input[data-testid="beast-core-upload-input"][accept=".jpg,.jpeg,.png,.gif"]';
  const button = (name) => 'loc=role:button[name=' + JSON.stringify(name) + ']';
  const toolbar = (name) => 'css=[class*="ActionMenus_name__"]:text-is(' + JSON.stringify(name) + ')';

  const human = () => page.evaluate(() =>
    /请用本人账号扫码进行手机号授权|未授权账号|请完成安全验证|请输入验证码|滑动滑块|访问频繁|登录状态已失效/.test(document.body?.innerText ?? '')
    || location.pathname === '/login',
  );

  async function wait(predicate, argument, message, timeout = 15000) {
    try { await page.waitForFunction(predicate, argument, { timeout }); }
    catch {
      if (await human()) await task.handOff().catch(() => {});
      throw new Error(message);
    }
  }

  function mustBeOn(path) {
    return page.evaluate(({ origin, path }) => location.origin === origin && location.pathname === path, { origin, path });
  }

  async function click(selector, label) {
    const result = await page.click(selector, { label });
    if (result?.dialog) throw new Error('快团团出现确认弹窗，已暂停等待人工核对。');
    return result;
  }

  async function verifyPreviewCard(expectedTitle) {
    await page.goto(origin + '/groups?page=1&status=-1&type=0&category=-1', { timeout: 15000 });
    await page.reload();
    await wait(() => !document.body.innerText.includes('加载中...') && /共有\s*\d+\s*个团购/.test(document.body.innerText),
      undefined, '团购活动列表加载超时。', 15000);
    await page.waitForTimeout(400);
    const card = await page.evaluate((title) => {
      const cards = [...document.querySelectorAll('[class*="Card_card__"]')];
      for (const c of cards) {
        const lines = c.innerText.split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines[0] === title || lines.includes(title)) {
          return {
            found: true,
            title,
            previewing: lines.includes('预览中'),
            priceLine: lines.find((l) => /^¥\d/.test(l)) ?? null,
            createdLine: lines.find((l) => /创建|\d{4}\.\d{2}\.\d{2}/.test(l)) ?? null,
            lines,
          };
        }
      }
      return { found: false };
    }, expectedTitle);
    return card;
  }

  try {
    await page.goto(origin + '/mall', { timeout: 15000 });
    await wait((shop) => {
      const text = document.body?.innerText ?? '';
      if (/还没有自己的店铺|创建我的店铺/.test(text)) return true;
      return [...document.querySelectorAll('body *')].some((item) =>
        !item.childElementCount && item.textContent.trim() === shop && item.getClientRects().length)
        && [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === '扫码进店');
    }, shop, '未核实快团团登录与目标店铺。', 15000);
    if (!await mustBeOn('/mall')) throw new Error('快团团店铺路径变化，请人工复核。');

    if (mode === 'check-preview') {
      const card = await verifyPreviewCard(product.title);
      if (card.found && card.previewing) {
        return {
          state: 'group-preview-verified',
          reused: true,
          space: task.spaceId,
          page: page.label,
          title: product.title,
          previewStatus: '预览中',
          priceLine: card.priceLine,
          saved: true,
          published: false,
        };
      }
      return { state: 'not-found', space: task.spaceId, page: page.label, title: product.title };
    }

    // Check if preview already exists with the exact same activity title before creating a duplicate.
    if (product.savePreview) {
      const existingCard = await verifyPreviewCard(product.title);
      if (existingCard.found && existingCard.previewing) {
        if (!product.keepControl) await task.handOff();
        return {
          state: 'group-preview-verified',
          reused: true,
          space: task.spaceId,
          page: page.label,
          productTitle: product.productTitle,
          title: product.title,
          images: product.images.length,
          modules: product.blocks.length,
          previewStatus: '预览中',
          priceLine: existingCard.priceLine,
          saved: true,
          published: false,
        };
      }
    }

    await page.goto(origin + '/goods_list', { timeout: 15000 });
    await page.waitForSelector('loc=css:input[placeholder="请输入商品名称"]', { state: 'visible', timeout: 12000 });
    if (!await mustBeOn('/goods_list')) throw new Error('未进入快团团商品库。');
    await page.fill('loc=css:input[placeholder="请输入商品名称"]', product.productTitle);
    await click(button('查询'), '查找指定商品库商品');
    function matched(title) {
      const rows = [...document.querySelectorAll('tbody tr')];
      return {
        indices: rows.flatMap((row, index) => row.cells[1]?.innerText.split('\n')[0]?.trim() === title ? [index] : []),
        checked: rows.flatMap((row, index) => row.cells[0]?.querySelector('input[type="checkbox"]')?.checked ? [index] : []),
      };
    }
    await wait((title) => [...document.querySelectorAll('tbody tr')].some((row) =>
      row.cells[1]?.innerText.split('\n')[0]?.trim() === title), product.productTitle, '按完整标题未找到所选商品。');
    await page.waitForTimeout(600);
    const selection = await page.evaluate(matched, product.productTitle);
    if (selection.indices.length !== 1 || selection.checked.length) {
      throw new Error('商品库标题不唯一，或页面已有选中商品。');
    }
    const [index] = selection.indices;
    await click('loc=css:tbody tr:nth-child(' + (index + 1) + ') td:first-child label[data-testid="beast-core-checkbox"]', '勾选唯一匹配商品');
    await wait(() => /已选\s*1\s*件/.test(document.body.innerText), undefined, '未确认勾选目标商品（已选1件）。', 8000);
    const checked = await page.evaluate(matched, product.productTitle);
    if (checked.checked.length !== 1 || checked.indices.length !== 1 || checked.checked[0] !== checked.indices[0]) {
      throw new Error('实际勾选商品与指定记录不一致。');
    }

    const next = await click(button('去开团'), '进入团购介绍编辑');
    if (next?.popups?.length === 1) page = task.page(next.popups[0].label);
    if (next?.popups?.length > 1) throw new Error('打开了多个团购页签，请人工核实。');
    await wait((tf) => Boolean(document.querySelector(tf)) && document.body.innerText.includes('普通团购介绍'),
      titleField, '快团团未出现已验证的普通团购编辑页。', 15000);
    if (!await mustBeOn(groupPath)) throw new Error('团购介绍页面路径不符合预期。');

    function readEditor({ titleField, bodyField }) {
      const products = [...document.querySelectorAll('[class*="Column_name__"]')].filter((item) => item.getClientRects().length)
        .map((item) => item.innerText.trim());
      const controls = [...document.querySelectorAll('button')].map((b) => b.innerText.trim());
      const modules = [...document.querySelectorAll('[class*="List_listItem__"]')].map((item) => ({
        label: item.querySelector('[class*="List_name__"]')?.textContent.trim(),
        text: item.querySelector(bodyField)?.value,
        images: [...item.querySelectorAll('img[class*="Uploader_thumb__"]')].map((image) => ({
          loaded: image.complete && image.naturalWidth > 0,
          uploaded: image.src.startsWith('https://commimg.pddpic.com/activity-image/'),
        })),
      }));
      return {
        title: document.querySelector(titleField)?.value,
        products, modules, preview: controls.includes('保存预览'), publish: controls.includes('发布'),
      };
    }
    const read = () => page.evaluate(readEditor, { titleField, bodyField });
    const blank = await read();
    if (blank.title !== '' || blank.modules.length || !blank.preview || !blank.publish
        || blank.products.length !== 1 || blank.products[0] !== product.productTitle) {
      throw new Error('团购表单并非对应商品的空白新建页，请人工复核。');
    }

    await page.fill('loc=css:' + titleField, product.title);
    for (const [blockIndex, block] of product.blocks.entries()) {
      const isText = block.kind === 'text';
      await page.evaluate((name) => {
        const el = [...document.querySelectorAll('[class*="ActionMenus_name__"]')].find((e) => e.textContent.trim() === name);
        el?.scrollIntoView({ block: 'center' });
      }, isText ? '文字' : '大图');
      await click(toolbar(isText ? '文字' : '大图'), isText ? '添加团购文字段落' : '添加对应商品图片');
      await wait((count) => document.querySelectorAll('[class*="List_listItem__"]').length === count,
        blockIndex + 1, '团购图文模块数量与预期不符。');
      const module = '[class*="List_listItem__"]:nth-child(' + (blockIndex + 1) + ') ';
      const target = 'loc=css:' + module + (isText ? bodyField : picker);
      await page.waitForSelector(target, { state: isText ? 'visible' : 'attached', timeout: 12000 });
      if (isText) {
        await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), module + bodyField);
        await page.fill(target, block.value);
      } else {
        const upload = await page.setInputFiles(target, [block.value]);
        if (upload?.dialog) throw new Error('图片上传触发确认提示，请人工核对。');
        await wait((selector) => {
          const image = document.querySelector(selector);
          return image?.complete && image.naturalWidth > 0 && image.src.startsWith('https://commimg.pddpic.com/activity-image/');
        }, module + 'img[class*="Uploader_thumb__"]', '未能确认对应图文图片上传成功。', 45000);
      }
    }

    if (!await mustBeOn(groupPath)) throw new Error('上传后已离开预期的团购编辑页。');
    const filled = await read();
    if (filled.title !== product.title || filled.products.length !== 1 || filled.products[0] !== product.productTitle
        || filled.modules.length !== product.blocks.length || filled.modules.some(({ label, text, images }, i) =>
          product.blocks[i].kind === 'text' ? label !== '文字' || text !== product.blocks[i].value
            : label !== '大图' || images.length !== 1 || !images[0].loaded || !images[0].uploaded)) {
      throw new Error('团购标题、正文、商品或图片的回读结果与请求不符。');
    }

    if (!product.savePreview) {
      await page.evaluate(() => window.scrollTo(0, 0));
      if (!product.keepControl) await task.handOff();
      return {
        state: 'group-editor-ready',
        space: task.spaceId,
        page: page.label,
        productTitle: product.productTitle,
        title: product.title,
        images: product.images.length,
        modules: product.blocks.length,
        saved: false,
        published: false,
      };
    }

    // Explicitly click 保存预览 (NEVER click 发布) and verify 预览中 card after reload.
    await click(button('保存预览'), '保存团购预览（不正式发布）');
    await wait((path) => location.pathname === path, groupsListPath, '点击保存预览后未跳转至团购活动列表，请人工核对。', 25000);
    const card = await verifyPreviewCard(product.title);
    if (!card.found || !card.previewing) {
      throw new Error('团购列表刷新后未回读到「预览中」记录，请人工核对，避免重复提交。');
    }
    if (!product.keepControl) await task.handOff();
    return {
      state: 'group-preview-verified',
      space: task.spaceId,
      page: page.label,
      productTitle: product.productTitle,
      title: product.title,
      images: product.images.length,
      modules: product.blocks.length,
      previewStatus: '预览中',
      priceLine: card.priceLine,
      createdLine: card.createdLine,
      saved: true,
      published: false,
    };
  } catch (error) {
    await task.handOff().catch(() => {});
    return { state: 'manual', detail: error.message, space: task.spaceId, page: page.label };
  }
}

function runGroupScript(options) {
  const script = `${editIntroduction.toString()}
const result = await editIntroduction(${JSON.stringify(options)});
console.log(${JSON.stringify(receipt)} + JSON.stringify(result));`;
  return withMerchantBrowser(() => new Promise((resolve, reject) => {
    const child = execFile(egoExecutable, ['nodejs'], { timeout: 240_000, maxBuffer: 500_000 }, (error, stdout, stderr) => {
      const lines = `${stdout}\n${stderr}`.split('\n');
      const result = lines.find((line) => line.startsWith(receipt));
      if (error || !result) {
        const detail = lines.find((line) => /^(?:\w+Error|Error):/.test(line));
        return reject(new Error(detail || '快团团回读中断，请检查已打开的编辑页，避免重复操作。'));
      }
      try { resolve(JSON.parse(result.slice(receipt.length))); } catch (cause) { reject(cause); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(script);
  }));
}

export async function prepareKttGroup({ args = {}, input, execute = false }) {
  const product = await kttGroupInput(input);
  if (!execute) {
    return {
      state: 'simulated',
      productTitle: product.productTitle,
      title: product.title,
      images: product.images.length,
      modules: product.blocks.length,
      savePreview: product.savePreview,
    };
  }
  const shop = args.shop?.trim();
  if (!shop) throw new Error('请提供绑定的快团团店铺名称。');
  const space = Number.isSafeInteger(Number(args.space)) && Number(args.space) >= 1 ? Number(args.space) : 0;
  const pageLabel = /^p[1-9]\d*$/.test(args.page ?? '') ? args.page : 'p1';
  return runGroupScript({ mode: 'fill', origin, spaceName, space, pageLabel, shop, product });
}

export async function checkKttGroupPreview({ args = {}, title }) {
  const shop = args.shop?.trim();
  if (!shop || !title?.trim()) throw new Error('需要快团团店铺名称和活动标题。');
  const space = Number.isSafeInteger(Number(args.space)) && Number(args.space) >= 1 ? Number(args.space) : 0;
  const pageLabel = /^p[1-9]\d*$/.test(args.page ?? '') ? args.page : 'p1';
  return runGroupScript({
    mode: 'check-preview',
    origin,
    spaceName,
    space,
    pageLabel,
    shop,
    product: { title: title.trim() },
  });
}
