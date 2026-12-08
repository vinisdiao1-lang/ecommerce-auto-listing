import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readBatch, readProduct } from './intake.mjs';
import { ListingStore } from './store.mjs';

const dataDir = fileURLToPath(new URL('../.local/', import.meta.url));
const help = `npm run listing -- <命令>

  import <商品目录>
  import-batch <素材根目录>
  show <SPU>
  status
  begin <SPU> <店铺标识>
  pause <SPU> <店铺标识> --reason <原因> [--detail <详情>]
  verify <SPU> <店铺标识> --remote-id <草稿商品ID> --evidence <回读依据>

begin、pause 和 verify 仅写入本地 SQLite。verify 用于记录抖店草稿箱的回读结果。`;

const stageCommandOptions = {
  pause: { reason: { type: 'string' }, detail: { type: 'string' } },
  verify: { 'remote-id': { type: 'string' }, evidence: { type: 'string' } },
};

function output(data) {
  console.log(JSON.stringify(data, null, 2));
}

function summary({ outcome, product }) {
  return {
    outcome,
    spu: product.spu,
    title: product.title,
    skus: product.skus.length,
    mainImages: product.mainImages.length,
    detailImages: product.detailImages.length,
    fingerprint: product.fingerprint,
  };
}

async function registerBatch(store, folder) {
  const { products, failures } = await readBatch(folder);
  const counts = new Map();
  for (const { spu } of products) counts.set(spu, (counts.get(spu) ?? 0) + 1);

  const imported = [];
  for (const product of products) {
    try {
      if (counts.get(product.spu) > 1) {
        throw new Error(`批次内多个目录使用 SPU「${product.spu}」。`);
      }
      imported.push(summary(store.register(product)));
    } catch (error) {
      failures.push({ folder: product.folder, message: error.message });
    }
  }
  output({ imported, failures });
  if (failures.length) process.exitCode = 1;
}

async function begin(store, key) {
  const saved = store.show(key.spu);
  if (!saved) throw new Error(`尚未导入 SPU「${key.spu}」。`);
  const current = await readProduct(saved.product.folder);
  if (current.fingerprint !== saved.product.fingerprint) {
    throw new Error('商品清单或图片已改动。请核对当前素材与现有平台记录。');
  }
  return store.begin({ ...key, fingerprint: current.fingerprint });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || ['help', '--help', '-h'].includes(command)) {
    console.log(help);
    return;
  }

  const expected = { import: 1, 'import-batch': 1, show: 1, status: 0, begin: 2, pause: 2, verify: 2 };
  if (!Object.hasOwn(expected, command)) throw new Error(`未知命令「${command}」。请运行 npm run listing -- help。`);
  const { values, positionals } = parseArgs({
    args,
    options: stageCommandOptions[command] ?? {},
    allowPositionals: true,
  });
  if (positionals.length !== expected[command] || positionals.some((arg) => !arg.trim())) {
    throw new Error(`「${command}」参数有误。请运行 npm run listing -- help。`);
  }

  await mkdir(dataDir, { mode: 0o700, recursive: true });
  const store = new ListingStore(join(dataDir, 'listing.sqlite'));
  try {
    const [arg, scope] = positionals;
    const key = { stage: 'draft', spu: arg, scope };
    switch (command) {
      case 'import':
        output(summary(store.register(await readProduct(arg))));
        break;
      case 'import-batch':
        await registerBatch(store, arg);
        break;
      case 'show': {
        const result = store.show(arg);
        if (!result) throw new Error(`找不到 SPU「${arg}」。`);
        output(result);
        break;
      }
      case 'status':
        output(store.status());
        break;
      case 'begin':
        output(await begin(store, key));
        break;
      case 'pause':
        output(store.pause({ ...key, reason: values.reason, detail: values.detail }));
        break;
      case 'verify':
        output(store.verify({ ...key, remoteId: values['remote-id'], evidence: values.evidence }));
        break;
    }
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
