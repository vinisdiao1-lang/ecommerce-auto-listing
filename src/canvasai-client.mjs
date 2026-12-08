import { canvasExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const capabilityId = 'quickgen.image.generate';
const oneClickCapabilities = { main: 'main-image-v4.generate', detail: 'custom-batch-new.generate' };
const placements = { main: '1:1', detail: '9:16' };
const defaultVersionFile = join(homedir(), '.agents', 'skills', 'canvasai', 'version.json');

class CanvasError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function persistOnce(path, value) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(`${JSON.stringify(value, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temp, path);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    await unlink(temp);
  }
}

function runCli(cliPath, discovery, args, input) {
  return new Promise((resolve, reject) => {
    const options = discovery ? ['--discovery', discovery, ...args] : args;
    const child = execFile(cliPath, options, { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      try {
        const envelope = JSON.parse(stdout);
        if (typeof envelope?.ok !== 'boolean') throw new Error('missing envelope');
        resolve(envelope);
      } catch {
        const code = error?.code === 'ENOENT' ? 'CLI_NOT_FOUND' : 'CLI_RESPONSE_UNAVAILABLE';
        reject(new CanvasError(code, '无法读取 canvasai CLI 的结构化响应。'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input === undefined ? undefined : JSON.stringify(input));
  });
}

async function command(invoke, args, input) {
  const result = await invoke(args, input);
  if (result?.ok && result.data) return result.data;
  const code = result?.error?.code ?? result?.code ?? 'CLI_RESPONSE_UNAVAILABLE';
  throw new CanvasError(code, `canvasai ${args.slice(0, args[0] === 'jobs' ? 2 : 1).join(' ')} 返回 ${code}。`);
}

async function readableFile(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return false;
  try {
    const file = await open(path, 'r');
    try {
      const stat = await file.stat();
      return stat.isFile() && stat.size > 0;
    } finally {
      await file.close();
    }
  } catch {
    return false;
  }
}

function requestInput(input, placement, model, imageSize, aspectRatio = placements[placement]) {
  const prompt = input[`${placement}Prompt`];
  const count = input[`${placement}Count`] ?? 1;
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new CanvasError('MISSING_PROMPT', `请提供${placement === 'main' ? '主图' : '详情图'}的生成要求。`);
  }
  if (!Array.isArray(input.productImages) || !input.productImages.length ||
      input.productImages.some((path) => typeof path !== 'string' || !isAbsolute(path))) {
    throw new CanvasError('MISSING_PRODUCT_IMAGES', '产品图须提供至少一张，并使用绝对路径。');
  }
  const referenceImages = input.referenceImages === undefined ? [] : input.referenceImages;
  if (!Array.isArray(referenceImages) || referenceImages.some((path) => typeof path !== 'string' || !isAbsolute(path))) {
    throw new CanvasError('INVALID_REFERENCE_IMAGES', '设计参考图须使用绝对路径。');
  }
  const images = [...input.productImages, ...referenceImages];
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new CanvasError('INVALID_IMAGE_COUNT', '生成数量须为正整数。');
  }
  if (input.imageWorkflow === 'one-click-g26') {
    const image = (role) => (path) => ({ type: 'local-file', path, mediaType: 'image', role });
    return {
      model: 'gpt-image-2.6', screenCount: count, aspectRatio, imageSize,
      copywriting: 'blank', modelSetting: 'none', instructions: prompt.trim(),
      productTitle: input.productTitle, productFeature: input.productFeature,
      productImages: input.productImages.map(image('product')),
      ...(referenceImages.length ? { referenceImages: referenceImages.map(image('reference')) } : {}),
    };
  }
  return {
    model: input.model ?? model,
    prompt: prompt.trim(),
    count,
    aspectRatio,
    imageSize,
    media: images.map((path) => ({ type: 'local-file', path, mediaType: 'image', role: 'reference' })),
  };
}

function checkModel(capability, request) {
  const model = capability?.models?.find((option) => option.model === request.input.model);
  if (request.capability !== capabilityId) {
    if (!capability?.available || !capability.modes?.includes(request.mode) || !model?.available) {
      throw new CanvasError('IMAGE_MODEL_UNAVAILABLE', '当前应用未开放一键主图、一键详情页或全能图片 G2.6。');
    }
    // V4 uses its own screen count and image schema. The app validates the complete request.
    return;
  }
  if (!capability?.available || !capability.modes?.includes(request.mode) ||
      !model?.available || !model.modes?.includes('reference')) {
    throw new CanvasError('IMAGE_MODEL_UNAVAILABLE', '当前应用未开放所选图片能力、模型或自动生成模式。');
  }
  const { aspectRatio, imageSize, count, media } = request.input;
  if (!model.aspectRatios?.includes(aspectRatio) || !model.sizes?.includes(imageSize) ||
      !model.counts?.includes(count) || media.length > Math.min(model.maxImages, model.maxReferencesTotal)) {
    throw new CanvasError('MODEL_INPUT_UNSUPPORTED', '主图或详情图的比例、尺寸、数量或参考图数量超出当前模型限制。');
  }
}

function expectedImages({ input }) {
  return input.count ?? input.screenCount;
}

function referenceFiles({ input }) {
  return input.media ?? [...input.productImages, ...(input.referenceImages ?? [])];
}

function checkAuthorization(doctor, scope, count) {
  if (doctor.storageScope !== scope || doctor.status !== 'ready' || !doctor.initialized) {
    throw new CanvasError('CANVAS_NOT_READY', '创作工作台尚未就绪，或当前数据范围与已保存请求不同。');
  }
  if (!doctor.submissionAuthorized) {
    throw new CanvasError('SUBMISSION_NOT_AUTHORIZED', '请在创作工作台设置中开启「授权分析与生成」。');
  }
  const guard = doctor.guardrails;
  if (!guard?.configured) throw new CanvasError('GUARDRAIL_NOT_CONFIGURED', '请在创作工作台设置中配置操作次数。');
  if (guard.paused || guard.pausedAt || guard.status === 'paused') {
    throw new CanvasError('AGENT_SUBMISSIONS_PAUSED', '创作工作台暂停了生成，请在桌面端处理后恢复。');
  }
  if (guard.mode !== 'unlimited' && (!Number.isSafeInteger(guard.remaining) || guard.remaining < count)) {
    throw new CanvasError('BUDGET_EXHAUSTED', '创作工作台剩余次数不足以提交本次图片请求。');
  }
}

async function openPlacement(directory, placement, input, catalog, capability) {
  const prefix = join(directory, placement);
  const files = {
    request: `${prefix}.request.json`,
    started: `${prefix}.started.json`,
    receipt: `${prefix}.receipt.json`,
    response: `${prefix}.submit.json`,
    identity: `${prefix}.job.json`,
  };
  let request = await readJson(files.request);
  if (!request) {
    if (!input) throw new CanvasError('MISSING_CANVAS_INPUT', '生成请求尚未准备，请提供商品参考图及两种图片的生成要求。');
    const requestId = randomUUID();
    const proposed = {
      requestId,
      batchId: requestId,
      storageScope: catalog.storageScope,
      capability: capability?.capability ?? (input.imageWorkflow ? oneClickCapabilities[placement] : capabilityId),
      mode: 'automatic',
      input: requestInput(input, placement, capability?.defaults?.model, capability?.defaults?.imageSize ?? '2K'),
    };
    request = await persistOnce(files.request, proposed) ? proposed : await readJson(files.request);
  }
  if (request.storageScope !== catalog.storageScope) {
    throw new CanvasError('STORAGE_SCOPE_CHANGED', '此生成请求属于另一创作工作台数据范围，请恢复原应用数据后继续。');
  }
  // Jobs created before the default changed must keep their original detail ratio on resume.
  const savedRatio = placement === 'detail' && request.input.aspectRatio === '3:4' ? '3:4' : placements[placement];
  if (input && !isDeepStrictEqual(request.input, requestInput(input, placement, request.input.model, request.input.imageSize, savedRatio))) {
    throw new CanvasError('CANVAS_INPUT_CHANGED', '图片生成输入已更改，请先核对当前任务和原请求。');
  }
  return { files, request };
}

async function findJob(invoke, { files, request }) {
  const saved = await readJson(files.identity);
  if (saved?.jobId) return saved.jobId;
  const response = await readJson(files.response);
  const known = response?.data?.jobId ?? response?.data?.job?.jobId;
  if (known) return known;
  const listed = await command(invoke, ['jobs', 'list', '--input', '-'], {
    storageScope: request.storageScope,
    batchId: request.batchId,
    pageSize: 2,
  });
  if (!Array.isArray(listed.jobs) || listed.nextCursor || listed.jobs.length !== 1) return undefined;
  return listed.jobs[0].capability === request.capability ? listed.jobs[0].jobId : undefined;
}

async function readPlacement(invoke, placement, jobId) {
  const { files, request } = placement;
  await persistOnce(files.identity, { jobId, requestId: request.requestId, storageScope: request.storageScope });
  const data = await command(invoke, ['jobs', 'get', '--input', '-'], { jobId, storageScope: request.storageScope });
  const job = data.job ?? data;
  if (job.jobId !== jobId || job.capability !== request.capability || job.storageScope !== request.storageScope) {
    throw new CanvasError('JOB_ID_MISMATCH', '创作工作台返回的任务身份与本地记录不符。');
  }
  const images = [];
  const items = [...(job.items ?? [])].sort((a, b) => a.screen - b.screen);
  for (const item of items) {
    if (item.abandoned || item.planVersion !== job.planVersion ||
        item.generationStatus !== 'succeeded' || item.deliveryStatus !== 'ready') continue;
    const assets = item.assets?.filter((asset) => asset.mediaType === 'image' && asset.deliveryStatus === 'ready');
    if (assets?.length === 1 && await readableFile(assets[0].localPath)) images.push(assets[0].localPath);
  }
  const { phase, revision, planVersion } = job;
  const result = { jobId, requestId: request.requestId, phase, revision, planVersion, images };
  if (phase === 'settled' && images.length === expectedImages(request) && new Set(images).size === images.length) {
    return { ...result, state: 'complete' };
  }
  if (['settled', 'blocked', 'cancelled', 'review'].includes(phase)) {
    return { ...result, state: 'blocked', reason: job.error?.code ?? `JOB_${phase.toUpperCase()}` };
  }
  return { ...result, state: 'running' };
}

async function started({ files }) {
  return Boolean(await readJson(files.started) || await readJson(files.identity) || await readJson(files.receipt) || await readJson(files.response));
}

async function runPlacement(invoke, placement, execute) {
  const { files, request } = placement;
  let jobId;
  try {
    if (await started(placement)) {
      jobId = await findJob(invoke, placement);
    } else if (!execute) {
      return { requestId: request.requestId, state: 'validated', images: [] };
    } else if (await persistOnce(files.started, { requestId: request.requestId })) {
      // The CLI writes and verifies the private receipt before it sends the saved request.
      // This marker prevents a second invocation even if the CLI dies before writing its receipt.
      const envelope = await invoke(['submit', '--input', files.request, '--receipt', files.receipt, '--output', files.response]);
      jobId = envelope?.data?.jobId ?? envelope?.data?.job?.jobId;
      if (!jobId) jobId = await findJob(invoke, placement);
    } else {
      jobId = await findJob(invoke, placement);
    }
    if (jobId) return await readPlacement(invoke, placement, jobId);
    return { requestId: request.requestId, state: 'blocked', reason: 'SUBMISSION_UNKNOWN', images: [] };
  } catch (error) {
    // A transport failure may have happened after acceptance. The original request and marker remain.
    if (!jobId) jobId = await findJob(invoke, placement).catch(() => undefined);
    if (jobId) {
      const result = await readPlacement(invoke, placement, jobId).catch(() => undefined);
      if (result) return result;
    }
    return { jobId, requestId: request.requestId, state: 'blocked', reason: jobId ? (error.code ?? 'JOB_READ_FAILED') : 'SUBMISSION_UNKNOWN', images: [] };
  }
}

export async function generateImages({ input, runDir, execute = false, discovery, cliPath = canvasExecutable,
  skillVersionPath = process.env.CANVASAI_SKILL_VERSION_FILE || defaultVersionFile, invoke = (args, body) => runCli(cliPath, discovery, args, body) }) {
  if (typeof runDir !== 'string' || !isAbsolute(runDir)) throw new Error('runDir 必须是绝对路径。');
  const directory = join(runDir, 'canvasai');
  const jobs = {};
  try {
    const [skill, version] = await Promise.all([readJson(skillVersionPath), command(invoke, ['version'])]);
    if (!skill?.appVersion || skill.appVersion !== version.appVersion || version.protocolVersion !== 'v1') {
      throw new CanvasError('SKILL_VERSION_MISMATCH', 'canvasai Skill、应用或 CLI 版本不匹配，请按应用设置更新后继续。');
    }
    const doctor = await command(invoke, ['doctor']);
    const catalog = await command(invoke, ['capabilities']);
    if (catalog.protocolVersion !== 'v1' || catalog.schemaVersion !== 2 || catalog.capabilitySchemaVersion !== 2 ||
        catalog.skillContractVersion !== 2 || !catalog.storageScope || doctor.storageScope !== catalog.storageScope) {
      throw new CanvasError('CANVAS_CONTRACT_MISMATCH', '当前创作工作台的接口合同或本地数据范围与此工具不匹配。');
    }
    const getCapability = (id) => catalog.capabilities?.find((item) => item.capability === id);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const requests = {};
    const pending = [];
    for (const name of Object.keys(placements)) {
      const id = input?.imageWorkflow === 'one-click-g26' ? oneClickCapabilities[name] : capabilityId;
      const placement = await openPlacement(directory, name, input, catalog, getCapability(id));
      requests[name] = placement;
      if (await started(placement)) {
        jobs[name] = await runPlacement(invoke, placement, false);
      } else {
        pending.push(name);
      }
    }
    for (const name of pending) {
      const { files, request } = requests[name];
      checkModel(getCapability(request.capability), request);
      if (!(await Promise.all(referenceFiles(request).map(({ path }) => readableFile(path)))).every(Boolean)) {
        throw new CanvasError('PRODUCT_IMAGE_UNREADABLE', '有商品参考图无法读取。');
      }
      await command(invoke, ['validate', '--input', files.request]);
    }
    const allowedToSubmit = execute === true && !Object.values(jobs).some(({ state }) => state === 'blocked');
    if (allowedToSubmit && pending.length) {
      const total = pending.reduce((n, name) => n + expectedImages(requests[name].request), 0);
      checkAuthorization(await command(invoke, ['doctor']), catalog.storageScope, total);
    }
    for (const name of pending) {
      const placement = requests[name];
      const submit = allowedToSubmit && !Object.values(jobs).some(({ state }) => state === 'blocked');
      if (submit) checkAuthorization(await command(invoke, ['doctor']), catalog.storageScope, expectedImages(placement.request));
      jobs[name] = await runPlacement(invoke, placement, submit);
    }
    const states = Object.values(jobs).map(({ state }) => state);
    let state = 'running';
    if (states.includes('blocked')) state = 'blocked';
    else if (states.every((value) => value === 'complete')) state = 'complete';
    else if (states.every((value) => value === 'validated')) state = 'validated';
    return { state, main: jobs.main?.images ?? [], detail: jobs.detail?.images ?? [], jobs,
      reason: Object.values(jobs).find(({ state }) => state === 'blocked')?.reason };
  } catch (error) {
    return { state: 'blocked', main: jobs.main?.images ?? [], detail: jobs.detail?.images ?? [], jobs,
      reason: error instanceof CanvasError ? error.code : 'LOCAL_CANVAS_ERROR',
      detailMessage: error instanceof CanvasError ? error.message : '无法读取或保存本地生成请求。' };
  }
}
