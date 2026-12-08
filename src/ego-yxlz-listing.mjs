import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { withMerchantBrowser } from './merchant-lock.mjs';

// 优享丽州后台管理系统（admin.yxlz.com.cn）自动上架。
//
// 已验证流程（2026-12-08，商品 662246 软毛牙刷4支装）：
//   在线商城 → 商品管理 → 添加 → ecloud_goods/add（layer iframe 表单）
// 表单为 Yii2 风格（字段名 Ecloud_goods[xxx]），保存按钮 id="ll-submit"，
// 通过 $.ajax POST multipart 提交，成功后商品列表出现新记录（已上架/待审核）。
//
// 关键控件：
//   - 商品名   input#Ecloud_goods_goods_name
//   - 图片     input[name="Ecloud_goods[pic_url]"][type=file]（bootstrap-fileupload 插件）
//   - 商品类别 el-cascader（供应链商品类别，层级选择）
//   - 商家     bootstrap-select（sgc_id 由 ajax 加载）
//   - 保存     button#ll-submit（value=保存）

const origin = 'https://admin.yxlz.com.cn';
const signature = 'YXLZ_LISTING ';
const addPath = '/zhyk/index.php?r=ecloud_goods/add&shop_id=0&sgc_id=0';
const listPath = '/zhyk/index.php?r=ecloud_goods/main&shop_id=0';

// 从标准化商品（readSourceProduct 的 Product）提取 yxlz 表单字段。
export function yxlzListingInput(product) {
  const [sku] = product?.skus ?? [];
  if (!sku) throw new Error('优享丽州需要至少一条 SKU。');
  const title = product?.title;
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
    throw new Error('请核对商品标题（120 字以内）。');
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(sku.price ?? '')) throw new Error('请核对价格。');
  if (!Number.isSafeInteger(sku.stock) || sku.stock < 0) throw new Error('请核对库存。');

  // 图片：兼容源商品（whiteImage/whiteImages）与已准备商品（mainImages/detailImages）。
  // 优享丽州 pic_url 为单文件，取产品图/白底图。
  const candidates = [
    product?.whiteImage?.path,
    ...(product?.whiteImages ?? []).map((i) => i.path),
    ...(product?.mainImages ?? []).map((i) => i.path),
    ...(product?.detailImages ?? []).map((i) => i.path),
    ...(product?.productImages ?? []).map((i) => i.path),
  ].filter(Boolean);
  const imagePath = candidates.find((p) => /产品图|白底|\.png$|\.jpe?g$/i.test(p)) ?? candidates[0];
  if (typeof imagePath !== 'string' || !imagePath || !isAbsolute(imagePath) || !/\.(png|jpe?g)$/i.test(imagePath)) {
    throw new Error('优享丽州需要一张 PNG 或 JPEG 产品图（绝对路径）。');
  }

  const attributes = product?.attributes ?? {};
  const specs = sku.specs ?? {};

  return {
    title: title.trim(),
    imagePath,
    // 商品字段：必填 + 自由发挥。属性/规格缺失时留空由人工核对。
    attributeSpec: specs.颜色 ?? specs.数量 ?? '',
    goodsNo: sku.code ?? '',
    price: sku.price,
    stock: String(sku.stock),
    brand: attributes.品牌 ?? '',
    unit: attributes.单位 ?? attributes.数量 ?? '件',
    color: specs.颜色 ?? '',
    size: specs.尺码 ?? specs.数量 ?? '',
    mark: attributes.标记 ?? '',
    // 类目：categoryPath 用于 el-cascader 定位（如「丽人养生」）。
    categoryPath: product?.categoryPath ?? [],
  };
}

