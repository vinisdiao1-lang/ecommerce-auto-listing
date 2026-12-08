import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { shopOrigin, searchPlaceholder } from './doudian-draft.mjs';
import { withMerchantBrowser } from './merchant-lock.mjs';

const categoryPath = ['服装', '女装', '棉衣'];
// 已验证类目 → 规格字段定义。value 为规格键名（第一项=颜色，第二项=尺码/数量等第二维）。
const categorySpecs = {
  '服装 > 女装 > 棉衣': { primary: ['颜色', '颜色分类'], secondary: ['尺码', '尺码大小'], label: '尺码' },
  '个护清洁 > 牙刷': { primary: ['颜色', '颜色分类'], secondary: ['数量', '支数', '规格'], label: '数量' },
};
const resultPrefix = 'DOUDIAN_DRAFT_RESULT ';

function text(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function categoryKey(product) {
  return Array.isArray(product?.categoryPath) ? product.categoryPath.join(' > ') : '';
}

export function assertSupport(product) {
  const key = categoryKey(product);
  const spec = categorySpecs[key];
  if (!spec) {
    const supported = Object.keys(categorySpecs).map((k) => `「${k}」`).join('、');
    throw new Error(`自动保存草稿目前支持类目：${supported}。当前类目「${key || '未知'}」不在已验证范围内。`);
  }
  if (!text(product.spu) || !text(product.title)) throw new Error('缺少商品标题或 SPU。');
  if (product.skus?.length !== 1) throw new Error('此草稿流程要求恰好一条 SKU。');

  const [sku] = product.skus;
  const keys = Object.keys(sku.specs ?? {});
  const primary = spec.primary.map((name) => sku.specs?.[name]).find((value) => text(value));
  const secondary = spec.secondary.map((name) => sku.specs?.[name]).find((value) => text(value));
  if (keys.length !== 2 || !text(primary) || !text(secondary)) {
    throw new Error(`SKU 需要独立的「${spec.primary[0]}」和「${spec.secondary[0]}」两个规格值。`);
  }
  if (!/^[-_a-zA-Z0-9]+$/.test(sku.code ?? '') || !/^\d+(?:\.\d{1,2})?$/.test(sku.price ?? '')
      || !Number.isSafeInteger(sku.stock) || sku.stock < 0) {
    throw new Error('SKU 商家编码须由字母、数字、连字符或下划线组成，并且需要有效的价格和库存。');
  }
  return {
    code: sku.code, color: primary.trim(), secondary: secondary.trim(), size: secondary.trim(),
    price: sku.price, stock: String(sku.stock), spec, category: key,
  };
}

function imageFiles(images) {
  if (!Array.isArray(images) || !images.length
      || images.some(({ path }) => !isAbsolute(path ?? '') || !/\.(?:png|jpe?g)$/i.test(path))) {
    throw new Error('请提供已导入的本地 PNG 或 JPEG 素材。');
  }
  return images.map(({ path }) => path);
}

// Sent to ego-browser as a self-contained script. All Page callbacks run in the merchant tab.
async function browserWorkflow(mode, input) {
  const { space, pageLabel, origin, shop, sku, spu, title, category, main, detail, searchPlaceholder } = input;
  const task = await taskSpace(space);
  const page = task.page(pageLabel);

  const createPath = '/ffa/g/create';
  const listPath = '/ffa/g/list';
  const draftPath = '/ffa/g/draft';
  const query = `loc=css:input[placeholder=${JSON.stringify(searchPlaceholder)}]`;
  const titleInput = 'input[placeholder="请输入2-60个字符（1-30个汉字）"]';
  const mainInput = 'input[type=file][accept="image/*"]';
  const detailInput = 'input[type=file][accept=".png,.jpg,.jpeg"]';
  const codeInput = 'input[placeholder="请输入erp编码"]';
  const stockInput = 'input[placeholder="请输入库存"]';
  const button = (name) => `loc=role:button[name=${JSON.stringify(name)}]`;
  const exactText = (label) => `text=${JSON.stringify(label)}`;

  function pageIdentity({ origin, path, shop }) {
    const body = document.body?.innerText ?? '';
    const login = location.pathname.startsWith('/login');
    const human = /请完成安全验证|请完成身份验证|请输入验证码|滑动滑块|访问频繁|操作频繁|风控拦截|账号登录已失效|登录状态已失效/.test(body)
      || [...document.querySelectorAll('iframe')].some((frame) => frame.getClientRects().length
        && /验证码|captcha|verify/i.test(frame.title));
    if (login || human) return 'manual';
    if (location.origin !== origin || location.pathname !== path) return 'route';
    const match = [...document.querySelectorAll('body *')].some((node) => !node.childElementCount
      && node.textContent.trim() === shop && node.getClientRects().length
      && getComputedStyle(node).visibility === 'visible' && !node.closest('tbody'));
    return match ? 'ready' : 'shop';
  }

  async function assertPage(page, path) {
    // 抖店是单页应用，跳转后店铺名等叶节点异步渲染。先有界等待页面到达
    // 目标路径且呈现为 ready 或 manual（任一都算「已稳定」），再读实际状态。
    await page.waitForFunction(
      ({ origin, path, shop }) => {
        const body = document.body?.innerText ?? '';
        const login = location.pathname.startsWith('/login');
        const human = /请完成安全验证|请完成身份验证|请输入验证码|滑动滑块|访问频繁|操作频繁|风控拦截|账号登录已失效|登录状态已失效/.test(body)
          || [...document.querySelectorAll('iframe')].some((frame) => frame.getClientRects().length
            && /验证码|captcha|verify/i.test(frame.title));
        if (login || human) return true;
        if (location.origin !== origin || location.pathname !== path) return false;
        return [...document.querySelectorAll('body *')].some((node) => !node.childElementCount
          && node.textContent.trim() === shop && node.getClientRects().length
          && getComputedStyle(node).visibility === 'visible' && !node.closest('tbody'));
      },
      { origin, path, shop },
      { timeout: 15_000 },
    ).catch(() => {});
    const state = await page.evaluate(pageIdentity, { origin, path, shop });
    if (state === 'manual') {
      await task.handOff();
      throw new Error('抖店需要人工登录或验证，已交还浏览器控制。');
    }
    if (state !== 'ready') throw new Error('未核实抖店页面和目标店铺，请人工检查。');
  }

  async function waitFor(page, predicate, argument, detail, timeout = 12_000) {
    try {
      await page.waitForFunction(predicate, argument, { timeout });
    } catch (error) {
      const pathname = new URL(await page.url()).pathname;
      if (pathname.startsWith('/login') || pathname.startsWith('/ffa/')) await assertPage(page, pathname);
      throw new Error(detail, { cause: error });
    }
  }

  async function click(page, locator, label) {
    const action = await page.click(locator, { label });
    if (action?.dialog) {
      await task.handOff();
      throw new Error('抖店弹出确认窗口，已交还浏览器控制。');
    }
    return action;
  }

  function searchState({ term, draftTitle }) {
    if (new URL(location.href).searchParams.get('product_id') !== term) return null;
    // 只把 aria-busy 视作加载中；抖店列表页底部常驻的无限滚动 spinner(ecom-g-spin)
    // 不是阻塞加载，不能据此判定仍在加载，否则查重永远超时。
    const loading = [...document.querySelectorAll('[aria-busy="true"]')]
      .some((node) => node.getClientRects().length);
    if (loading) return null;
    const rows = [...document.querySelectorAll('tbody tr')].filter((row) => row.getClientRects().length);
    if (!draftTitle) {
      // An explicit empty state also covers the placeholder row rendered by a table.
      const empty = rows.every((row) => !row.querySelector('input[type=checkbox]') && !/ID:\s*\d+/.test(row.innerText))
        && [...document.querySelectorAll('body *')].some((node) => !node.childElementCount
          && /未找到符合条件的商品|^暂无数据$/.test(node.textContent.trim()) && node.getClientRects().length);
      const matches = rows.filter((row) => /ID:\s*\d+/.test(row.innerText));
      return empty ? { empty: true } : matches.length ? { empty: false } : null;
    }
    const matches = rows.map((row) => {
      const lines = row.innerText.split('\n').map((line) => line.trim());
      const id = row.innerText.match(/(?:^|\n)ID:\s*(\d+)/)?.[1];
      const cellTitle = row.querySelectorAll('td')[1]?.innerText.split('\n').find((line) => line.trim())?.trim();
      return id && lines.includes('待提交') && cellTitle === draftTitle ? { remoteId: id } : null;
    }).filter(Boolean);
    return matches.length === 1 ? matches[0] : null;
  }

  async function search(page, path, term, readBack = false) {
    await page.goto(origin + path, { timeout: 15_000 });
    await waitFor(page, ({ origin, path, shop, searchPlaceholder }) => location.origin === origin
      && location.pathname === path && document.body?.innerText.includes(shop)
      && [...document.querySelectorAll('input')].some((node) => node.placeholder === searchPlaceholder),
    { origin, path, shop, searchPlaceholder }, '抖店商品查询页未出现预期控件。');
    await assertPage(page, path);
    if (path === listPath) {
      await click(page, 'loc=role:tab[name="全部"]', '选择全部商品状态');
      await waitFor(page, () => new URL(location.href).searchParams.get('tab') === 'all', undefined, '未能确认商品管理展示全部状态。');
    }
    await page.fill(query, term);
    await click(page, button('查询'), '按指定信息查询商品');
    await waitFor(page, (term) => new URL(location.href).searchParams.get('product_id') === term, term,
      '查询未提交指定的商品检索词。');
    // Reload the submitted query so an empty placeholder from the previous query cannot authorize a write.
    await page.reload();
    const resultInput = { term, draftTitle: readBack ? title : null };
    await waitFor(page, searchState, resultInput, readBack ? '草稿箱没有读回唯一待提交商品。' : '未能核验重复商品查询结果。');
    await assertPage(page, path);
    if (path === listPath && new URL(await page.url()).searchParams.get('tab') !== 'all') {
      throw new Error('商品管理查询已离开全部商品状态。');
    }
    const result = await page.evaluate(searchState, resultInput);
    if (!result) throw new Error('查询结果在读回时发生变化。');
    return result;
  }

  function readEditor({ codeInput, stockInput, title, category }) {
    const text = document.body?.innerText ?? '';
    const codes = [...document.querySelectorAll(codeInput)].filter((node) => node.getClientRects().length);
    const [code] = codes;
    const cells = [...(code?.closest('tr')?.querySelectorAll('td') ?? [])];
    return {
      title: [...document.querySelectorAll('input')].some((node) => node.getClientRects().length && node.value === title),
      category: text.split('\n').some((line) => line.replace(/\s*>\s*/g, ' > ').trim() === category),
      rows: codes.length,
      color: cells[0]?.innerText.trim(),
      size: cells[1]?.innerText.trim(),
      price: cells[2]?.querySelector('input[placeholder="请输入"]')?.value,
      stock: cells[3]?.querySelector(stockInput)?.value,
      savedStock: cells[3]?.innerText.split('\n').map((line) => line.trim()).filter((line) => /^\d+$/.test(line)),
      skuId: cells[4]?.innerText.trim(),
      code: code?.value,
      save: [...document.querySelectorAll('button')].filter((node) => node.innerText.trim() === '保存草稿'
        && node.getClientRects().length && !node.disabled && node.getAttribute('aria-disabled') !== 'true').length,
    };
  }

  function decimal(value) {
    const match = /^(\d+)(?:\.(\d+))?$/.exec(value ?? '');
    return match && `${match[1].replace(/^0+(?=\d)/, '')}.${(match[2] ?? '').replace(/0+$/, '')}`;
  }

  async function checkEditor(page, phase) {
    await assertPage(page, createPath);
    const editor = await page.evaluate(readEditor, { codeInput, stockInput, title, category });
    if (!editor.title || !editor.category || editor.rows !== 1 || editor.color !== sku.color || editor.size !== sku.size) {
      throw new Error('商品标题、类目或唯一 SKU 规格与清单不一致，已暂停。');
    }
    if (phase !== 'spec') {
      const stock = phase === 'read-back' ? editor.savedStock?.[0] : editor.stock;
      if (editor.code !== sku.code || decimal(editor.price) !== decimal(sku.price) || stock !== sku.stock) {
        throw new Error('SKU 编码、价格或库存与清单不一致，已暂停。');
      }
    }
    if (phase === 'before-save' && editor.save !== 1) throw new Error('未找到唯一的可用草稿保存按钮。');
    return editor;
  }

  if (mode === 'probe') {
    const path = new URL(await page.url()).pathname;
    await assertPage(page, path);
    return { shop, path, ready: true };
  }

  if (mode === 'prepare') {
    for (const path of [listPath, draftPath]) {
      for (const key of new Set([spu, sku.code, title])) {
        if (!(await search(page, path, key)).empty) {
          throw new Error('商品管理或草稿箱已有匹配记录，请核实后再操作。');
        }
      }
    }

    await page.goto(origin + createPath, { timeout: 15_000 });
    await waitFor(page, () => document.body?.innerText.includes('返回旧版'), undefined, '未找到经过验证的商品创建页。');
    await assertPage(page, createPath);
    await click(page, exactText('返回旧版'), '打开商品素材表单');
    await page.waitForSelector(`loc=css:${titleInput}`, { state: 'visible', timeout: 10_000 });
    await assertPage(page, createPath);
    const blank = await page.evaluate(({ titleInput, mainInput, detailInput }) => {
      const names = document.querySelectorAll(titleInput);
      const main = document.querySelectorAll(mainInput)[0];
      const detail = document.querySelectorAll(detailInput);
      return names.length === 1 && !names[0].value && main?.parentElement.innerText.includes('上传主图')
        && detail.length === 1 && ![...document.querySelectorAll('img[alt="."]')].some((node) => node.getClientRects().length)
        && !new URL(location.href).searchParams.has('product_id');
    }, { titleInput, mainInput, detailInput });
    if (!blank) throw new Error('当前页不是经过验证的空白商品素材表单。');
    await page.fill(`loc=css:${titleInput}`, title);
    await page.setInputFiles(`${mainInput} >> nth=0`, main);
    await page.setInputFiles(detailInput, detail);
    await waitFor(page, (count) => {
      const body = document.body?.innerText ?? '';
      const images = [...document.querySelectorAll('img[alt="."]')].filter((node) => node.getClientRects().length);
      return !/上传中|上传失败/.test(body) && images.length === count && images.every((node) => node.src.startsWith('https:'));
    }, main.length + detail.length, '没有核实主图和详情图已完成上传。', 40_000);
    await assertPage(page, createPath);
    await click(page, button('确认信息，继续生成'), '进入商品详情编辑');
    await waitFor(page, () => [...document.querySelectorAll('button')].some((node) => node.getClientRects().length
      && node.innerText.trim() === '保存草稿'), undefined, '抖店素材识别未进入预期商品编辑页。', 65_000);
    await assertPage(page, createPath);
    const editor = await page.evaluate(readEditor, { codeInput, stockInput, title, category });
    if (!editor.title || !editor.category) throw new Error('抖店识别出的标题或类目与商品清单不同。');

    if (!(editor.rows === 1 && editor.size === sku.size)) {
      await click(page, exactText('请选择尺码大小'), '打开服装尺码选项');
      await page.waitForSelector('loc=css:div[class*="styles_groupItem__"]', { state: 'visible', timeout: 10_000 });
      const choice = await page.evaluate((size) => {
        const options = [...document.querySelectorAll('div[class*="styles_groupItem__"]')].filter((node) => node.getClientRects().length);
        const match = options.filter((node) => node.innerText.trim() === size && node.querySelector('input[type=checkbox]'));
        if (match.length !== 1 || options.some((node) => node.querySelector('input[type=checkbox]')?.checked)) return null;
        const [node] = match;
        const rect = node.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      }, sku.size);
      if (!choice) throw new Error('未定位到唯一可操作且未勾选的目标尺码。');
      const action = await page.mouse.click(choice.x, choice.y, { label: '勾选商品清单的尺码' });
      if (action?.dialog) {
        await task.handOff();
        throw new Error('尺码表单弹出窗口，已交还浏览器控制。');
      }
      const selected = await page.evaluate(() => [...document.querySelectorAll('div[class*="styles_groupItem__"]')]
        .filter((node) => node.getClientRects().length && node.querySelector('input[type=checkbox]')?.checked)
        .map((node) => node.innerText.trim()));
      if (selected.length !== 1 || selected[0] !== sku.size) throw new Error('抖店没有确认唯一目标尺码。');
      await click(page, button('确定 (1)'), '确认唯一商品尺码');
    }

    await checkEditor(page, 'spec');
    await page.fill('loc=role:spinbutton[name="请输入"]', sku.price);
    await page.fill(`loc=css:${stockInput}`, sku.stock);
    await page.fill(`loc=css:${codeInput}`, sku.code);
    await page.press(`loc=css:${codeInput}`, 'Tab');
    await checkEditor(page, 'before-save');
    return { prepared: true };
  }

  const url = new URL(await page.url());
  if (url.searchParams.has('product_id')) throw new Error('商品编辑页已经有平台商品 ID，请先人工核对。');
  await checkEditor(page, 'before-save');
  await click(page, button('保存草稿'), '保存已核对的商品草稿');
  await waitFor(page, () => document.body?.innerText.includes('保存成功'), undefined,
    '草稿保存结果不明确。请按商家编码和标题人工回读，避免重复保存。', 18_000);

  const result = await search(page, draftPath, title, true);
  const { remoteId } = result;
  const edit = await click(page, 'loc=role:link[name="编辑"]', '重新打开唯一待提交草稿');
  const saved = edit?.popups?.[0] ? task.page(edit.popups[0].label) : page;
  await waitFor(saved, ({ origin, remoteId }) => location.origin === origin && location.pathname === '/ffa/g/create'
    && new URL(location.href).searchParams.get('product_id') === remoteId
    && !!document.querySelector('input[placeholder="请输入erp编码"]'),
  { origin, remoteId }, '未能打开对应的草稿详情核对 SKU。');
  const editor = await checkEditor(saved, 'read-back');
  return {
    remoteId,
    evidence: {
      source: '抖店草稿箱回读',
      shop,
      state: '待提交',
      title,
      category,
      skuCode: sku.code,
      skuId: editor.skuId,
      color: sku.color,
      size: sku.size,
      price: sku.price,
      stock: sku.stock,
    },
  };
}

function runEgo(mode, input) {
  const script = `${browserWorkflow.toString()}
const result = await browserWorkflow(${JSON.stringify(mode)}, ${JSON.stringify(input)});
console.log(${JSON.stringify(resultPrefix)} + JSON.stringify(result));`;
  return new Promise((resolve, reject) => {
    const child = execFile(egoExecutable, ['nodejs'], { timeout: 360_000, maxBuffer: 512_000 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message, { cause: error }));
        return;
      }
      try {
        const line = `${stdout}\n${stderr}`.split('\n').find((line) => line.startsWith(resultPrefix));
        if (!line) throw new Error('ego-browser 没有返回可验证的草稿结果。');
        resolve(JSON.parse(line.slice(resultPrefix.length)));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') reject(error);
    });
    child.stdin.end(script);
  });
}

