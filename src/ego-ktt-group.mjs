import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { withMerchantBrowser } from './merchant-lock.mjs';
import { groupBlocks, readGroupCopy, readProductAnalysis } from './product-editorial.mjs';

const origin = 'https://ktt.pinduoduo.com';
const receipt = 'KTT_GROUP ';
const spaceName = '快团团商品库自动化';

export async function kttGroupInput(input) {
  function text(key, limit, label) {
    const value = typeof input[key] === 'string' ? input[key].trim() : '';
    if (!value || value.length > limit) throw new Error(`${label}不能为空且最多 ${limit} 字。`);
    return value;
  }
  const productTitle = text('productTitle', 120, '商品库标题');
  const title = text('title', 200, '活动标题');
  const analysis = readProductAnalysis(input.analysis);
  if (!analysis) throw new Error('请先分析商品特点和使用痛点，再填写团购图文。');
  const parts = readGroupCopy(input);
  const images = input.images;
  if (!Array.isArray(images) || !images.length || images.length > 9 || new Set(images).size !== images.length) {
    throw new Error('请提供 1 至 9 张不重复的团购图片。');
  }
  for (const path of images) {
    if (typeof path !== 'string' || !isAbsolute(path) || !/\.(?:jpg|jpeg|png)$/i.test(path)
        || !(await stat(path)).isFile()) throw new Error('团购图片须为可读的 JPG 或 PNG 绝对路径。');
  }
  return { productTitle, title, images, blocks: groupBlocks(parts, images) };
}