// 在 ego-browser 内运行，通过 stdin 序列化注入。
async function yxlzListingWorkflow({ mode, space, pageLabel, shop, product, origin }) {
  const name = '优享丽州后台管理系统';
  const addPath = '/zhyk/index.php?r=ecloud_goods/add&shop_id=0&sgc_id=0';
  const listPath = '/zhyk/index.php?r=ecloud_goods/main&shop_id=0';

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
  if (!entry) await page.goto(origin + '/zhyk/index.php?r=admin/welcome#!/', { timeout: 15000 });

  const human = () => page.evaluate(() =>
    /请用本人账号扫码进行手机号授权|请完成安全验证|请输入验证码|滑动滑块|登录状态已失效|请先登录/.test(document.body?.innerText ?? '')
    || /\/(?:login|signin)(?:\/|$)/.test(location.pathname));

  async function checkHuman() {
    if (await human()) {
      await task.handOff();
      throw new Error('优享丽州要求人工登录或验证，已交还浏览器。');
    }
  }

  // 读取添加表单（可能在新 iframe 里）。
  async function findFormFrame() {
    return page.evaluate((addPath) => {
      const frames = [...document.querySelectorAll('iframe')];
      const frame = frames.find((f) => (f.src || '').includes('ecloud_goods/add'));
      return frame ? 'iframe' : 'main';
    }, addPath);
  }

  // 在表单上下文内执行操作。返回 evaluated 结果。
  async function inForm(fn, arg) {
    const kind = await findFormFrame();
    if (kind === 'iframe') {
      // 切到 iframe 内操作：ego page 支持 frame 定位时用；这里保守返回主页面 evaluate 通过 frame.contentDocument。
      return page.evaluate(({ addPath, arg }) => {
        const frame = [...document.querySelectorAll('iframe')].find((f) => (f.src || '').includes('ecloud_goods/add'));
        const doc = frame?.contentDocument;
        if (!doc) return { __noFrame: true };
        return null;
      }, { addPath, arg }).then((r) => {
        if (r?.__noFrame) throw new Error('未找到商品添加表单 iframe。');
        // 实际的字段填充在独立 evaluate 中完成（见 fillFields）。
        return null;
      });
    }
    return null;
  }

  // 填表：在正确上下文（iframe 或主文档）里 set 字段。
  async function fillFields(fields) {
    const kind = await findFormFrame();
    const script = `(() => {
      const doc = ${kind === 'iframe' ? `[...document.querySelectorAll('iframe')].find(f => (f.src||'').includes('ecloud_goods/add'))?.contentDocument` : 'document'};
      if (!doc) return { ok: false, reason: 'no-frame' };
      const set = (id, value) => { const el = doc.getElementById(id); if (el) { el.value = value; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); } };
      const fields = ${JSON.stringify(fields)};
      for (const [id, value] of Object.entries(fields)) set(id, value);
      return { ok: true };
    })()`;
    return page.evaluate(script);
  }

  if (mode === 'prepare') {
    await checkHuman();
    // 直接导航到添加页（独立标签页，避免 layer 弹层 goBack 卡住）。
    await page.goto(origin + addPath, { timeout: 15000 });
    await page.waitForTimeout(2000);
    await checkHuman();

    // 等待商品名字段出现。
    await page.waitForFunction(() => {
      const doc = [...document.querySelectorAll('iframe')].find(f => (f.src||'').includes('ecloud_goods/add'))?.contentDocument ?? document;
      return Boolean(doc.getElementById('Ecloud_goods_goods_name'));
    }, undefined, { timeout: 10000 }).catch(() => {
      throw new Error('未找到商品添加表单字段，请确认已进入「在线商城 → 商品管理 → 添加」。');
    });

    // 填充商品字段（必填 + 自由发挥）。
    const fields = {
      'Ecloud_goods_goods_name': product.title,
      'Ecloud_goods_goods_no': product.goodsNo || '',
      'Ecloud_goods_goods_price': product.price,
      'Ecloud_goods_stock': product.stock,
      'Ecloud_goods_brand': product.brand || '',
      'Ecloud_goods_unit': product.unit || '件',
      'Ecloud_goods_color': product.color || '',
      'Ecloud_goods_size': product.size || '',
      'Ecloud_goods_mark': product.mark || '',
      'Ecloud_goods_attribute_spec': product.attributeSpec || '',
    };
    const fillResult = await fillFields(fields);
    if (fillResult?.ok === false && fillResult.reason === 'no-frame') {
      throw new Error('未找到商品添加表单 iframe，无法填充字段。');
    }

    // 上传产品图：bootstrap-fileupload，先点击区域初始化插件，再 setInputFiles。
    const uploadResult = await page.evaluate((imagePath) => {
      const doc = [...document.querySelectorAll('iframe')].find(f => (f.src||'').includes('ecloud_goods/add'))?.contentDocument ?? document;
      const fileInput = doc.querySelector('input[name="Ecloud_goods[pic_url]"][type="file"]');
      if (!fileInput) return { ok: false, reason: 'no-file-input' };
      // 触发插件初始化点击。
      const area = fileInput.closest('[data-provides="fileupload"]') || fileInput.parentElement;
      area?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return { ok: true };
    }, product.imagePath).catch(() => ({ ok: false, reason: 'upload-click-failed' }));

    if (uploadResult?.ok === false) {
      throw new Error('未找到商品图片上传控件。');
    }
    // 设置文件。
    await page.setInputFiles('iframe input[name="Ecloud_goods[pic_url]"][type="file"]', [product.imagePath]).catch(async () => {
      await page.setInputFiles('input[name="Ecloud_goods[pic_url]"][type="file"]', [product.imagePath]);
    });

    return { state: 'form-ready', title: product.title };
  }

  if (mode === 'save') {
    await checkHuman();
    // 点击保存按钮 ll-submit。
    const clicked = await page.evaluate(() => {
      const doc = [...document.querySelectorAll('iframe')].find(f => (f.src||'').includes('ecloud_goods/add'))?.contentDocument ?? document;
      const btn = doc.getElementById('ll-submit') || [...doc.querySelectorAll('button, input[type=submit], a')].find(e => (e.value || e.innerText || '').trim() === '保存');
      if (!btn) return false;
      btn.click();
      return true;
    }).catch(() => false);
    if (!clicked) throw new Error('未找到保存按钮。');
    // 等待 ajax 提交完成（保存成功后跳转或出现成功提示）。
    await page.waitForTimeout(3000);
    return { state: 'save-triggered' };
  }

  if (mode === 'readback') {
    await checkHuman();
    // 回读商品列表，验证新商品出现。
    await page.goto(origin + listPath, { timeout: 15000 });
    await page.waitForTimeout(2000);
    const result = await page.evaluate((title) => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const match = rows.find((r) => r.innerText.includes(title));
      if (!match) return { found: false };
      const cells = [...match.querySelectorAll('td')].map((c) => c.innerText.trim());
      return { found: true, cells };
    }, product.title).catch(() => ({ found: false }));
    if (!result.found) {
      await task.handOff();
      return { state: 'handoff', reason: '未在商品列表回读到该商品，请人工核对是否保存成功。' };
    }
    await task.handOff();
    return { state: 'listed', evidence: result.cells };
  }

  throw new Error('未知 yxlz 上架模式：' + mode);
}

