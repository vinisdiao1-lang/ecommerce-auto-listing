import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';
import { withMerchantBrowser } from './merchant-lock.mjs';

const origin = 'https://ktt.pinduoduo.com';
const signature = 'KTT_LIBRARY ';
const category = '女装/女士精品>棉衣/棉服>棉衣/棉服';
const categoryByPath = {
  '女装/女士精品>棉衣/棉服>棉衣/棉服': category,
  '服装>女装>棉衣': category,
  '女装>棉衣/棉服': category,
  '洗护清洁剂/卫生巾/纸/香薰>口腔护理>常规牙刷/口腔清洁工具': '洗护清洁剂/卫生巾/纸/香薰>口腔护理>常规牙刷/口腔清洁工具',
};

export function kttLibraryInput(product) {
  const [sku] = product?.skus ?? [];
  const specs = sku?.specs ?? {};
  const color = specs.颜色 ?? specs.颜色分类;
  const size = specs.尺码 ?? specs.尺码大小;
  const quantity = specs.数量 ?? specs.规格 ?? specs.支数;
  const nativeCategory = product?.categoryPath?.join('>');
  const resolvedCategory = categoryByPath[nativeCategory];
  if (!resolvedCategory) {
    throw new Error('快团团固定流程目前支持女装棉衣/棉服与牙刷品类。');
  }
  const isApparel = resolvedCategory === category;
  const specCount = Object.keys(specs).length;
  const hasColor = typeof color === 'string' && color.trim() && color.trim().length <= 30;
  if (product.skus.length !== 1 || specCount < 1 || !hasColor) {
    throw new Error('请提供一个带颜色规格的单 SKU。');
  }
  if (isApparel) {
    if (specCount !== 2 || !['S', 'M', 'L'].includes(size) || Object.keys(product.attributes ?? {}).length) {
      throw new Error('女装棉衣/棉服需要颜色和 S、M 或 L 尺码，且不带额外属性。');
    }
  } else if (!(typeof quantity === 'string' && quantity.trim() && quantity.trim().length <= 30)) {
    throw new Error('牙刷类目需要颜色和数量两个规格。');
  }
  if (typeof product.title !== 'string' || !product.title.trim() || product.title.length > 120
      || !/^[\w-]{1,30}$/.test(sku.code ?? '') || !/^\d+(?:\.\d{1,2})?$/.test(sku.price ?? '')
      || !Number.isSafeInteger(sku.stock) || sku.stock < 0) {
    throw new Error('请核对标题、30 字以内商家编码、价格和库存。');
  }
  const paths = [...(product.mainImages ?? []), ...(product.detailImages ?? [])].map((image) => image.path);
  if (!product.mainImages?.length || paths.length > 9
      || paths.some((path) => typeof path !== 'string' || !isAbsolute(path) || !/\.(png|jpe?g)$/i.test(path))) {
    throw new Error('快团团商品库需要至少一张主图，主图和详情图合计不超过九张 PNG 或 JPEG。');
  }
  const secondary = isApparel ? size : quantity.trim();
  return {
    title: product.title,
    code: sku.code,
    color: color.trim(),
    secondary,
    secondaryLabel: isApparel ? '尺码' : '数量',
    isApparel,
    price: sku.price,
    stock: String(sku.stock),
    paths,
    category: resolvedCategory,
  };
}