// Serialized and executed by ego-browser using an authorized merchant session.
async function editIntroduction({ space, pageLabel, shop, origin, spaceName, product }) {
  const spaces = await listTaskSpaces();
  const found = spaces.find((item) => item.id === space) ?? spaces.find((item) => item.name === spaceName);
  if (!found) return { state: 'manual', detail: '请先打开并绑定已授权的快团团商品库空间。' };
  const task = found.ownership === 'user' ? await claimTaskSpace(found.id)
    : found.ownership === 'agentDelegatedToUser' ? await takeOverTaskSpace(found.id)
    : await taskSpace(found.id);
  const tabs = await task.tabs();
  const eligible = tabs.filter((tab) => {
    const url = new URL(tab.url);
    return url.origin === origin && ['/mall', '/goods_list'].includes(url.pathname);
  });
  const source = eligible.find((tab) => tab.label === pageLabel) ?? eligible[0];
  if (!source) {
    return { state: 'manual', detail: '商品库页签未就绪。请保留已有编辑，在同一空间打开店铺或商品库页面。' };
  }
  const original = source.label ? task.page(source.label) : await task.adopt(source.page);
  let page = original;
  const groupPath = '/groups/create';
  const titleField = 'textarea[placeholder="请输入团购活动标题"]';
  const bodyField = 'textarea[placeholder="请输入活动内容"]';
  const picker = 'input[data-testid="beast-core-upload-input"][accept=".jpg,.jpeg,.png,.gif"]';
  const button = (name) => 'loc=role:button[name=' + JSON.stringify(name) + ']';
  const toolbar = (name) => 'css=[class*="ActionMenus_name__"]:text-is(' + JSON.stringify(name) + ')';

  async function wait(predicate, argument, message, timeout = 12000) {
    try { await page.waitForFunction(predicate, argument, { timeout }); }
    catch { throw new Error(message); }
  }

  function mustBeOn(path) {
    return page.evaluate(({ origin, path }) => location.origin === origin && location.pathname === path, { origin, path });
  }

  async function click(selector, label) {
    const result = await page.click(selector, { label });
    if (result.dialog) throw new Error('快团团出现确认弹窗，已暂停等待人工核对。');
    return result;
  }

  try {
    await page.goto(origin + '/mall', { timeout: 15000 });
    await wait(() => /还没有自己的店铺|扫码进店|我的店铺/.test(document.body?.innerText ?? ''), undefined,
      '未核实快团团登录状态。');
    if (!await mustBeOn('/mall')) throw new Error('快团团店铺路径变化，请人工复核。');
    // Keep the original shop tab available for future library operations.
    page = await task.newPage();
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
    const selection = await page.evaluate(matched, product.productTitle);
    if (selection.indices.length !== 1 || selection.checked.length) throw new Error('商品库标题不唯一，或页面已有选中商品。');
    const [index] = selection.indices;
    await click('loc=css:tbody tr:nth-child(' + (index + 1) + ') td:first-child label[data-testid="beast-core-checkbox"]', '勾选唯一匹配商品');
    const checked = await page.evaluate(matched, product.productTitle);
    if (checked.checked.length !== 1 || checked.indices.length !== 1 || checked.checked[0] !== checked.indices[0]) {
      throw new Error('实际勾选商品与指定记录不一致。');
    }
    const next = await click(button('去开团'), '进入团购介绍编辑');
    if (next.popups?.length === 1) page = task.page(next.popups[0].label);
    if (next.popups?.length > 1) throw new Error('打开了多个团购页签，请人工核实。');
    await wait((titleField) => Boolean(document.querySelector(titleField)) && document.body.innerText.includes('普通团购介绍'),
      titleField, '快团团未出现已验证的普通团购编辑页。');
    if (!await mustBeOn(groupPath)) throw new Error('团购介绍页面路径不符合预期。');

    function readEditor({ titleField, bodyField }) {
      const products = [...document.querySelectorAll('[class*="Column_name__"]')].filter((item) => item.getClientRects().length)
        .map((item) => item.innerText.trim());
      const controls = [...document.querySelectorAll('button')].map((button) => button.innerText.trim());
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
    for (const [index, block] of product.blocks.entries()) {
      const isText = block.kind === 'text';
      await click(toolbar(isText ? '文字' : '大图'), isText ? '添加团购文字段落' : '添加对应商品图片');
      await wait((count) => document.querySelectorAll('[class*="List_listItem__"]').length === count,
        index + 1, '团购图文模块数量与预期不符。');
      const module = '[class*="List_listItem__"]:nth-child(' + (index + 1) + ') ';
      const target = 'loc=css:' + module + (isText ? bodyField : picker);
      await page.waitForSelector(target, { state: isText ? 'visible' : 'attached', timeout: 12000 });
      if (isText) await page.fill(target, block.value);
      else {
        const upload = await page.setInputFiles(target, [block.value]);
        if (upload?.dialog) throw new Error('图片上传触发确认提示，请人工核对。');
        await wait((selector) => {
          const image = document.querySelector(selector);
          return image?.complete && image.naturalWidth > 0 && image.src.startsWith('https://commimg.pddpic.com/activity-image/');
        }, module + 'img[class*="Uploader_thumb__"]', '未能确认对应图文图片上传成功。', 35000);
      }
    }
    if (!await mustBeOn(groupPath)) throw new Error('上传后已离开预期的团购编辑页。');
    const filled = await read();
    if (filled.title !== product.title || filled.products.length !== 1 || filled.products[0] !== product.productTitle
        || filled.modules.length !== product.blocks.length || filled.modules.some(({ label, text, images }, index) =>
          product.blocks[index].kind === 'text' ? label !== '文字' || text !== product.blocks[index].value
            : label !== '大图' || images.length !== 1 || !images[0].loaded || !images[0].uploaded)) {
      throw new Error('团购标题、正文、商品或图片的回读结果与请求不符。');
    }
    await task.handOff();
    return {
      state: 'group-editor-ready', space: task.spaceId, page: page.label, productTitle: product.productTitle,
      title: product.title, images: product.images.length, saved: false, published: false,
    };
  } catch (error) {
    await task.handOff().catch(() => {});
    return { state: 'manual', detail: error.message, space: task.spaceId, page: page.label };
  }
}

export async function prepareKttGroup({ args = {}, input, execute = false }) {
  const product = await kttGroupInput(input);
  if (!execute) return { state: 'simulated', productTitle: product.productTitle, title: product.title, images: product.images.length };
  const shop = args.shop?.trim();
  const space = Number(args.space);
  if (!shop || !Number.isSafeInteger(space) || space < 1 || !/^p[1-9]\d*$/.test(args.page)) {
    throw new Error('请提供绑定的快团团店铺、浏览器空间和商品库页签。');
  }
  const options = { origin, spaceName, space, pageLabel: args.page, shop, product };
  const script = `${editIntroduction.toString()}
const result = await editIntroduction(${JSON.stringify(options)});
console.log(${JSON.stringify(receipt)} + JSON.stringify(result));`;
  return withMerchantBrowser(() => new Promise((resolve, reject) => {
    const child = execFile(egoExecutable, ['nodejs'], { timeout: 160_000, maxBuffer: 350_000 }, (error, stdout, stderr) => {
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
