import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { withMerchantBrowser } from './merchant-lock.mjs';

const resultPrefix = 'KTT_INSPECTION_RESULT ';
const origin = 'https://ktt.pinduoduo.com';

export const kttDraftCapabilities = Object.freeze({
  library: {
    path: '/goods/add',
    cover: { label: '商品图片', limit: 9, recommendedPixels: 750, firstIsGroupCover: true },
    description: '商品简介',
    detailImageField: null,
    productCode: { label: '商品编码', maxLength: 30 },
    skuCodeVerified: false,
    price: '价格(元)',
    stock: { label: '商品库存', blankMeansUnlimited: true },
    actions: ['确认', '取消'],
    saveVerified: false,
  },
  group: {
    path: '/groups/create',
    importAction: '从商品库导入',
    previewAction: '保存预览',
    publishAction: '发布',
    savedPreviewReadbackVerified: false,
  },
});

async function inspectInEgo({ space, pageLabel, shop, surface, origin, capability }) {
  const entry = (await listTaskSpaces()).find((item) => item.id === space);
  if (entry?.ownership !== 'agent') {
    return { state: 'manual', reason: 'BROWSER_CONTROL_REQUIRED' };
  }
  const task = await taskSpace(space);
  if (!(await task.tabs()).some((tab) => tab.label === pageLabel)) {
    return { state: 'manual', reason: 'BROWSER_TAB_REQUIRED' };
  }
  const page = task.page(pageLabel);

  function current({ origin, shop }) {
    const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
    const onScreen = (element) => {
      if (!visible(element)) return false;
      const rect = element.getBoundingClientRect();
      return rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
    };
    const leafText = [...document.querySelectorAll('body *')].filter((element) => !element.childElementCount);
    const human = leafText.some((element) => onScreen(element) &&
      /请用本人账号扫码进行手机号授权|请完成安全验证|请输入验证码|滑动滑块|操作频繁|登录状态已失效/.test(element.textContent));
    const login = /(?:^|\/)(?:login|signin)(?:\/|$)/.test(location.pathname);
    const shopFound = leafText.some((element) => visible(element) && element.textContent.trim() === shop);
    const buttonNames = [...document.querySelectorAll('button')].filter(visible).map((button) => button.textContent.trim());
    const path = location.pathname;
    const editable = ['/goods/add', '/mall/goods', '/groups/create'].includes(path);
    return { sameOrigin: location.origin === origin, human: login || human,
      path, shopFound, buttonNames, editable,
      titleField: !!document.querySelector('input[placeholder="请输入商品名称（商品标题组成：商品描述+规格）"]'),
      descriptionField: !!document.querySelector('textarea[placeholder="请输入商品简介"]'),
      productCodeField: !!document.querySelector('input[placeholder="分配给每个商品的唯一编码"]'),
      stockField: !!document.querySelector('input[placeholder="库存不填默认不限"]'),
    };
  }

  const read = () => page.evaluate(current, { origin, shop });
  async function handleVerification(view) {
    if (!view.human || !view.sameOrigin) return false;
    await task.handOff();
    return true;
  }
  const manual = { state: 'manual', reason: 'PLATFORM_VERIFICATION_REQUIRED' };
  let view = await read();
  if (!view.sameOrigin) return { state: 'manual', reason: 'KTT_ORIGIN_REQUIRED' };
  if (await handleVerification(view)) return manual;
  if (view.editable) return { state: 'manual', reason: 'KTT_EDITOR_ALREADY_OPEN' };

  if (view.path !== '/mall') await page.goto(`${origin}/mall`);
  await page.waitForFunction(() => {
    const body = document.body?.innerText ?? '';
    return location.pathname.startsWith('/login') || /店铺信息|请完成安全验证|请用本人账号扫码进行手机号授权/.test(body);
  }, undefined, { timeout: 10_000 }).catch(() => undefined);
  view = await read();
  if (await handleVerification(view)) return manual;
  if (!view.sameOrigin || view.path !== '/mall' || !view.shopFound || !view.buttonNames.includes('扫码进店')) {
    return { state: 'manual', reason: 'KTT_SHOP_NOT_VERIFIED' };
  }

  if (surface === 'group') {
    await page.goto(`${origin}${capability.path}`);
  } else {
    await page.click('css=[role="menuitem"]:has-text("商品库")', { label: '打开快团团商品库' });
    await page.waitForSelector('loc=role:button[name="+手动添加商品"]', { state: 'visible', timeout: 10_000 });
    if ((await read()).path !== '/goods_list') return { state: 'manual', reason: 'KTT_LIBRARY_NOT_VERIFIED' };
    await page.click('loc=role:button[name="+手动添加商品"]', { label: '查看商品库添加表单' });
  }
  await page.waitForFunction(({ path, actor }) => location.pathname !== path ? location.pathname.startsWith('/login') :
    [...document.querySelectorAll('button')].some((button) => button.textContent.trim() === actor && button.getClientRects().length),
  { path: capability.path, actor: surface === 'group' ? capability.previewAction : '确认' }, { timeout: 10_000 }).catch(() => undefined);

  view = await read();
  if (await handleVerification(view)) return { ...manual, shop, path: view.path };
  const actual = surface === 'group' ? [capability.previewAction, capability.publishAction] : capability.actions;
  const expected = view.sameOrigin && view.path === capability.path && actual.every((label) => view.buttonNames.includes(label));
  const fields = surface === 'group' ? view.buttonNames.includes(capability.importAction) :
    view.titleField && view.descriptionField && view.productCodeField && view.stockField;
  if (!expected || !fields) return { state: 'manual', reason: 'KTT_EDITOR_CHANGED' };

  return { state: 'needs_review', reason: 'KTT_SAVE_READBACK_UNVERIFIED', shop, path: view.path, surface, capability };
}

export async function inspectKttDraft({ space = 3, pageLabel = 'p1', shop, surface = 'library',
  egoPath = process.platform === 'win32' ? egoExecutable : process.env.EGO_BROWSER_CLI || join(homedir(), '.local', 'bin', 'ego-browser') } = {}) {
  if (!/^[1-9]\d*$/.test(space) || !Number.isSafeInteger(Number(space)) || !/^p[1-9]\d*$/.test(pageLabel)
      || typeof shop !== 'string' || !shop.trim() || !Object.hasOwn(kttDraftCapabilities, surface)) {
    throw new Error('请提供已授权的 ego(lite) 空间、页签、快团团店铺和待核查页面。');
  }
  const input = { space: Number(space), pageLabel, shop: shop.trim(), surface, origin, capability: kttDraftCapabilities[surface] };
  const script = `${inspectInEgo.toString()}\nconst data = await inspectInEgo(${JSON.stringify(input)});\nconsole.log(${JSON.stringify(resultPrefix)} + JSON.stringify(data));\n`;
  return withMerchantBrowser(() => new Promise((resolve) => {
    const child = execFile(egoPath, ['nodejs'], { timeout: 45_000, maxBuffer: 400_000 }, (error, stdout, stderr) => {
      const line = `${stdout}\n${stderr}`.split('\n').find((item) => item.startsWith(resultPrefix));
      if (error || !line) {
        resolve({ state: 'manual', reason: error?.code === 'ENOENT' ? 'EGO_UNAVAILABLE' : 'KTT_BROWSER_READ_FAILED' });
        return;
      }
      try {
        resolve(JSON.parse(line.slice(resultPrefix.length)));
      } catch {
        resolve({ state: 'manual', reason: 'KTT_BROWSER_READ_FAILED' });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(script);
  }));
}