// Runs inside ego-browser. This adapter only edits the private product-library form.
async function libraryWorkflow({ mode, space, pageLabel, shop, product, origin }) {
  const listPath = '/goods_list';
  const formPath = '/goods/add';
  const name = '快团团商品库自动化';
  const spaces = await listTaskSpaces();
  const entry = spaces.find((item) => item.id === space) ?? spaces.find((item) => item.name === name);
  const task = !entry ? await taskSpace(name)
    : entry.ownership === 'user' ? await claimTaskSpace(entry.id)
    : entry.ownership === 'agentDelegatedToUser' ? await takeOverTaskSpace(entry.id)
    : await taskSpace(entry.id);
  const tabs = await task.tabs();
  const chosen = tabs.find((tab) => tab.label === pageLabel)
    ?? tabs.find((tab) => new URL(tab.url).origin === origin);
  const page = chosen ? chosen.label ? task.page(chosen.label) : await task.adopt(chosen.page) : task.page('p1');
  if (!entry) await page.goto(origin + '/mall', { timeout: 15000 });
  const title = 'input[placeholder="请输入商品名称（商品标题组成：商品描述+规格）"]';
  const description = 'textarea[placeholder="请输入商品简介"]';
  const skuName = 'input[placeholder="请添加或选择商品规格，如：颜色、尺码等"]';
  const skuValue = 'input[placeholder="请填写子规格"]';
  const row = 'tbody tr:has(input[placeholder="默认不限"])';
  const gallery = 'input[type=file][accept=".jpg,.jpeg,.png"]';
  const button = (name) => 'loc=role:button[name=' + JSON.stringify(name) + ']';
  const exactText = (value) => 'text=' + JSON.stringify(value);
  const human = () => page.evaluate(() => /请用本人账号扫码进行手机号授权|未授权账号|请完成安全验证|请输入验证码|滑动滑块|访问频繁|登录状态已失效/.test(document.body?.innerText ?? '') || location.pathname === '/login');
  async function checkRoute(expected) {
    const url = new URL(await page.url());
    if (url.origin !== origin || url.pathname !== expected) throw new Error('快团团页面不是预期入口。');
    if (await human()) {
      await task.handOff();
      throw new Error('快团团要求人工授权或验证，已交还浏览器。');
    }
  }
  async function click(locator, label) {
    const response = await page.click(locator, { label });
    if (response.dialog) {
      await task.handOff();
      throw new Error('快团团显示额外确认，已交还浏览器。');
    }
  }
  async function centerText(value) {
    await page.evaluate((value) => {
      const matches = [...document.querySelectorAll('body *')].filter((e) =>
        !e.childElementCount && e.innerText?.trim() === value && e.getClientRects().length);
      if (matches.length === 1) matches[0].scrollIntoView({ block: 'center' });
    }, value);
  }
  async function center(locator) {
    await page.evaluate((selector) => document.querySelector(selector)?.scrollIntoView({ block: 'center' }), locator);
  }
  async function wait(predicate, input, message, timeout = 10000) {
    try { await page.waitForFunction(predicate, input, { timeout }); }
    catch { if (await human()) await task.handOff(); throw new Error(message); }
  }
  function readProduct({ row, title, gallery }) {
    const fields = document.querySelector(title);
    const rows = [...document.querySelectorAll(row)];
    const r = rows[0];
    const images = [...document.querySelectorAll(gallery)].find((input) => input.parentElement.innerText.includes('添加图片'));
    const thumbnails = images?.parentElement.parentElement.querySelectorAll('[data-testid="beast-core-thumbnail-preview"]');
    return { title: fields?.value, combinations: rows.length, color: r?.cells[1]?.innerText.trim(), secondary: r?.cells[2]?.innerText.trim(),
      code: r?.cells[3]?.querySelector('input')?.value, price: r?.cells[4]?.querySelector('input')?.value,
      stock: r?.querySelector('input[placeholder="默认不限"]')?.value, images: thumbnails?.length,
      category: document.body.innerText.includes('女装/女士精品>棉衣/棉服>棉衣/棉服')
        || document.body.innerText.includes('洗护清洁剂/卫生巾/纸/香薰>口腔护理>常规牙刷/口腔清洁工具') };
  }
  async function checkFilled() {
    const got = await page.evaluate(readProduct, { row, title, gallery });
    if (got.title !== product.title || got.combinations !== 1 || got.color !== product.color || got.secondary !== product.secondary
        || got.code !== product.code || !got.price || Number(got.price) !== Number(product.price)
        || got.stock !== product.stock || !got.category || got.images !== product.paths.length) {
      throw new Error('快团团商品库表单与清单不一致，已停止保存。');
    }
    return got;
  }
  async function ensureShop() {
    await page.goto(origin + '/mall', { timeout: 15000 });
    // 等待店铺区块加载：出现「还没有自己的店铺」「创建我的店铺」或实际的店铺名称。
    await page.waitForFunction(() => {
      const text = document.body?.innerText ?? '';
      return /还没有自己的店铺|创建我的店铺/.test(text);
    }, undefined, { timeout: 10000 }).catch(() => {});
    const noShop = await page.evaluate(() => /还没有自己的店铺|创建我的店铺/.test(document.body?.innerText ?? ''));
    if (noShop) {
      // 无自有店铺时商品库仍可用，跳过店铺名校验。
      return;
    }
    await wait((shop) => [...document.querySelectorAll('body *')].some((e) =>
      !e.childElementCount && e.textContent.trim() === shop && e.getClientRects().length), shop,
    '未确认快团团目标店铺。');
    await checkRoute('/mall');
  }
  async function search() {
    await checkRoute(listPath);
    await page.waitForSelector('input[placeholder="请输入商品名称"]', { state: 'visible', timeout: 10000 });
    await page.fill('input[placeholder="请输入商品名称"]', product.title);
    await click(button('查询'), '查询商品库中的同名商品');
    await wait(() => /暂无数据|共有\s*\d+\s*条/.test(document.body.innerText), undefined, '未找到商品库查询状态');
  }

  async function readSaved() {
    const chosen = await page.evaluate((title) => {
      const matches = [...document.querySelectorAll('tbody tr')].filter((row) =>
        row.innerText.split('\n').some((line) => line.trim() === title));
      if (matches.length !== 1) return null;
      const controls = [...matches[0].querySelectorAll('div[class*="components_btn__"]')].filter((e) =>
        !e.childElementCount && e.innerText.trim() === '修改' && e.getClientRects().length);
      if (controls.length !== 1) return null;
      const [control] = controls;
      control.scrollIntoView({ block: 'center' });
      const r = control.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      return control.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    }, product.title);
    if (!chosen) throw new Error('未找到唯一可回查的已保存商品。');
    const receipt = await page.mouse.click(chosen.x, chosen.y, { label: '只读核对商品库保存结果' });
    const details = receipt.popups?.[0] ? task.page(receipt.popups[0].label) : page;
    await details.waitForFunction((code) => location.pathname === '/goods/add' &&
      new URL(location.href).searchParams.has('material_id') &&
      [...document.querySelectorAll('input')].some((field) => field.value === code),
    product.code, { timeout: 15000 });
    const address = new URL(await details.url());
    const materialId = address.searchParams.get('material_id');
    if (address.origin !== origin || !/^\d+$/.test(materialId ?? '')) throw new Error('未核实快团团商品库编号。');
    const got = await details.evaluate(readProduct, { row, title, gallery });
    if (got.title !== product.title || got.combinations !== 1 || got.color !== product.color || got.secondary !== product.secondary
        || got.code !== product.code || !got.price || Number(got.price) !== Number(product.price)
        || got.stock !== product.stock || !got.category || got.images !== product.paths.length) {
      throw new Error('商品库回读的价格、库存、规格或图片与清单不一致。');
    }
    if (details === page) await page.goto(origin + listPath, { timeout: 15000 });
    else await details.close();
    return { state: 'library-verified', materialId, evidence: got };
  }

  if (mode === 'prepare') {
    const current = new URL(await page.url());
    if (await human()) { await task.handOff(); throw new Error('需要快团团人工登录或验证。'); }
    if (current.origin !== origin || !['/mall', listPath, formPath, '/groups'].includes(current.pathname)) {
      throw new Error('请保持已授权的快团团商品库页面。');
    }
    if (current.pathname === formPath && await page.evaluate((title) => Boolean(document.querySelector(title)?.value), title)) {
      throw new Error('商品库有未完成的编辑，请先处理当前表单。');
    }
    await ensureShop();
    await page.goto(origin + listPath, { timeout: 15000 });
    await search();
    const duplicate = await page.evaluate((title) => [...document.querySelectorAll('tbody tr')]
      .some((r) => r.innerText.includes(title)), product.title);
    if (duplicate) throw new Error('商品库存在同名记录，已暂停，请核对原商品。');
    await click(button('+手动添加商品'), '打开商品库添加页面');
    await checkRoute(formPath);
    await page.waitForSelector(title, { state: 'visible', timeout: 10000 });
    if (!await page.evaluate((title) => !document.querySelector(title)?.value && document.body.innerText.includes('修改商品库信息不会同步'), title)) {
      throw new Error('未核实空白商品库添加页面。');
    }
    await page.fill(title, product.title);
    await page.fill(description, [product.title, product.color, product.secondary].join(' · '));
    await click(exactText('添加商品品类'), '打开商品品类选择');
    const query = 'input[placeholder="请输入关键词搜索分类"]';
    await page.fill(query, product.isApparel ? '棉衣' : '牙刷');
    await page.press(query, 'Enter');
    if (product.isApparel) {
      await wait((category) => [...document.querySelectorAll('[role="option"]')].filter(e => e.textContent.trim() === category && e.getClientRects().length).length === 1,
        product.category, '未找到快团团女装棉服品类。');
      await click('css=[role="option"]:has-text("' + product.category + '")', '选中快团团女装棉衣');
    } else {
      // 牙刷走搜索结果下拉列表：点完整路径文本的项。
      await wait((category) => [...document.querySelectorAll('[class*="cIL_item"], [class*="ST_itemRendererLabel"]')].filter(e =>
        (e.innerText || '').trim() === category && e.getClientRects().length).length >= 1,
        product.category, '未找到快团团牙刷品类。');
      await click('css=[class*="cIL_item"]:has-text("' + product.category + '")', '选中快团团牙刷品类');
      await wait((category) => [...document.querySelectorAll('[class*="GoodsCategoryModal_selectResult"]')].some((el) =>
        el.getClientRects().length && el.innerText.includes('已选择分类：') && el.innerText.includes(category)),
        product.category, '品类还没有选定。');
    }
    await wait((category) => [...document.querySelectorAll('[class*="MDL_modal_"]')].some((modal) =>
      modal.getClientRects().length && modal.innerText.includes('已选择分类：') && modal.innerText.includes(category)),
      product.category, '品类还没有选定。');
    const modal = '[class*="MDL_modal_"]';
    const confirmCategory = modal + ' button[class*="MDL_okBtn_"]';
    const categoryClosed = (modal) => ![...document.querySelectorAll(modal)].some((el) =>
      el.getClientRects().length && el.innerText.includes('选择商品品类'));
    await click(confirmCategory, '确认商品品类');
    if (!await page.waitForFunction(categoryClosed, modal, { timeout: 2500 }).catch(() => false)) {
      await click(confirmCategory, '确认当前已选品类');
      await wait(categoryClosed, modal, '品类选择窗口没有关闭。');
    }
    const position = await page.evaluate((gallery) => [...document.querySelectorAll(gallery)]
      .findIndex((el) => el.parentElement.innerText.includes('添加图片')), gallery);
    if (position < 0) throw new Error('未找到商品图片上传控件。');
    await page.setInputFiles(gallery + ' >> nth=' + position, product.paths);
    await wait(({ gallery, position, count }) => {
      const input = document.querySelectorAll(gallery)[position];
      const thumbnails = [...(input?.parentElement.parentElement.querySelectorAll('[data-testid="beast-core-thumbnail-preview"]') ?? [])];
      return thumbnails.length === count && thumbnails.every((a) => a.href.startsWith('https://'));
    }, { gallery, position, count: product.paths.length }, '商品图片上传未完成。', 30000);
    await centerText('继续添加规格');
    await click(exactText('继续添加规格'), '新增颜色规格组');
    await click(skuName, '输入自定义颜色规格名');
    await page.keyboard.insertText('颜色');
    await click(description, '确认颜色规格名称');
    const colorGroup = '[class*="add_sku_category__"]:has(input[value="颜色"])';
    const addColor = colorGroup + ' [class*="add_sku_handleBtn__"] > span:first-child';
    const colorValue = colorGroup + ' ' + skuValue;
    await wait((selector) => document.querySelectorAll(selector).length === 1, addColor, '没有找到颜色规格组。');
    await center(addColor);
    await click(addColor, '添加颜色取值');
    await center(colorValue);
    await click(colorValue, '录入商品颜色');
    await page.keyboard.insertText(product.color);
    await click(description, '确认商品颜色');
    await wait(({ selector, color }) => [...document.querySelectorAll(selector)].some((e) => e.value === color),
      { selector: colorValue, color: product.color }, '没有读回颜色规格。');
    await centerText('继续添加规格');
    await click(exactText('继续添加规格'), '新增第二个规格组');
    if (product.isApparel) {
      await click(skuName + ' >> nth=1', '打开尺码选项');
      await click('css=[role="option"]:has-text("尺码")', '选用快团团尺码规格');
      const sizeGroup = '[class*="add_sku_category__"]:has(input[value="尺码"])';
      await wait(({ group, field }) => {
        const values = [...document.querySelectorAll(group + ' ' + field)].map((input) => input.value);
        return ['S', 'M', 'L'].every((size) => values.includes(size));
      }, { group: sizeGroup, field: skuValue }, '快团团尺码模板没有给出预期的 S、M、L。');
      for (const value of ['S', 'M', 'L'].filter((value) => value !== product.secondary)) {
        const control = sizeGroup + ' [class*="add_sku_inputItem__"]:has(input[value="' + value + '"]) [data-testid="beast-core-icon-delete"]';
        await center(control);
        await click(control, '保留清单指定尺码');
      }
    } else {
      await click(skuName + ' >> nth=1', '输入自定义数量规格名');
      await page.keyboard.insertText('数量');
      await click(description, '确认数量规格名称');
      const quantityGroup = '[class*="add_sku_category__"]:has(input[value="数量"])';
      const addQuantity = quantityGroup + ' [class*="add_sku_handleBtn__"] > span:first-child';
      const quantityValue = quantityGroup + ' ' + skuValue;
      await wait((selector) => document.querySelectorAll(selector).length === 1, addQuantity, '没有找到数量规格组。');
      await center(addQuantity);
      await click(addQuantity, '添加数量取值');
      await center(quantityValue);
      await click(quantityValue, '录入商品数量');
      await page.keyboard.insertText(product.secondary);
      await click(description, '确认商品数量');
      await wait(({ selector, value }) => [...document.querySelectorAll(selector)].some((e) => e.value === value),
        { selector: quantityValue, value: product.secondary }, '没有读回数量规格。');
    }
    await wait(({ row, color, secondary }) => {
      const rows = [...document.querySelectorAll(row)];
      return rows.length === 1 && rows[0].cells[1]?.innerText === color && rows[0].cells[2]?.innerText === secondary;
    }, { row, color: product.color, secondary: product.secondary }, '商品 SKU 组合没有与清单一致。');
    for (const [locator, value] of [
      [row + ' > td:nth-child(4) input[placeholder="请输入"]', product.code],
      [row + ' > td:nth-child(5) input[placeholder="请输入"]', product.price],
      [row + ' input[placeholder="默认不限"]', product.stock],
    ]) {
      await center(locator);
      await page.fill(locator, value);
      await page.press(locator, 'Tab');
    }
    return { state: 'prepared', evidence: await checkFilled() };
  }

  if (mode === 'save') {
    await checkRoute(formPath);
    await checkFilled();
    await click(button('确认'), '保存到独立商品库');
    await wait((path) => location.pathname === path, listPath, '保存后未返回商品库，需要人工回查。');
    await search();
    await wait((title) => [...document.querySelectorAll('tbody tr')].some((r) => r.innerText.includes(title)),
      product.title, '保存后未在商品库找到该商品。');
    return readSaved();
  }
  if (mode === 'readback') {
    const url = new URL(await page.url());
    if (![listPath, '/mall'].includes(url.pathname)) throw new Error('请从快团团商品库列表回查。');
    await checkRoute(url.pathname);
    await ensureShop();
    await page.goto(origin + listPath, { timeout: 15000 });
    await search();
    await wait((title) => [...document.querySelectorAll('tbody tr')].some((r) => r.innerText.includes(title)),
      product.title, '没有查到已保存商品，保留原保存意图。');
    return readSaved();
  }
  throw new Error('未知快团团商品库操作。');
}

