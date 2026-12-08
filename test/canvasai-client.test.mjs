import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateImages } from '../src/canvasai-client.mjs';

test('validates reference-image jobs and never resubmits an unknown paid request', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'listing-canvasai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const photo = join(dir, 'source.png');
  const skillVersionPath = join(dir, 'version.json');
  await writeFile(photo, 'test reference');
  await writeFile(skillVersionPath, JSON.stringify({ appVersion: 'fixture' }));
  const scope = 'fixture-scope';
  const capability = 'quickgen.image.generate';
  const catalog = {
    protocolVersion: 'v1',
    schemaVersion: 2,
    capabilitySchemaVersion: 2,
    skillContractVersion: 2,
    storageScope: scope,
    capabilities: [{
      capability,
      available: true,
      modes: ['automatic', 'review'],
      defaults: { model: 'fixture-model', imageSize: '2K' },
      models: [{
        model: 'fixture-model',
        available: true,
        modes: ['text', 'reference'],
        aspectRatios: ['1:1', '9:16'],
        sizes: ['2K'],
        counts: [1],
        maxImages: 6,
        maxReferencesTotal: 6,
      }],
    }],
  };
  let submissions = 0;
  const validatedRatios = new Set();
  const ok = (data) => ({ ok: true, data });
  async function invoke(args) {
    switch (args[0]) {
      case 'version':
        return ok({ protocolVersion: 'v1', appVersion: 'fixture' });
      case 'doctor':
        return ok({ storageScope: scope, status: 'ready', initialized: true, submissionAuthorized: true,
          guardrails: { configured: true, mode: 'unlimited' } });
      case 'capabilities':
        return ok(catalog);
      case 'validate': {
        const request = JSON.parse(await readFile(args[2], 'utf8'));
        validatedRatios.add(request.input.aspectRatio);
        return ok({ valid: true });
      }
      case 'submit':
        submissions++;
        throw new Error('simulated lost response');
      case 'jobs':
        assert.equal(args[1], 'list');
        return ok({ jobs: [] });
      default:
        assert.fail(`Unexpected call ${args.join(' ')}`);
    }
  }
  const options = {
    input: { productImages: [photo], mainPrompt: '主图', detailPrompt: '详情图' },
    runDir: dir,
    skillVersionPath,
    invoke,
  };
  const plan = await generateImages(options);
  assert.equal(plan.state, 'validated');
  assert.deepEqual([...validatedRatios].sort(), ['1:1', '9:16']);
  for (let run = 0; run < 2; run++) {
    const result = await generateImages({ ...options, execute: true });
    assert.equal(result.reason, 'SUBMISSION_UNKNOWN');
    assert.equal(result.jobs.main.requestId, plan.jobs.main.requestId);
  }
  assert.equal(submissions, 1);
});

test('uses the paired G2.6 capabilities and recovers both screen deliveries', async (t) => {
  const runDir = await mkdtemp(join(tmpdir(), 'listing-v4-'));
  t.after(() => rm(runDir, { recursive: true, force: true }));
  const product = join(runDir, 'product.jpg');
  const style = join(runDir, 'style.jpg');
  const skillVersionPath = join(runDir, 'version.json');
  await Promise.all([writeFile(product, 'product'), writeFile(style, 'style'),
    writeFile(skillVersionPath, JSON.stringify({ appVersion: 'fixture' }))]);
  const storageScope = 'v4-fixture';
  const ids = ['main-image-v4.generate', 'custom-batch-new.generate'];
  const requests = new Map();
  const ok = (data) => ({ ok: true, data });
  const invoke = async ([command, subcommand, argument], body) => {
    if (command === 'version') return ok({ protocolVersion: 'v1', appVersion: 'fixture' });
    if (command === 'doctor') return ok({ status: 'ready', initialized: true, submissionAuthorized: true, storageScope,
      guardrails: { configured: true, mode: 'limited', remaining: 2 } });
    if (command === 'capabilities') return ok({
      protocolVersion: 'v1', schemaVersion: 2, capabilitySchemaVersion: 2, skillContractVersion: 2, storageScope,
      capabilities: ids.map((capability) => ({ capability, available: true, modes: ['automatic'],
        models: [{ model: 'gpt-image-2.6', available: true }] })),
    });
    if (command === 'validate' || command === 'submit') {
      const request = JSON.parse(await readFile(argument, 'utf8'));
      const { capability, input } = request;
      assert.ok(ids.includes(capability));
      assert.equal(input.screenCount, 1);
      assert.equal(input.model, 'gpt-image-2.6');
      assert.equal(input.aspectRatio, capability === ids[0] ? '1:1' : '9:16');
      assert.equal(input.productImages[0].role, 'product');
      assert.equal(input.referenceImages[0].role, 'reference');
      if (command === 'validate') return ok({ valid: true });
      assert.ok(!requests.has(capability));
      requests.set(capability, request);
      return ok({ jobId: capability });
    }
    if (command === 'jobs' && subcommand === 'get') {
      const id = body.jobId;
      assert.ok(requests.has(id));
      return ok({ jobId: id, capability: id, storageScope, phase: 'settled', planVersion: 1, items: [{
        screen: 1, planVersion: 1, generationStatus: 'succeeded', deliveryStatus: 'ready',
        assets: [{ mediaType: 'image', deliveryStatus: 'ready', localPath: id === ids[0] ? product : style }],
      }] });
    }
    assert.fail(command);
  };
  const options = { runDir, skillVersionPath, invoke,
    input: { imageWorkflow: 'one-click-g26', productTitle: '测试商品', productFeature: '可核实花纹',
      mainPrompt: '主图', detailPrompt: '详情图', productImages: [product], referenceImages: [style] } };
  assert.equal((await generateImages(options)).state, 'validated');
  assert.equal(requests.size, 0);
  const first = await generateImages({ ...options, execute: true });
  assert.equal(first.state, 'complete');
  assert.deepEqual(first.main, [product]);
  assert.deepEqual(first.detail, [style]);
  assert.deepEqual(await generateImages({ ...options, execute: true }), first);

  // Simulate a detail request saved and submitted under the previous default.
  const oldDetail = requests.get(ids[1]);
  oldDetail.input.aspectRatio = '3:4';
  const oldDetailPath = join(runDir, 'canvasai', 'detail.request.json');
  await writeFile(oldDetailPath, JSON.stringify(oldDetail));
  assert.deepEqual(await generateImages({ ...options, execute: true }), first);
  assert.equal(JSON.parse(await readFile(oldDetailPath, 'utf8')).input.aspectRatio, '3:4');
  assert.equal(requests.size, 2);
});
