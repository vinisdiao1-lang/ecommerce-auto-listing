import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';
import { withMerchantBrowser } from './merchant-lock.mjs';

const origin = 'https://ktt.pinduoduo.com';
const signature = 'KTT_LIBRARY ';
const legacyCategory = '女装/女士精品>棉衣/棉服>棉衣/棉服';

const CATEGORY_ALIASES = {
  '女装/女士精品>棉衣/棉服>棉衣/棉服': { category: '女装/女士精品>棉衣/棉服>棉衣/棉服', keyword: '棉衣' },
  '服装>女装>棉衣': { category: '女装/女士精品>棉衣/棉服>棉衣/棉服', keyword: '棉衣' },
  '女装>棉衣/棉服': { category: '女装/女士精品>棉衣/棉服>棉衣/棉服', keyword: '棉衣' },
  '女装/女士精品>毛衣/针织衫>毛衣/针织衫': { category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫', keyword: '针织开衫' },
  '服装>女装>针织衫': { category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫', keyword: '针织开衫' },
  '服装>女装>针织开衫': { category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫', keyword: '针织开衫' },
  '服装>女装>毛衣': { category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫', keyword: '针织开衫' },
  '女装>毛衣/针织衫': { category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫', keyword: '针织开衫' },
  '女装>针织开衫': { category: '女装/女士精品>毛衣/针织衫>毛衣/针织衫', keyword: '针织开衫' },
  '女装/女士精品>羽绒服>羽绒服': { category: '女装/女士精品>羽绒服>羽绒服', keyword: '羽绒服' },
  '服装>女装>羽绒服': { category: '女装/女士精品>羽绒服>羽绒服', keyword: '羽绒服' },
  '女装/女士精品>短外套>短外套': { category: '女装/女士精品>短外套>短外套', keyword: '短外套' },
  '服装>女装>短外套': { category: '女装/女士精品>短外套>短外套', keyword: '短外套' },
  '女装/女士精品>毛呢外套>毛呢外套': { category: '女装/女士精品>毛呢外套>毛呢外套', keyword: '毛呢外套' },
  '服装>女装>毛呢外套': { category: '女装/女士精品>毛呢外套>毛呢外套', keyword: '毛呢外套' },
  '女装/女士精品>风衣>风衣': { category: '女装/女士精品>风衣>风衣', keyword: '风衣' },
  '服装>女装>风衣': { category: '女装/女士精品>风衣>风衣', keyword: '风衣' },
  '女装/女士精品>连衣裙>连衣裙': { category: '女装/女士精品>连衣裙>连衣裙', keyword: '连衣裙' },
  '服装>女装>连衣裙': { category: '女装/女士精品>连衣裙>连衣裙', keyword: '连衣裙' },
  '女装/女士精品>半身裙>半身裙': { category: '女装/女士精品>半身裙>半身裙', keyword: '半身裙' },
  '服装>女装>半身裙': { category: '女装/女士精品>半身裙>半身裙', keyword: '半身裙' },
  '女装/女士精品>衬衫>衬衫': { category: '女装/女士精品>衬衫>衬衫', keyword: '衬衫' },
  '服装>女装>衬衫': { category: '女装/女士精品>衬衫>衬衫', keyword: '衬衫' },
  '女装/女士精品>T恤>T恤': { category: '女装/女士精品>T恤>T恤', keyword: 'T恤' },
  '服装>女装>T恤': { category: '女装/女士精品>T恤>T恤', keyword: 'T恤' },
  '女装/女士精品>卫衣/绒衫>卫衣/绒衫': { category: '女装/女士精品>卫衣/绒衫>卫衣/绒衫', keyword: '卫衣' },
  '服装>女装>卫衣': { category: '女装/女士精品>卫衣/绒衫>卫衣/绒衫', keyword: '卫衣' },
  '女装/女士精品>裤子>裤子': { category: '女装/女士精品>裤子>裤子', keyword: '裤子' },
  '服装>女装>裤子': { category: '女装/女士精品>裤子>裤子', keyword: '裤子' },
  '女装/女士精品>牛仔裤>牛仔裤': { category: '女装/女士精品>牛仔裤>牛仔裤', keyword: '牛仔裤' },
  '服装>女装>牛仔裤': { category: '女装/女士精品>牛仔裤>牛仔裤', keyword: '牛仔裤' },
  '女装/女士精品>西装>西装': { category: '女装/女士精品>西装>西装', keyword: '西装' },
  '服装>女装>西装': { category: '女装/女士精品>西装>西装', keyword: '西装' },
  '洗护清洁剂/卫生巾/纸/香薰>口腔护理>常规牙刷/口腔清洁工具': {
    category: '洗护清洁剂/卫生巾/纸/香薰>口腔护理>常规牙刷/口腔清洁工具',
    keyword: '牙刷',
  },
  '餐饮具>杯子/水杯/水壶>保温杯/保冷杯': {
    category: '餐饮具>杯子/水杯/水壶>保温杯/保冷杯',
    keyword: '保温杯',
  },
  '餐饮具>保温杯': {
    category: '餐饮具>杯子/水杯/水壶>保温杯/保冷杯',
    keyword: '保温杯',
  },
  '餐饮具>咖啡杯': {
    category: '餐饮具>杯子/水杯/水壶>保温杯/保冷杯',
    keyword: '保温杯',
  },
};

export function resolveKttCategory(categoryPath, categoryKeyword) {
  if (!Array.isArray(categoryPath) || !categoryPath.length) {
    throw new Error('需要提供商品类目路径 categoryPath。');
  }
  const joined = categoryPath.map((item) => String(item ?? '').trim()).filter(Boolean).join('>');
  if (!joined) throw new Error('商品类目路径不能为空。');
  const alias = CATEGORY_ALIASES[joined];
  if (alias) {
    return {
      category: alias.category,
      keyword: typeof categoryKeyword === 'string' && categoryKeyword.trim() ? categoryKeyword.trim() : alias.keyword,
    };
  }
  const leaf = categoryPath[categoryPath.length - 1].trim().split('/')[0];
  return {
    category: joined,
    keyword: typeof categoryKeyword === 'string' && categoryKeyword.trim() ? categoryKeyword.trim() : leaf,
  };
}

function normalizeSpecKey(key) {
  if (key === '颜色分类') return '颜色';
  if (key === '尺码大小') return '尺码';
  return key.trim();
}

export function kttFlexibleLibraryInput(product) {
  const title = typeof product?.title === 'string' ? product.title.trim() : '';
  if (!title || title.length > 120) {
    throw new Error('商品标题不能为空且不超过 120 字。');
  }
  const { category, keyword } = resolveKttCategory(product?.categoryPath, product?.categoryKeyword);
  const rawSkus = product?.skus;
  if (!Array.isArray(rawSkus) || !rawSkus.length || rawSkus.length > 50) {
    throw new Error('快团团商品库需要 1 至 50 条有效 SKU。');
  }

  const paths = [...(product.mainImages ?? []), ...(product.detailImages ?? [])].map((image) =>
    typeof image === 'string' ? image : image?.path,
  );
  if (!paths.length || paths.length > 9
      || paths.some((path) => typeof path !== 'string' || !isAbsolute(path) || !/\.(png|jpe?g)$/i.test(path))) {
    throw new Error('快团团商品库需要 1 至 9 张本地 PNG 或 JPEG 绝对路径图片。');
  }

  // Determine consistent spec dimensions across all SKUs (0, 1, or 2 dimensions).
  const firstEntries = Object.entries(rawSkus[0]?.specs ?? {}).map(([k, v]) => [normalizeSpecKey(k), String(v ?? '').trim()]);
  const specNames = firstEntries.map(([k]) => k);
  if (specNames.length > 2) {
    throw new Error('快团团商品库每件商品最多支持 2 组规格维度（如颜色 + 尺码）。');
  }
  if (new Set(specNames).size !== specNames.length || specNames.some((k) => !k || k.length > 20)) {
    throw new Error('商品规格名称不能为空、不可重复且不超过 20 字。');
  }
  if (specNames.length === 0 && rawSkus.length > 1) {
    throw new Error('多条 SKU 必须包含至少 1 组规格维度。');
  }

  const groupValues = specNames.map(() => []);
  const seenCodes = new Set();
  const seenCombos = new Set();
  const skus = rawSkus.map((sku, index) => {
    const label = `第 ${index + 1} 条 SKU`;
    const code = typeof sku?.code === 'string' ? sku.code.trim() : '';
    const price = typeof sku?.price === 'number' ? String(sku.price) : String(sku?.price ?? '').trim();
    const stock = sku?.stock;
    if (!/^[\w-]{1,30}$/.test(code)) {
      throw new Error(`${label}商家编码须为 1 至 30 位字母、数字、下划线或连字符。`);
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(price)) {
      throw new Error(`${label}价格须为非负金额字符串（最多两位小数）。`);
    }
    if (!Number.isSafeInteger(stock) || stock < 0) {
      throw new Error(`${label}库存须为非负整数。`);
    }
    if (seenCodes.has(code)) throw new Error(`存在重复商家编码「${code}」。`);
    seenCodes.add(code);

    const normalized = {};
    for (const [k, v] of Object.entries(sku?.specs ?? {})) {
      normalized[normalizeSpecKey(k)] = String(v ?? '').trim();
    }
    const keys = Object.keys(normalized);
    if (keys.length !== specNames.length || specNames.some((name) => !normalized[name] || normalized[name].length > 30)) {
      throw new Error(`${label}的规格维度与首条 SKU 不一致，或规格值为空/超过 30 字。`);
    }
    const values = specNames.map((name, dimIdx) => {
      const value = normalized[name];
      if (!groupValues[dimIdx].includes(value)) groupValues[dimIdx].push(value);
      return value;
    });
    const comboKey = JSON.stringify(values);
    if (seenCombos.has(comboKey)) throw new Error(`${label}的规格组合重复。`);
    seenCombos.add(comboKey);
    return { code, price, stock: String(stock), specs: normalized, values };
  });

  // Verify Cartesian product completeness when 2 spec groups are used (KTT auto-generates full Cartesian rows).
  if (specNames.length === 2) {
    const expectedRows = groupValues[0].length * groupValues[1].length;
    if (expectedRows !== skus.length) {
      throw new Error(`双规格组合应提供完整的 ${groupValues[0].length}×${groupValues[1].length}=${expectedRows} 条 SKU，当前为 ${skus.length} 条。`);
    }
  }

  const specGroups = specNames.map((name, index) => ({ name, values: groupValues[index] }));
  const rawDescription = typeof product?.description === 'string' ? product.description.trim() : '';
  const fallbackDescription = [title, ...specGroups.map((g) => `${g.name}:${g.values.join('/')}`)].join(' · ');
  const description = (rawDescription || fallbackDescription).slice(0, 300);

  return {
    title,
    description,
    category,
    categoryKeyword: keyword,
    specGroups,
    skus,
    paths,
    code: skus[0].code,
    price: skus[0].price,
    stock: skus[0].stock,
    color: skus[0].specs.颜色,
    size: skus[0].specs.尺码,
  };
}

// Legacy strict single-SKU cotton-coat validator preserved for backward compatibility.
export function kttLibraryInput(product) {
  const [sku] = product?.skus ?? [];
  const specs = sku?.specs ?? {};
  const color = specs.颜色 ?? specs.颜色分类;
  const size = specs.尺码 ?? specs.尺码大小;
  const nativeCategory = product?.categoryPath?.join('>');
  if (![legacyCategory, '服装>女装>棉衣', '女装>棉衣/棉服'].includes(nativeCategory)) {
    throw new Error('快团团固定流程目前支持女装棉衣/棉服品类。');
  }
  if (product.skus.length !== 1 || Object.keys(specs).length !== 2 || typeof color !== 'string' || !color.trim()
      || color.length > 30 || !['S', 'M', 'L'].includes(size) || Object.keys(product.attributes ?? {}).length) {
    throw new Error('请提供一个带颜色和 S、M 或 L 尺码的 SKU。');
  }
  if (typeof product.title !== 'string' || !product.title.trim() || product.title.length > 120
      || !/^[\w-]{1,30}$/.test(sku.code ?? '') || !/^\d+(?:\.\d{1,2})?$/.test(sku.price ?? '')
      || !Number.isSafeInteger(sku.stock) || sku.stock < 0) {
    throw new Error('请核对标题、30 字以内商家编码、价格和库存。');
  }
  const paths = [...(product.mainImages ?? []), ...(product.detailImages ?? [])].map((image) => image.path);
  if (product.mainImages?.length !== 1 || !product.detailImages?.length || paths.length > 9
      || paths.some((path) => typeof path !== 'string' || !isAbsolute(path) || !/\.(png|jpe?g)$/i.test(path))) {
    throw new Error('快团团商品库需要一张主图和至少一张详情图，合计不超过九张 PNG 或 JPEG。');
  }
  return kttFlexibleLibraryInput({
    ...product,
    description: [product.title, color.trim(), size].join(' · '),
  });
}

// Runs inside ego-browser. Supports any KTT category and 0/1/2 spec dimensions (1..N SKUs).
async function libraryWorkflow({ mode, space, pageLabel, shop, product, origin }) {
  const listPath = '/goods_list';
  const formPath = '/goods/add';
  const name = '快团团商品库自动化';
  const spaces = await listTaskSpaces();
  const entry = spaces.find((item) => item.id === space && item.name === name)
    ?? spaces.find((item) => item.name === name);
  const task = !entry ? await createTaskSpace(name)
    : entry.ownership === 'user' ? await claimTaskSpace(entry.id)
    : entry.ownership === 'agentDelegatedToUser' ? await takeOverTaskSpace(entry.id)
    : await useTaskSpace(name);
  const tabs = await task.tabs();
  const chosen = tabs.find((tab) => tab.label === pageLabel && (() => {
    try { return new URL(tab.url).origin === origin; } catch { return false; }
  })()) ?? tabs.find((tab) => {
    try { return new URL(tab.url).origin === origin; } catch { return false; }
  }) ?? tabs[0];
  const page = chosen ? (chosen.label ? task.page(chosen.label) : await task.adopt(chosen.page)) : task.page('p1');

  const titleSel = 'input[placeholder="请输入商品名称（商品标题组成：商品描述+规格）"]';
  const descSel = 'textarea[placeholder="请输入商品简介"]';
  const skuNameSel = 'input[placeholder="请添加或选择商品规格，如：颜色、尺码等"]';
  const skuValSel = 'input[placeholder="请填写子规格"]';
  const rowSel = 'tbody tr:has(input[placeholder="默认不限"])';
  const gallerySel = 'input[type=file][accept=".jpg,.jpeg,.png"]';
  const button = (label) => 'loc=role:button[name=' + JSON.stringify(label) + ']';
  const exactText = (value) => 'text=' + JSON.stringify(value);
  const human = () => page.evaluate(() =>
    /请用本人账号扫码进行手机号授权|未授权账号|请完成安全验证|请输入验证码|滑动滑块|访问频繁|登录状态已失效/.test(document.body?.innerText ?? '')
    || location.pathname === '/login',
  );

  async function checkRoute(expected) {
    const url = new URL(await page.url());
    if (url.origin !== origin || url.pathname !== expected) throw new Error(`快团团页面不是预期入口（当前 ${url.pathname}）。`);
    if (await human()) {
      await task.handOff();
      throw new Error('快团团要求人工授权或验证，已交还浏览器。');
    }
  }
  async function click(locator, label) {
    const response = await page.click(locator, { label });
    if (response?.dialog) {
      await task.handOff();
      throw new Error('快团团显示额外确认，已交还浏览器。');
    }
    return response;
  }
  async function centerText(value) {
    await page.evaluate((value) => {
      const matches = [...document.querySelectorAll('body *')].filter((e) =>
        !e.childElementCount && e.innerText?.trim() === value && e.getClientRects().length);
      if (matches.length === 1) matches[0].scrollIntoView({ block: 'center' });
    }, value);
  }
  async function center(selector) {
    await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), selector);
  }
  async function wait(predicate, input, message, timeout = 12000) {
    try { await page.waitForFunction(predicate, input, { timeout }); }
    catch { if (await human()) await task.handOff(); throw new Error(message); }
  }

  function readProduct({ rowSel, titleSel, gallerySel, category, specDimCount }) {
    const titleValue = document.querySelector(titleSel)?.value;
    const galleryInputs = [...document.querySelectorAll(gallerySel)];
    const images = galleryInputs.find((input) => {
      if (!input.parentElement?.innerText.includes('添加图片')) return false;
      const box = input.closest('[class*="components_main"], [class*="goods_add_item"]') || input.parentElement.parentElement?.parentElement;
      const boxText = box?.innerText ?? '';
      return boxText.includes('开团默认显示第一张图片') || (boxText.includes('商品图片') && !boxText.includes('检测报告图片'));
    }) ?? galleryInputs.find((input) => input.parentElement?.innerText.includes('添加图片'));
    const thumbnails = images?.parentElement.parentElement.querySelectorAll('[data-testid="beast-core-thumbnail-preview"]');
    const categoryOk = document.body.innerText.includes(category);
    if (specDimCount === 0) {
      const priceInput = [...document.querySelectorAll('input[placeholder="0.00"]')].find((el) => el.getClientRects().length);
      const stockInput = document.querySelector('input[placeholder="库存不填默认不限"]');
      const codeInput = document.querySelector('input[placeholder="分配给每个商品的唯一编码"]');
      return {
        title: titleValue,
        combinations: 1,
        images: thumbnails?.length ?? 0,
        category: categoryOk,
        rows: [{ values: [], code: codeInput?.value ?? '', price: priceInput?.value ?? '', stock: stockInput?.value ?? '' }],
      };
    }
    const headers = [...document.querySelectorAll('thead th')].map((th) => th.innerText.trim());
    const rows = [...document.querySelectorAll(rowSel)].map((tr) => {
      const pls = [...tr.querySelectorAll('input[placeholder="请输入"]')];
      const specVals = [];
      for (let i = 0; i < specDimCount; i++) {
        specVals.push(tr.cells[1 + i]?.innerText.trim() ?? '');
      }
      return {
        values: specVals,
        code: pls[0]?.value ?? '',
        price: pls[1]?.value ?? '',
        stock: tr.querySelector('input[placeholder="默认不限"]')?.value ?? '',
      };
    });
    return {
      title: titleValue,
      combinations: rows.length,
      images: thumbnails?.length ?? 0,
      category: categoryOk,
      headers,
      rows,
    };
  }

  async function checkFilled(targetPage = page) {
    const got = await targetPage.evaluate(readProduct, {
      rowSel, titleSel, gallerySel, category: product.category, specDimCount: product.specGroups.length,
    });
    if (got.title !== product.title || !got.category || got.images !== product.paths.length
        || got.combinations !== product.skus.length) {
      throw new Error(`快团团商品库表单与清单不一致（标题/类目/图片/SKU数）：${JSON.stringify(got)}`);
    }
    for (const expected of product.skus) {
      const match = got.rows.find((row) => JSON.stringify(row.values) === JSON.stringify(expected.values));
      if (!match || match.code !== expected.code || !match.price || Number(match.price) !== Number(expected.price)
          || match.stock !== expected.stock) {
        throw new Error(`SKU 回读不一致（期望 ${expected.code} / ¥${expected.price} / 库存${expected.stock}）：${JSON.stringify(match)}`);
      }
    }
    return got;
  }

  async function ensureShop() {
    await page.goto(origin + '/mall', { timeout: 15000 });
    await wait(({ shop }) => {
      const text = document.body?.innerText ?? '';
      if (/还没有自己的店铺|创建我的店铺/.test(text)) return true;
      return [...document.querySelectorAll('body *')].some((e) =>
        !e.childElementCount && e.textContent.trim() === shop && e.getClientRects().length);
    }, { shop }, '未确认快团团登录与目标店铺。', 15000);
    await checkRoute('/mall');
  }

  async function search() {
    await checkRoute(listPath);
    await page.waitForSelector('input[placeholder="请输入商品名称"]', { state: 'visible', timeout: 10000 });
    await page.fill('input[placeholder="请输入商品名称"]', product.title);
    await click(button('查询'), '查询商品库中的同名商品');
    await wait(() => /暂无数据|共有\s*\d+\s*条/.test(document.body.innerText), undefined, '未找到商品库查询状态');
    await page.waitForTimeout(400);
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
    const details = receipt?.popups?.[0] ? task.page(receipt.popups[0].label) : page;
    await details.waitForFunction((code) => location.pathname === '/goods/add' &&
      new URL(location.href).searchParams.has('material_id') &&
      [...document.querySelectorAll('input')].some((field) => field.value === code),
    product.skus[0].code, { timeout: 15000 });
    const address = new URL(await details.url());
    const materialId = address.searchParams.get('material_id');
    if (address.origin !== origin || !/^\d+$/.test(materialId ?? '')) throw new Error('未核实快团团商品库编号。');
    const got = await checkFilled(details);
    if (details === page) await page.goto(origin + listPath, { timeout: 15000 });
    else await details.close();
    return { state: 'library-verified', materialId, space: task.spaceId, page: page.label, evidence: got };
  }

  async function selectCategory() {
    await click(exactText('添加商品品类'), '打开商品品类选择');
    const modal = '[class*="MDL_modal_"]';
    await wait((m) => [...document.querySelectorAll(m)].some((el) => el.getClientRects().length && el.innerText.includes('选择商品品类')),
      modal, '品类选择窗口未打开。');

    // Fast path: check 最近使用的分类 inside the modal first.
    const recentPos = await page.evaluate(({ modal, category }) => {
      const m = [...document.querySelectorAll(modal)].find((el) => el.getClientRects().length && el.innerText.includes('选择商品品类'));
      if (!m) return null;
      const hit = [...m.querySelectorAll('*')].find((el) => !el.childElementCount && el.innerText?.trim() === category && el.getClientRects().length);
      if (!hit) return null;
      hit.scrollIntoView({ block: 'center' });
      const r = hit.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, { modal, category: product.category });

    if (recentPos) {
      await page.mouse.click(recentPos.x, recentPos.y);
    } else {
      const queryInput = 'input[placeholder="请输入关键词搜索分类"]';
      await page.fill(queryInput, product.categoryKeyword);
      await page.press(queryInput, 'Enter');
      await wait((cat) => [...document.querySelectorAll('[role="option"], [class*="cIL_item"], [class*="ST_itemRendererLabel"]')]
        .some((el) => (el.innerText || '').trim() === cat && el.getClientRects().length),
      product.category, `搜索「${product.categoryKeyword}」未找到品类「${product.category}」。`, 12000);
      const hasRoleOption = await page.evaluate((cat) =>
        [...document.querySelectorAll('[role="option"]')].some((el) => (el.innerText || '').trim() === cat && el.getClientRects().length),
      product.category);
      if (hasRoleOption) {
        await click('css=[role="option"]:has-text(' + JSON.stringify(product.category) + ')', `选中品类「${product.category}」`);
      } else {
        await click('css=[class*="cIL_item"]:has-text(' + JSON.stringify(product.category) + ')', `选中品类「${product.category}」`);
      }
    }

    await wait(({ modal, category }) => [...document.querySelectorAll(modal)].some((m) =>
      m.getClientRects().length && m.innerText.includes('已选择分类：') && m.innerText.includes(category)),
    { modal, category: product.category }, '品类还没有选定。', 10000);
    const categoryClosed = (m) => ![...document.querySelectorAll(m)].some((el) =>
      el.getClientRects().length && el.innerText.includes('选择商品品类'));
    const clickCategoryOk = async () => {
      const pos = await page.evaluate((m) => {
        const target = [...document.querySelectorAll(m)]
          .find((el) => el.getClientRects().length && el.innerText.includes('选择商品品类'));
        const ok = target?.querySelector('button[class*="MDL_okBtn_"]');
        if (!ok || !ok.getClientRects().length) return null;
        ok.scrollIntoView({ block: 'center' });
        const r = ok.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, modal);
      if (!pos) throw new Error('未找到品类确认按钮。');
      await page.mouse.click(pos.x, pos.y, { label: '确认商品品类' });
    };
    await clickCategoryOk();
    if (!await page.waitForFunction(categoryClosed, modal, { timeout: 2500 }).catch(() => false)) {
      await clickCategoryOk();
      await wait(categoryClosed, modal, '品类选择窗口没有关闭。');
    }
  }

  async function appendSpecValue(groupSel, addValBtn, val) {
    const inputSel = groupSel + ' ' + skuValSel;
    let emptyIdx = await page.evaluate((sel) => [...document.querySelectorAll(sel)].findIndex((el) => !el.value), inputSel);
    if (emptyIdx < 0) {
      await center(addValBtn);
      await click(addValBtn, `添加规格取值「${val}」`);
      await wait((sel) => [...document.querySelectorAll(sel)].some((el) => !el.value), inputSel, `未出现空白子规格框（${val}）。`);
      emptyIdx = await page.evaluate((sel) => [...document.querySelectorAll(sel)].findIndex((el) => !el.value), inputSel);
    }
    const nthInput = inputSel + ' >> nth=' + emptyIdx;
    await page.evaluate(({ sel, idx }) => document.querySelectorAll(sel)[idx]?.scrollIntoView({ block: 'center' }),
      { sel: inputSel, idx: emptyIdx });
    await click(nthInput, `录入规格取值「${val}」`);
    await page.keyboard.insertText(val);
    await page.press(nthInput, 'Tab');
    await center(descSel);
    await click(descSel, `确认规格取值「${val}」`);
    await wait(({ sel, v }) => [...document.querySelectorAll(sel)].some((e) => e.value === v)
      && document.activeElement?.placeholder !== '请填写子规格',
    { sel: inputSel, v: val }, `未读回规格取值「${val}」。`);
    await page.waitForTimeout(250);
  }

  async function addSpecGroup(group, groupIndex) {
    await centerText('继续添加规格');
    await click(exactText('继续添加规格'), `新增规格组「${group.name}」`);
    const targetNameInput = skuNameSel + ' >> nth=' + groupIndex;
    if (group.name === '尺码') {
      await click(targetNameInput, '打开尺码选项');
      const hasBuiltIn = await page.waitForFunction(() => [...document.querySelectorAll('[role="option"]')]
        .some((el) => el.innerText.trim() === '尺码' && el.getClientRects().length), undefined, { timeout: 3000 }).catch(() => false);
      if (hasBuiltIn) {
        await click('css=[role="option"]:has-text("尺码")', '选用快团团尺码模板');
        const sizeGroup = '[class*="add_sku_category__"]:has(input[value="尺码"])';
        await wait(({ groupSel, field }) => {
          const vals = [...document.querySelectorAll(groupSel + ' ' + field)].map((i) => i.value);
          return ['S', 'M', 'L'].every((v) => vals.includes(v));
        }, { groupSel: sizeGroup, field: skuValSel }, '快团团尺码模板未加载 S/M/L。');
        for (const defaultVal of ['S', 'M', 'L']) {
          if (!group.values.includes(defaultVal)) {
            const del = sizeGroup + ' [class*="add_sku_inputItem__"]:has(input[value="' + defaultVal + '"]) [data-testid="beast-core-icon-delete"]';
            await center(del);
            await click(del, `删除不需要的默认尺码 ${defaultVal}`);
          }
        }
        const extraValues = group.values.filter((v) => !['S', 'M', 'L'].includes(v));
        const addValBtn = sizeGroup + ' [class*="add_sku_handleBtn__"] > span:first-child';
        for (const extra of extraValues) {
          await appendSpecValue(sizeGroup, addValBtn, extra);
        }
        return;
      }
    }

    await click(targetNameInput, `输入自定义规格名「${group.name}」`);
    await page.keyboard.insertText(group.name);
    await click(descSel, `确认规格名称「${group.name}」`);
    const groupSel = '[class*="add_sku_category__"]:has(input[value=' + JSON.stringify(group.name) + '])';
    const addValBtn = groupSel + ' [class*="add_sku_handleBtn__"] > span:first-child';
    await wait((s) => document.querySelectorAll(s).length === 1, addValBtn, `未找到规格组「${group.name}」。`);
    for (const val of group.values) {
      await appendSpecValue(groupSel, addValBtn, val);
    }
  }

  if (mode === 'prepare') {
    await ensureShop();
    await page.goto(origin + listPath, { timeout: 15000 });
    await search();
    const duplicate = await page.evaluate((title) => [...document.querySelectorAll('tbody tr')]
      .some((r) => r.innerText.split('\n').some((line) => line.trim() === title)), product.title);
    if (duplicate) {
      const existing = await readSaved();
      return { state: 'already-in-library', ...existing };
    }

    await click(button('+手动添加商品'), '打开商品库添加页面');
    await checkRoute(formPath);
    await page.waitForSelector(titleSel, { state: 'visible', timeout: 10000 });
    if (!await page.evaluate((t) => !document.querySelector(t)?.value && document.body.innerText.includes('修改商品库信息不会同步'), titleSel)) {
      throw new Error('未核实空白商品库添加页面。');
    }

    await page.fill(titleSel, product.title);
    await page.fill(descSel, product.description);
    await selectCategory();

    const position = await page.evaluate((g) => {
      const inputs = [...document.querySelectorAll(g)];
      const exactIdx = inputs.findIndex((el) => {
        if (!el.parentElement?.innerText.includes('添加图片')) return false;
        const box = el.closest('[class*="components_main"], [class*="goods_add_item"]') || el.parentElement.parentElement?.parentElement;
        const boxText = box?.innerText ?? '';
        return boxText.includes('开团默认显示第一张图片') || (boxText.includes('商品图片') && !boxText.includes('检测报告图片'));
      });
      return exactIdx >= 0 ? exactIdx : inputs.findIndex((el) => el.parentElement?.innerText.includes('添加图片'));
    }, gallerySel);
    if (position < 0) throw new Error('未找到商品图片上传控件。');
    await page.setInputFiles(gallerySel + ' >> nth=' + position, product.paths);
    await wait(({ g, pos, count }) => {
      const input = document.querySelectorAll(g)[pos];
      const thumbs = [...(input?.parentElement.parentElement.querySelectorAll('[data-testid="beast-core-thumbnail-preview"]') ?? [])];
      return thumbs.length === count && thumbs.every((a) => a.href.startsWith('https://'));
    }, { g: gallerySel, pos: position, count: product.paths.length }, '商品图片上传未完成。', 45000);

    if (product.specGroups.length === 0) {
      const [single] = product.skus;
      await page.fill('loc=css:input[placeholder="0.00"] >> nth=0', single.price);
      await page.fill('loc=css:input[placeholder="库存不填默认不限"]', single.stock);
      await page.fill('loc=css:input[placeholder="分配给每个商品的唯一编码"]', single.code);
      await page.press('loc=css:input[placeholder="分配给每个商品的唯一编码"]', 'Tab');
    } else {
      for (const [groupIndex, group] of product.specGroups.entries()) {
        await addSpecGroup(group, groupIndex);
      }
      await wait(({ r, n }) => document.querySelectorAll(r).length === n,
        { r: rowSel, n: product.skus.length }, `SKU 表格行数未匹配预期 ${product.skus.length} 行。`, 12000);
      await page.waitForTimeout(400);

      const tableInfo = await page.evaluate(({ r, dimCount }) => {
        const headers = [...document.querySelectorAll('thead th')].map((th) => th.innerText.trim());
        const allTrs = [...document.querySelectorAll('tbody tr')];
        const rows = [...document.querySelectorAll(r)].map((tr) => {
          const vals = [];
          for (let i = 0; i < dimCount; i++) vals.push(tr.cells[1 + i]?.innerText.trim() ?? '');
          const pls = [...tr.querySelectorAll('input[placeholder="请输入"]')].map((inp) => ({
            tdNth: [...tr.cells].indexOf(inp.closest('td')) + 1,
          }));
          return { trNth: allTrs.indexOf(tr) + 1, vals, pls };
        });
        return { headers, rows };
      }, { r: rowSel, dimCount: product.specGroups.length });

      const codeHeaderIdx = tableInfo.headers.findIndex((h) => h.includes('编码'));
      const priceHeaderIdx = tableInfo.headers.findIndex((h) => h.includes('价'));
      if (codeHeaderIdx < 0 || priceHeaderIdx < 0 || priceHeaderIdx <= codeHeaderIdx) {
        throw new Error(`SKU 表格列头与预期不符：${JSON.stringify(tableInfo.headers)}`);
      }

      for (const row of tableInfo.rows) {
        const sku = product.skus.find((s) => JSON.stringify(s.values) === JSON.stringify(row.vals));
        if (!sku) throw new Error(`无法匹配表格行规格：${JSON.stringify(row.vals)}`);
        if (row.pls.length < 2) throw new Error(`表格行输入控件不足：${JSON.stringify(row)}`);
        const prefix = 'loc=css:tbody tr:nth-child(' + row.trNth + ') ';
        const codeInputSel = prefix + 'td:nth-child(' + row.pls[0].tdNth + ') input[placeholder="请输入"]';
        const priceInputSel = prefix + 'td:nth-child(' + row.pls[1].tdNth + ') input[placeholder="请输入"]';
        const stockInputSel = prefix + 'input[placeholder="默认不限"]';
        await page.evaluate((n) => document.querySelector('tbody tr:nth-child(' + n + ')')?.scrollIntoView({ block: 'center' }), row.trNth);
        await page.fill(codeInputSel, sku.code);
        await page.press(codeInputSel, 'Tab');
        await page.fill(priceInputSel, sku.price);
        await page.press(priceInputSel, 'Tab');
        await page.fill(stockInputSel, sku.stock);
        await page.press(stockInputSel, 'Tab');
      }
    }

    return { state: 'prepared', space: task.spaceId, page: page.label, evidence: await checkFilled() };
  }

  if (mode === 'save') {
    await checkRoute(formPath);
    await checkFilled();
    await click(button('确认'), '保存到独立商品库');
    await wait((path) => location.pathname === path, listPath, '保存后未返回商品库，需要人工回查。', 15000);
    await search();
    await wait((title) => [...document.querySelectorAll('tbody tr')].some((r) => r.innerText.includes(title)),
      product.title, '保存后未在商品库找到该商品。', 12000);
    return readSaved();
  }

  if (mode === 'readback') {
    await ensureShop();
    await page.goto(origin + listPath, { timeout: 15000 });
    await search();
    const exists = await page.evaluate((title) => [...document.querySelectorAll('tbody tr')]
      .some((r) => r.innerText.split('\n').some((line) => line.trim() === title)), product.title);
    if (!exists) return { state: 'not-found' };
    return readSaved();
  }
  throw new Error('未知快团团商品库操作。');
}

function drive(input) {
  const script = `${libraryWorkflow.toString()}
const result = await libraryWorkflow(${JSON.stringify({ ...input, origin })});
console.log(${JSON.stringify(signature)} + JSON.stringify(result));`;
  return new Promise((resolve, reject) => {
    const child = execFile(egoExecutable, ['nodejs'], { timeout: 240_000, maxBuffer: 1_000_000 }, (error, stdout, stderr) => {
      const value = `${stdout}\n${stderr}`.split('\n').find((line) => line.startsWith(signature));
      if (error || !value) {
        reject(new Error(stderr.split('\n').find((line) => /Error:/.test(line)) || '快团团商品库操作未回读。'));
        return;
      }
      try { resolve(JSON.parse(value.slice(signature.length))); } catch (cause) { reject(cause); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(script);
  });
}

async function executeSave({ space, pageLabel, shop, payload, onSave }) {
  if (typeof shop !== 'string' || !shop.trim() || typeof onSave !== 'function') {
    throw new Error('需要明确的快团团店铺以及保存登记回调。');
  }
  const directory = await mkdtemp(join(tmpdir(), 'ktt-library-media-'));
  try {
    const paths = [];
    for (const [index, source] of payload.paths.entries()) {
      const path = join(directory, `ktt-image-${index + 1}${extname(source).toLowerCase()}`);
      await copyFile(source, path);
      paths.push(path);
    }
    const input = {
      space: Number.isSafeInteger(Number(space)) && Number(space) >= 1 ? Number(space) : 0,
      pageLabel: /^p[1-9]\d*$/.test(pageLabel ?? '') ? pageLabel : 'p1',
      shop: shop.trim(),
      product: { ...payload, paths },
    };
    return await withMerchantBrowser(async () => {
      const result = await drive({ ...input, mode: 'prepare' });
      if (result.state === 'already-in-library') {
        return { ...result, state: 'library-verified', reused: true };
      }
      if (result.state !== 'prepared') throw new Error('未确认快团团表单填写完成。');
      await onSave(result.evidence);
      return drive({ ...input, mode: 'save' });
    });
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

export async function saveKttLibraryProduct({ space, pageLabel, shop, product, onSave }) {
  if (!Number.isSafeInteger(Number(space)) || Number(space) < 1 || !/^p[1-9]\d*$/.test(pageLabel ?? '')) {
    throw new Error('需要明确的快团团店铺、浏览器空间、页签以及保存登记。');
  }
  const payload = kttLibraryInput(product);
  return executeSave({ space, pageLabel, shop, payload, onSave });
}

export async function saveKttLibraryProductFlexible({ space, pageLabel, shop, product, onSave }) {
  const payload = kttFlexibleLibraryInput(product);
  return executeSave({ space, pageLabel, shop, payload, onSave });
}

export function readKttLibraryProduct({ space, pageLabel, shop, product }) {
  return withMerchantBrowser(() => drive({
    mode: 'readback',
    space: Number(space) || 0,
    pageLabel: pageLabel || 'p1',
    shop,
    product: kttLibraryInput(product),
  }));
}

export function readKttLibraryProductFlexible({ space, pageLabel, shop, product }) {
  return withMerchantBrowser(() => drive({
    mode: 'readback',
    space: Number(space) || 0,
    pageLabel: pageLabel || 'p1',
    shop,
    product: kttFlexibleLibraryInput(product),
  }));
}