function drive(input) {
  const script = `${libraryWorkflow.toString()}
const result = await libraryWorkflow(${JSON.stringify({ ...input, origin })});
console.log(${JSON.stringify(signature)} + JSON.stringify(result));`;
  return new Promise((resolve, reject) => {
    const child = execFile(egoExecutable, ['nodejs'], { timeout: 190000, maxBuffer: 500000 }, (error, stdout, stderr) => {
      const value = `${stdout}\n${stderr}`.split('\n').find((line) => line.startsWith(signature));
      if (error || !value) {
        reject(new Error(stderr.split('\n').find((line) => /Error:/.test(line)) || '快团团商品库操作未回读。'));
        return;
      }
      try { resolve(JSON.parse(value.slice(signature.length))); } catch (error) { reject(error); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(script);
  });
}

export async function saveKttLibraryProduct({ space, pageLabel, shop, product, onSave }) {
  if (!Number.isSafeInteger(Number(space)) || Number(space) < 1 || !/^p[1-9]\d*$/.test(pageLabel ?? '')
      || typeof shop !== 'string' || !shop.trim() || typeof onSave !== 'function') {
    throw new Error('需要明确的快团团店铺、浏览器空间、页签以及保存登记。');
  }
  const payload = kttLibraryInput(product);
  const directory = await mkdtemp(join(tmpdir(), 'ktt-library-media-'));
  try {
    const paths = [];
    for (const [index, source] of payload.paths.entries()) {
      const path = join(directory, `ktt-image-${index + 1}${extname(source).toLowerCase()}`);
      await copyFile(source, path);
      paths.push(path);
    }
    const input = { space: Number(space), pageLabel, shop: shop.trim(), product: { ...payload, paths } };
    return await withMerchantBrowser(async () => {
      const result = await drive({ ...input, mode: 'prepare' });
      if (result.state !== 'prepared') throw new Error('未确认快团团表单填写完成。');
      await onSave(result.evidence);
      return drive({ ...input, mode: 'save' });
    });
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

export function readKttLibraryProduct({ space, pageLabel, shop, product }) {
  return withMerchantBrowser(() => drive({
    mode: 'readback', space: Number(space), pageLabel, shop, product: kttLibraryInput(product),
  }));
}