export async function inspectDoudianSession({ space, pageLabel, shop }) {
  return withMerchantBrowser(() => runEgo('probe', { space: Number(space), pageLabel, shop, origin: shopOrigin }));
}

export async function createDraft({ space, pageLabel, shop, product, onSave }) {
  const sku = assertSupport(product);
  if (!/^[1-9]\d*$/.test(space ?? '') || !Number.isSafeInteger(Number(space)) || !/^p[1-9]\d*$/.test(pageLabel ?? '')
      || !text(shop) || (onSave !== undefined && typeof onSave !== 'function')) {
    throw new Error('请提供已授权的 ego(lite) 空间、页签、目标店铺和有效的保存回调。');
  }
  const main = imageFiles(product.mainImages);
  const detail = imageFiles(product.detailImages);
  if (main.length !== 1) throw new Error('当前草稿素材表单只确认了单张 1:1 主图的上传方式。');
  const input = {
    space: Number(space), pageLabel, shop: shop.trim(), origin: shopOrigin, searchPlaceholder,
    sku, spu: product.spu, title: product.title, category: categoryPath.join(' > '), main, detail,
  };

  return withMerchantBrowser(async () => {
    if (!(await runEgo('prepare', input)).prepared) throw new Error('未完成草稿表单的核对。');
    if (onSave) await onSave();
    const result = await runEgo('save', input);
    if (!/^\d{1,32}$/.test(result?.remoteId ?? '') || result.evidence?.state !== '待提交'
        || result.evidence.shop !== shop.trim() || result.evidence.title !== product.title
        || result.evidence.skuCode !== sku.code) {
      throw new Error('草稿回读证据和目标商品不一致，请人工核对。');
    }
    return result;
  });
}