function ego(input) {
  const code = `${yxlzListingWorkflow.toString()}
const result = await yxlzListingWorkflow(${JSON.stringify(input)});
console.log(${JSON.stringify(signature)} + JSON.stringify(result));`;
  return new Promise((resolve, reject) => {
    const process = execFile(egoExecutable, ['nodejs'], { timeout: 90_000, maxBuffer: 400_000 }, (error, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`.split('\n').find((line) => line.startsWith(signature));
      if (error || !output) return reject(new Error('无法连接 ego(lite) 店铺窗口，或优享丽州上架未完成。'));
      try { resolve(JSON.parse(output.slice(signature.length))); } catch (cause) { reject(cause); }
    });
    process.stdin.on('error', () => {});
    process.stdin.end(code);
  });
}

export async function listToYxlz({ product, args }) {
  return withMerchantBrowser(async () => {
    const session = { space: args.space, pageLabel: args.page, shop: args.shop };
    const input = {
      ...session,
      product,
      origin,
      mode: 'prepare',
    };
    const prepared = await ego(input);
    if (prepared.state !== 'form-ready') throw new Error(prepared.reason || '优享丽州表单未就绪。');
    const saved = await ego({ ...input, mode: 'save' });
    if (saved.state !== 'save-triggered') throw new Error(saved.reason || '保存未触发。');
    const readback = await ego({ ...input, mode: 'readback' });
    return { state: readback.state, evidence: readback.evidence, product: product.title };
  });
}
