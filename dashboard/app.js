const platforms = {
  doudian: { name: '抖店', glyph: '抖', mark: 'doudian-mark' },
  ktt: { name: '快团团', glyph: '团', mark: 'ktt-mark' },
  yxlz: { name: '优享丽州', glyph: '州', mark: 'doudian-mark' },
};

const jobStates = {
  'needs-analysis': ['待产品分析', 'pending'],
  handoff: ['待 Codex 处理', 'pending'],
  queued: ['等待 Codex', 'pending'],
  running: ['处理中', 'pending'],
  blocked: ['需处理', 'blocked'],
  'images-ready': ['素材已生成', 'ready'],
  'draft-verified': ['草稿已核验', 'ready'],
  'library-verified': ['商品库已核验', 'ready'],
  failed: ['失败', 'failed'],
};

const form = document.querySelector('#product-form');
const platformSelect = document.querySelector('#platform');
const selectedPlatformState = document.querySelector('#selected-platform-state');
const sourceMedia = document.querySelector('#source-media');
const sourceLimitMessage = document.querySelector('#source-limit-message');
const categorySelect = document.querySelector('#catalog-category');
const templateSelect = document.querySelector('#catalog-template');
const applyTemplateButton = document.querySelector('#apply-template');
const catalogMessage = document.querySelector('#catalog-message');
const catalogDialog = document.querySelector('#catalog-dialog');
const catalogForm = document.querySelector('#catalog-save-form');
const catalogDialogMessage = document.querySelector('#catalog-dialog-message');
const updateTemplateButton = document.querySelector('#update-template');
const identityOption = document.querySelector('#image-identity-option');
const automaticIdentity = document.querySelector('#image-identity');
const specsContainer = document.querySelector('#specs');
const customInfoContainer = document.querySelector('#custom-info');
const customInfoButton = document.querySelector('#add-custom-info');
const preparedMedia = document.querySelector('#prepared-media');
const attachmentContainer = document.querySelector('#attachment-groups');
const attachmentButton = document.querySelector('#add-attachment');
const formMessage = document.querySelector('#form-message');
const handoffButton = document.querySelector('#handoff-button');
const copyDialog = document.querySelector('#copy-dialog');
const groupDialog = document.querySelector('#ktt-group-dialog');
const groupForm = document.querySelector('#ktt-group-form');
const groupMessage = document.querySelector('#ktt-group-message');
const groupSubmit = document.querySelector('#ktt-group-submit');
const groupClose = document.querySelector('#ktt-group-close');
const copyText = document.querySelector('#copy-text');
const copyAnnouncement = document.querySelector('#copy-announcement');
const connectionsList = document.querySelector('#connections-list');
const refreshButton = document.querySelector('#refresh-status');
const jobsBody = document.querySelector('#jobs-body');
const jobsWrap = document.querySelector('#jobs-wrap');
const jobsEmpty = document.querySelector('#jobs-empty');
const jobCount = document.querySelector('#job-count');
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const imageMaxBytes = 10 * 1024 * 1024;
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const jpegSignature = [255, 216, 255];
const pdfSignature = [37, 80, 68, 70, 45];
const defaultAttachments = ['报关单', '质检报告', '老字号认证证书', '赠品资质', '包装标签图'];
const maxUploadCount = 20;
const maxSourceImages = 6;
const maxTaskBytes = 60 * 1024 * 1024;
const attachments = [];
const draft = { fileChecks: 0, pending: false, feedback: null };
let templates = [];
let activeTemplate = null;
let catalogSaving = false;
let status = null;
let statusUnavailable = false;
let jobs = [];
let connectionKey = '';
let jobsKey = '';
let refreshPromise = null;
let groupJob = null;

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

function badge(label, kind) {
  const element = node('span', 'status', label);
  element.dataset.kind = kind;
  return element;
}

function safeLoginUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function updateControls() {
  const connection = status?.platforms?.[platformSelect.value];
  handoffButton.disabled = draft.pending || draft.fileChecks > 0;
  applyTemplateButton.disabled = !templateSelect.value || draft.pending || draft.fileChecks > 0;
  let label = '正在检查连接…';
  if (statusUnavailable) label = '暂时无法读取店铺连接。';
  if (connection?.ready === true) label = platformSelect.value === 'ktt'
    ? '已连接，可以保存到快团团商品库。' : '已连接，可以处理草稿。';
  if (connection?.ready === false) label = connection.reason || '店铺待验证，仍可先登记任务。';
  if (selectedPlatformState.textContent !== label) selectedPlatformState.textContent = label;
  selectedPlatformState.dataset.kind = connection?.ready === false ? 'blocked' : '';
  formMessage.textContent = draft.feedback?.message || '';
  formMessage.dataset.kind = draft.feedback?.kind || '';
}

function addPairRow(container, addButton, names, placeholders, options = {}) {
  const row = node('div', 'spec-row');
  const keyInput = node('input');
  keyInput.type = 'text';
  keyInput.placeholder = placeholders[0];
  keyInput.setAttribute('aria-label', names[0]);
  const valueInput = node('input');
  valueInput.type = 'text';
  valueInput.placeholder = placeholders[1];
  valueInput.setAttribute('aria-label', names[1]);
  if (options.maxLengths) [keyInput.maxLength, valueInput.maxLength] = options.maxLengths;
  if (options.values) [keyInput.value, valueInput.value] = options.values;
  const remove = node('button', 'remove-spec', '×');
  remove.type = 'button';
  remove.title = options.removeLabel;
  remove.setAttribute('aria-label', options.removeLabel);
  remove.addEventListener('click', () => {
    row.remove();
    addButton.disabled = false;
    addButton.focus();
  });
  row.append(keyInput, valueInput, remove);
  container.append(row);
  addButton.disabled = container.childElementCount >= (options.limit ?? Infinity);
  if (options.focus) keyInput.focus();
}

function readPairs(container, label) {
  const pairs = new Map();
  for (const row of container.children) {
    const [name, value] = Array.from(row.querySelectorAll('input'), (input) => input.value.trim());
    if (!name && !value) continue;
    if (!name || !value) throw new Error(`请为每条${label}填写名称和内容，或移除该行。`);
    if (pairs.has(name)) throw new Error(`${label}名称不能重复。`);
    pairs.set(name, value);
  }
  return pairs;
}

function updateAssetMode() {
  const ready = form.elements.assetMode.value === 'ready';
  preparedMedia.hidden = !ready;
  document.querySelector('#ai-product-analysis').hidden = ready;
  stylePicker.group.hidden = ready;
  productPicker.setLabel(ready ? '白底商品图' : '产品图（包含模特图）', ready ? '白底商品图' : '产品图',
    ready ? '选传，可随商品任务存档。' : '同一商品的实拍图、白底图或模特图。');
  updateSourceUsage();
}

async function validateUpload(file, allowPdf = false) {
  const types = allowPdf ? [pngSignature, jpegSignature, pdfSignature] : [pngSignature, jpegSignature];
  const format = allowPdf ? 'PNG、JPEG 或 PDF' : 'PNG 或 JPEG';
  if (!file.size || file.size > imageMaxBytes) throw new Error(`请选择 10 MB 以内的 ${format}文件。`);
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!types.some((signature) => signature.every((byte, index) => header[index] === byte))) {
    throw new Error(`文件格式无效，请选择 ${format}。`);
  }
}

function sourceImageCount() {
  return productPicker.images.length + (stylePicker.group.hidden ? 0 : stylePicker.images.length);
}

function updateSourceUsage() {
  const ready = stylePicker.group.hidden;
  const count = sourceImageCount();
  document.querySelector('#asset-mode-note').textContent = ready
    ? '主图和详情图必传，白底图选传。'
    : `默认主图 1:1，详情图 9:16。产品图与设计参考图合计最多 ${maxSourceImages} 张，已选 ${count} 张。`;
  sourceLimitMessage.textContent = count > maxSourceImages ? '图片已超过 6 张，请移除多余图片。' : '';
  for (const picker of [productPicker, stylePicker]) picker.updateUsage(count);
}

function sourcePicker(title, label, guidance) {
  const group = node('section', 'source-group');
  const header = node('div', 'source-header');
  const heading = node('h3', '', title);
  const counter = node('span', 'source-count');
  const drop = node('label', 'source-drop');
  const add = node('span', 'source-add', '＋');
  const instruction = node('strong');
  const helper = node('span', 'source-help', guidance);
  const previews = node('div', 'source-previews');
  const error = node('p', 'file-error');
  const images = [];
  add.setAttribute('aria-hidden', 'true');
  error.setAttribute('role', 'status');
  group.setAttribute('aria-label', title);
  let imageLabel = label;
  let checking = false;

  function fileInput(label, select, multiple = false) {
    const input = node('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,.png,.jpg,.jpeg';
    input.multiple = multiple;
    input.setAttribute('aria-label', label);
    input.addEventListener('change', () => {
      const selected = Array.from(input.files);
      input.value = '';
      select(selected);
    });
    return input;
  }

  const input = fileInput(`上传${label}`, (files) => void selectImages(files), true);

  function renderPreviews() {
    previews.hidden = !images.length;
    previews.replaceChildren(...images.map(({ file, url }, index) => {
      const tile = node('div', 'source-thumb');
      tile.title = file.name;
      const preview = node('img');
      preview.src = url;
      preview.alt = file.name;
      const replace = fileInput(`替换${imageLabel} ${index + 1}`, (files) => void selectImages(files, index));
      const remove = node('button', 'source-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `移除${imageLabel} ${index + 1}`);
      remove.addEventListener('click', () => {
        if (checking) return;
        URL.revokeObjectURL(url);
        images.splice(index, 1);
        error.textContent = '';
        renderPreviews();
        updateSourceUsage();
        input.focus();
      });
      tile.append(preview, replace, remove);
      return tile;
    }));
  }

  async function selectImages(files, replaceIndex) {
    if (checking || draft.sourceChecking || !files.length || group.hidden) return;
    const replacing = replaceIndex !== undefined;
    const canAdd = () => sourceImageCount() + files.length <= maxSourceImages;
    if (replacing ? files.length !== 1 : !canAdd()) {
      error.textContent = replacing ? '每次只能替换一张图片。' : '产品图和设计参考图合计最多 6 张。';
      return;
    }
    checking = true;
    draft.sourceChecking = true;
    draft.fileChecks++;
    updateSourceUsage();
    updateControls();
    try {
      await Promise.all(files.map((file) => validateUpload(file)));
      if (group.hidden || (!replacing && !canAdd())) return;
      const selected = files.map((file) => ({ file, url: URL.createObjectURL(file) }));
      if (replacing) {
        URL.revokeObjectURL(images[replaceIndex].url);
        images[replaceIndex] = selected[0];
      } else {
        images.push(...selected);
      }
      error.textContent = '';
      feedback('');
      renderPreviews();
    } catch (cause) {
      error.textContent = cause.message;
    } finally {
      checking = false;
      draft.sourceChecking = false;
      draft.fileChecks--;
      updateSourceUsage();
      updateControls();
    }
  }

  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (!input.disabled) drop.classList.add('dragging');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('dragging');
    void selectImages(Array.from(event.dataTransfer.files));
  });
  header.append(heading, counter);
  drop.append(input, add, instruction, helper);
  group.append(header, drop, previews, error);
  sourceMedia.append(group);
  renderPreviews();
  return {
    group, images,
    setLabel(title, label, guidance) {
      imageLabel = label;
      heading.textContent = title;
      group.setAttribute('aria-label', title);
      input.setAttribute('aria-label', `上传${label}`);
      helper.textContent = guidance;
      error.textContent = '';
      renderPreviews();
    },
    updateUsage(total) {
      counter.textContent = `${images.length} 张`;
      const full = total >= maxSourceImages;
      input.disabled = full || Boolean(draft.sourceChecking);
      drop.classList.toggle('full', full);
      instruction.textContent = full ? '已达上传上限' : images.length ? '继续添加或拖入图片' : '选择或拖入图片';
    },
  };
}

function filePicker(label, allowPdf = false) {
  const item = node('div', 'file-group');
  const upload = node('label', 'file-picker');
  const input = node('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = '.png,.jpg,.jpeg' + (allowPdf ? ',.pdf' : '');
  input.setAttribute('aria-label', `上传${label}`);
  const counter = node('span', 'file-count');
  const list = node('ul', 'file-list');
  const note = node('p', 'file-error');
  note.setAttribute('role', 'status');
  const files = [];
  upload.append(input, node('span', 'file-add', '＋'), counter);
  item.append(upload, list, note);

  function render() {
    counter.textContent = `${files.length}/${maxUploadCount}`;
    input.disabled = files.length >= maxUploadCount;
    upload.classList.toggle('full', input.disabled);
    list.replaceChildren(...files.map((file, index) => {
      const row = node('li');
      const name = node('span', 'file-name', file.name);
      name.title = file.name;
      const remove = node('button', 'file-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `移除 ${file.name}`);
      remove.addEventListener('click', () => {
        files.splice(index, 1);
        note.textContent = '';
        render();
        input.focus();
      });
      row.append(name, remove);
      return row;
    }));
  }

  input.addEventListener('change', async () => {
    const selected = Array.from(input.files);
    input.value = '';
    if (files.length + selected.length > maxUploadCount) {
      note.textContent = `最多可上传 ${maxUploadCount} 个文件。`;
      return;
    }
    draft.fileChecks++;
    input.disabled = true;
    updateControls();
    try {
      await Promise.all(selected.map((file) => validateUpload(file, allowPdf)));
      files.push(...selected);
      note.textContent = '';
      feedback('');
    } catch (error) {
      note.textContent = error.message;
    } finally {
      render();
      draft.fileChecks--;
      updateControls();
    }
  });

  render();
  return { item, files, input };
}

function addMediaGroup(label) {
  const picker = filePicker(label);
  picker.item.prepend(node('h3', 'file-group-title', label));
  preparedMedia.append(picker.item);
  return picker;
}

function addAttachment(name = '', { custom = !name, focus = custom } = {}) {
  const picker = filePicker(name || '自定义附件', true);
  const header = node('div', 'attachment-group-head');
  const record = { ...picker, name };
  if (!custom) {
    header.append(node('h4', 'file-group-title', name));
  } else {
    const input = node('input', 'attachment-name');
    input.type = 'text';
    input.value = name;
    input.placeholder = '填写附件类别';
    input.maxLength = 60;
    input.setAttribute('aria-label', '自定义附件类别');
    record.nameInput = input;
    input.addEventListener('input', () => {
      picker.input.setAttribute('aria-label', `上传${input.value.trim() || '自定义附件'}`);
    });
    const remove = node('button', 'remove-spec', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', '移除自定义附件类别');
    remove.addEventListener('click', () => {
      attachments.splice(attachments.indexOf(record), 1);
      picker.item.remove();
      attachmentButton.disabled = false;
      attachmentButton.focus();
    });
    header.append(input, remove);
  }
  picker.item.prepend(header);
  attachmentContainer.append(picker.item);
  attachments.push(record);
  attachmentButton.disabled = attachments.length >= 15;
  if (focus) record.nameInput?.focus();
}

function feedback(message, kind = '') {
  draft.feedback = message ? { message, kind } : null;
  updateControls();
}

function productFields() {
  const title = form.elements.title.value.trim();
  const categoryPath = form.elements.category.value.split(/[>＞]/).map((value) => value.trim());
  const merchantCode = form.elements.merchantCode.value.trim();
  const price = form.elements.price.value.trim();
  const stockText = form.elements.stock.value.trim();
  const stock = Number(stockText);
  if (!title || !merchantCode) throw new Error('请填写商品标题和商家编码。');
  if (categoryPath.some((part) => !part)) throw new Error('请填写完整类目，使用 > 分隔每一级。');
  if (!/^\d+(?:\.\d{1,2})?$/.test(price)) throw new Error('销售价最多保留两位小数。');
  if (!/^\d+$/.test(stockText) || !Number.isSafeInteger(stock)) {
    throw new Error('请输入非负整数库存。');
  }
  const specs = Object.fromEntries(readPairs(specsContainer, '规格'));
  const customInfo = Array.from(readPairs(customInfoContainer, '自定义信息'), ([name, value]) => ({ name, value }));
  return { title, categoryPath, merchantCode, price, stock, specs, customInfo, platform: platformSelect.value, assetMode: form.elements.assetMode.value };
}

function makePayload() {
  const fields = productFields();
  const { assetMode } = fields;
  const ready = assetMode === 'ready';
  const analysis = ready ? null : {
    features: form.elements.aiFeatures.value.trim(),
    scenario: form.elements.aiScenario.value.trim(),
    unknowns: form.elements.aiUnknowns.value.trim(),
  };
  if (analysis && Object.values(analysis).some(Boolean) && (!analysis.features || !analysis.scenario)) {
    throw new Error('请同时填写已核实产品特点和目标人群与使用痛点，或留空交给 Codex 分析。');
  }
  const productImages = productPicker.images.map(({ file }) => file);
  const referenceImages = ready ? [] : stylePicker.images.map(({ file }) => file);
  if (!ready && !productImages.length) throw new Error('请上传至少一张产品图。');
  if (productImages.length + referenceImages.length > maxSourceImages) throw new Error('产品图和设计参考图合计最多 6 张。');
  if (ready && (!mainPicker.files.length || !detailPicker.files.length)) {
    throw new Error('请至少上传一张主图和一张详情图。');
  }
  const groups = attachments.filter(({ files }) => files.length).map(({ name, nameInput, files }) => ({
    name: nameInput?.value.trim() ?? name,
    files: [...files],
  }));
  if (groups.some(({ name }) => !name)) throw new Error('请为已有文件的自定义附件填写类别名称。');
  if (new Set(groups.map(({ name }) => name)).size !== groups.length) throw new Error('附件类别名称不能重复。');

  const main = ready ? [...mainPicker.files] : [];
  const detail = ready ? [...detailPicker.files] : [];
  const allFiles = [...productImages, ...referenceImages, ...main, ...detail, ...groups.flatMap(({ files }) => files)];
  const total = allFiles.reduce((bytes, file) => bytes + file.size, 0);
  if (total > maxTaskBytes) throw new Error('单个任务的文件合计不能超过 60 MB。');
  return {
    values: { ...fields, action: 'handoff', analysis: analysis?.features ? analysis : undefined,
      catalogId: activeTemplate?.id, newImageIdentity: Boolean(activeTemplate && automaticIdentity.checked) },
    productImages, referenceImages, main, detail, groups,
  };
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1]), { once: true });
    reader.addEventListener('error', () => reject(new Error('无法读取已选文件。')), { once: true });
    reader.readAsDataURL(file);
  });
}

async function encodeFile(file) {
  return { name: file.name, base64: await readBase64(file) };
}

async function jsonResponse(response, fallback) {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body?.error === 'string' ? body.error : body?.message;
    throw new Error(typeof message === 'string' ? message : fallback);
  }
  if (!body) throw new Error(fallback);
  return body;
}

function selectOption(value, label = value) {
  const option = node('option', '', label);
  option.value = value;
  return option;
}

function renderCatalog(category = categorySelect.value, templateId = templateSelect.value) {
  const categories = [...new Set(templates.map((item) => item.category))];
  const selected = categories.includes(category) ? category : '';
  categorySelect.replaceChildren(selectOption('', categories.length ? '全部分类' : '暂无分类'), ...categories.map((item) => selectOption(item)));
  categorySelect.value = selected;
  categorySelect.disabled = !categories.length;
  const matching = templates.filter((item) => !selected || item.category === selected);
  templateSelect.replaceChildren(selectOption('', '选择商品模板'),
    ...matching.map((item) => selectOption(item.id, selected ? item.name : `${item.category} · ${item.name}`)));
  templateSelect.value = matching.some((item) => item.id === templateId) ? templateId : '';
  templateSelect.disabled = !matching.length;
  document.querySelector('#catalog-categories').replaceChildren(...categories.map((item) => selectOption(item)));
  updateControls();
}

async function refreshCatalog() {
  try {
    const response = await fetch('/api/catalog', { signal: AbortSignal.timeout(8000) });
    templates = (await jsonResponse(response, '无法读取产品目录。')).templates;
    renderCatalog();
  } catch (error) {
    renderCatalog();
    catalogMessage.textContent = '暂时无法读取产品目录。';
  }
}

function applyTemplate() {
  const template = templates.find(({ id }) => id === templateSelect.value);
  if (!template) return;
  const { fields } = template;
  for (const name of ['title', 'merchantCode', 'price', 'stock']) form.elements[name].value = fields[name];
  form.elements.category.value = fields.categoryPath.join(' > ');
  platformSelect.value = fields.platform;
  form.elements.assetMode.value = fields.assetMode;
  specsContainer.replaceChildren();
  specButton.disabled = false;
  for (const pair of Object.entries(fields.specs)) addSpecRow(false, pair);
  if (!specsContainer.childElementCount) addSpecRow();
  customInfoContainer.replaceChildren();
  customInfoButton.disabled = false;
  for (const { name, value } of fields.customInfo) addCustomInfo(false, [name, value]);
  for (const group of attachments.slice()) {
    if (group.nameInput && !group.files.length) {
      group.item.remove();
      attachments.splice(attachments.indexOf(group), 1);
    }
  }
  for (const name of fields.attachmentCategories ?? []) {
    if (attachments.length >= 15) break;
    if (!attachments.some((group) => (group.nameInput?.value.trim() ?? group.name) === name)) {
      addAttachment(name, { custom: true, focus: false });
    }
  }
  attachmentButton.disabled = attachments.length >= 15;
  activeTemplate = template;
  identityOption.hidden = false;
  automaticIdentity.checked = true;
  catalogMessage.textContent = `已套用 ${template.category} / ${template.name}，可以直接上传或更换商品图。`;
  updateAssetMode();
  feedback('');
}

function openCatalogSave() {
  catalogDialogMessage.textContent = '';
  catalogForm.elements.category.value = activeTemplate?.category || categorySelect.value;
  catalogForm.elements.name.value = activeTemplate?.name || form.elements.title.value.trim().slice(0, 80);
  updateTemplateButton.hidden = !activeTemplate;
  catalogDialog.showModal();
}

async function saveCatalog(event) {
  event.preventDefault();
  if (catalogSaving) return;
  const replacing = event.submitter?.value === 'update' && activeTemplate;
  const buttons = Array.from(catalogForm.querySelectorAll('button[type="submit"]'));
  catalogSaving = true;
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const fields = productFields();
    fields.attachmentCategories = attachments.filter(({ nameInput }) => nameInput)
      .map(({ nameInput }) => nameInput.value.trim()).filter(Boolean);
    const response = await fetch(replacing ? `/api/catalog/${replacing.id}` : '/api/catalog', {
      method: replacing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: catalogForm.elements.category.value, name: catalogForm.elements.name.value, fields }),
      signal: AbortSignal.timeout(8000),
    });
    const { template } = await jsonResponse(response, '无法保存商品模板。');
    templates = [...templates.filter(({ id }) => id !== template.id), template];
    templates.sort((a, b) => a.category.localeCompare(b.category, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN'));
    if (replacing) activeTemplate = template;
    renderCatalog(template.category, template.id);
    catalogDialog.close();
    catalogMessage.textContent = replacing ? `已更新模板 ${template.name}。` : `已保存模板 ${template.name}，点击「套用模板」可开始换图建任务。`;
  } catch (error) {
    catalogDialogMessage.textContent = error.message;
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
    catalogSaving = false;
  }
}

async function submit(event) {
  event.preventDefault();
  if (draft.pending || draft.fileChecks) return;
  const platform = platformSelect.value;

  let submission;
  try {
    submission = makePayload();
  } catch (error) {
    feedback(error.message, 'error');
    return;
  }
  draft.pending = true;
  feedback('正在登记任务…');
  try {
    const { values, productImages, referenceImages, main, detail, groups } = submission;
    const productField = values.assetMode === 'ready' ? 'whiteImages' : 'productImages';
    const payload = {
      ...values,
      [productField]: await Promise.all(productImages.map(encodeFile)),
      referenceImages: await Promise.all(referenceImages.map(encodeFile)),
      mainImages: await Promise.all(main.map(encodeFile)),
      detailImages: await Promise.all(detail.map(encodeFile)),
      attachments: await Promise.all(groups.map(async ({ name, files }) => ({
        name, files: await Promise.all(files.map(encodeFile)),
      }))),
    };
    const response = await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    const result = await jsonResponse(response, '创建任务失败。');
    const job = result.job ?? result;
    if (!job.id) throw new Error('任务响应缺少编号，请刷新状态确认是否已提交。');
    jobs = [job, ...jobs.filter(({ id }) => id !== job.id)];
    renderJobs();
    feedback(values.newImageIdentity
      ? `${platforms[platform].name}任务已登记，商家编码为 ${job.merchantCode}。可以直接更换下一件商品的图片。`
      : `${platforms[platform].name}任务已登记，可在最近任务复制交接。`, 'success');
    void refreshStatus();
  } catch (error) {
    const message = error.name === 'TimeoutError' ? '提交响应超时，请刷新任务确认结果。' : error.message;
    feedback(message, 'error');
  } finally {
    draft.pending = false;
    updateControls();
  }
}

function renderConnections() {
  const values = Object.entries(platforms).map(([id, platform]) => [id, platform, status?.platforms?.[id]]);
  const key = JSON.stringify([values, statusUnavailable]);
  if (key === connectionKey) return;
  connectionKey = key;
  connectionsList.replaceChildren();
  for (const [id, platform, connection] of values) {
    const item = node('div', 'connection');
    const head = node('div', 'connection-head');
    const name = node('div', 'connection-platform');
    const mark = node('span', 'shop-mark ' + platform.mark, platform.glyph);
    mark.setAttribute('aria-hidden', 'true');
    name.append(mark, document.createTextNode(platform.name));
    let state = badge(statusUnavailable ? '服务离线' : '检查中', 'pending');
    if (connection?.ready === true) state = badge('已连接', 'ready');
    if (connection?.ready === false) state = badge('待处理', 'blocked');
    head.append(name, state);
    item.append(head);
    if (typeof connection?.reason === 'string' && connection.reason) {
      item.append(node('p', '', connection.reason));
    }
    const login = id === 'ktt' && connection?.ready === false && safeLoginUrl(connection.loginUrl);
    if (login) {
      const link = node('a', 'text-button', '前往快团团登录');
      link.href = login;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      item.append(link);
    }
    connectionsList.append(item);
  }
}

function assetPreviews(job) {
  const previews = node('div', 'asset-previews');
  if (!Array.isArray(job.assets) || !job.id) return previews;
  const prefix = '/api/jobs/' + encodeURIComponent(job.id) + '/assets/';
  const roles = { main: '主图', detail: '详情图' };
  for (const asset of job.assets) {
    if (typeof asset?.url !== 'string' || !asset.url.startsWith(prefix)
      || !/^\d+$/.test(asset.url.slice(prefix.length)) || !Object.hasOwn(roles, asset.role)) continue;
    const label = asset.label || roles[asset.role];
    const link = node('a', 'asset-preview');
    link.title = asset.name || label;
    link.href = asset.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const image = node('img');
    image.src = asset.url;
    image.alt = label;
    image.loading = 'lazy';
    image.decoding = 'async';
    link.append(image, node('span', '', label));
    previews.append(link);
  }
  return previews;
}

function taskFileLink(job, file) {
  const base = `/api/jobs/${encodeURIComponent(job.id)}/`;
  if (typeof file?.url !== 'string' || !file.url.startsWith(base)
    || !/^(white(?:\/\d+)?|references\/\d+|attachments\/\d+\/\d+)$/.test(file.url.slice(base.length))) return null;
  const link = node('a', '', file.name);
  link.href = file.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function taskExtraInfo(job, open) {
  const groups = [
    { name: job.productImages ? '产品图' : '白底图', files: job.productImages ?? job.whiteImages ?? (job.white ? [job.white] : []) },
    { name: '设计参考图', files: job.referenceImages ?? [] },
    ...(job.attachments ?? []),
  ];
  if (!job.customInfo?.length && !groups.some(({ files }) => files.length)) return null;
  const disclosure = node('details', 'task-extra');
  disclosure.dataset.jobFiles = job.id;
  disclosure.open = open;
  disclosure.append(node('summary', '', '查看附加资料'));
  const info = node('dl');
  for (const { name, value } of job.customInfo ?? []) {
    info.append(node('dt', '', name), node('dd', '', value));
  }
  for (const { name, files } of groups) {
    const links = node('dd', 'task-files');
    for (const file of files) {
      const link = taskFileLink(job, file);
      if (link) links.append(link);
    }
    if (links.childElementCount) info.append(node('dt', '', name), links);
  }
  disclosure.append(info);
  return disclosure;
}

async function copyJob(job, button) {
  const platform = platforms[job.platform]?.name || job.platform;
  const summary = '请处理本地商品工作台任务 ' + job.id + '（' + platform + '｜' + job.title
    + '）。' + (job.state === 'needs-analysis' ? '先查看任务里的产品图，区分可见特点、已确认资料和待核实信息，分析目标人群及痛点，用 task-analyze 回填后再出图。' : '按任务中的素材与规格处理。')
    + '正式发布前等我单独授权。';
  try {
    await navigator.clipboard.writeText(summary);
    copyAnnouncement.textContent = '已复制任务交接摘要';
    button.textContent = '已复制';
    setTimeout(() => { button.textContent = '复制给 Codex'; }, 1800);
  } catch {
    copyText.value = summary;
    copyDialog.showModal();
    copyText.select();
  }
}

function openGroup(job) {
  groupJob = job;
  document.querySelector('#ktt-group-product').textContent = job.title;
  groupForm.elements.title.value = job.group?.title ?? job.title;
  groupForm.elements.features.value = job.analysis?.features ?? '';
  groupForm.elements.scenario.value = job.analysis?.scenario ?? '';
  for (const field of ['opening', 'recommendation', 'tips']) groupForm.elements[field].value = '';
  groupMessage.textContent = '';
  groupSubmit.disabled = false;
  groupClose.disabled = false;
  groupDialog.showModal();
}

async function submitGroup(event) {
  event.preventDefault();
  if (!groupJob || groupSubmit.disabled) return;
  groupSubmit.disabled = true;
  groupClose.disabled = true;
  groupMessage.dataset.kind = '';
  groupMessage.textContent = '正在进入快团团、上传图片并核对图文…';
  try {
    const response = await fetch(`/api/jobs/${encodeURIComponent(groupJob.id)}/ktt-group`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: groupForm.elements.title.value.trim(),
        opening: groupForm.elements.opening.value.trim(),
        recommendation: groupForm.elements.recommendation.value.trim(),
        tips: groupForm.elements.tips.value.trim(),
        savePreview: Boolean(groupForm.elements.savePreview?.checked),
        analysis: { features: groupForm.elements.features.value.trim(), scenario: groupForm.elements.scenario.value.trim() },
      }),
      signal: AbortSignal.timeout(210000),
    });
    const { group } = await jsonResponse(response, '团购图文填写失败。');
    if (!['group-editor-ready', 'group-preview-verified'].includes(group?.state)) {
      throw new Error(group?.detail ?? '请核对快团团浏览器状态。');
    }
    groupMessage.dataset.kind = 'success';
    groupMessage.textContent = group.state === 'group-preview-verified'
      ? `已完成「保存预览」并回读为预览中（含 ${group.images} 张图），未正式发布。`
      : `活动标题、正文和 ${group.images} 张图已填好。请切到 ego(lite) 查看编辑页。`;
    void refreshStatus();
  } catch (error) {
    groupMessage.dataset.kind = 'error';
    groupMessage.textContent = error.name === 'TimeoutError' ? '请求超时，请先检查快团团编辑页。' : error.message;
    groupSubmit.disabled = false;
  } finally {
    groupClose.disabled = false;
  }
}

function renderJobs() {
  const key = JSON.stringify([jobs, statusUnavailable, Boolean(status)]);
  if (key === jobsKey) return;
  jobsKey = key;
  const openDetails = new Set(Array.from(jobsBody.querySelectorAll('[data-job-files][open]'), (item) => item.dataset.jobFiles));
  jobsBody.replaceChildren();
  jobsWrap.hidden = !jobs.length;
  jobsEmpty.hidden = Boolean(jobs.length);
  jobCount.textContent = jobs.length ? jobs.length + ' 条' : '';
  jobsEmpty.textContent = statusUnavailable
    ? '任务暂时无法读取。'
    : status
      ? '暂无任务。登记商品后，可在这里查看处理进度。'
      : '正在读取任务…';
  for (const job of jobs) {
    const row = node('tr');
    const product = node('td');
    product.append(node('span', 'job-title', job.title || '商品'), node('span', 'job-detail', job.merchantCode || ''));
    if (job.catalog) product.append(node('span', 'job-detail', `${job.catalog.category} / ${job.catalog.name}`));
    const platform = node('td');
    const platformBadge = badge(platforms[job.platform]?.name || job.platform || '—', job.platform);
    platformBadge.classList.add('job-platform');
    platform.append(platformBadge);
    const state = node('td');
    const [label, kind] = jobStates[job.state] || ['待更新', 'pending'];
    state.append(badge(label, kind));
    const details = node('td', 'job-message', job.message || '—');
    if (job.assetMode === 'ready') details.append(node('span', 'job-detail', '使用现成素材'));
    if (job.remoteId) details.append(node('span', 'job-detail',
      (job.platform === 'ktt' ? '商品库编号 ' : '草稿编号 ') + job.remoteId));
    const previews = assetPreviews(job);
    if (previews.childElementCount) details.append(previews);
    const extra = taskExtraInfo(job, openDetails.has(job.id));
    if (extra) details.append(extra);
    const date = new Date(job.createdAt);
    const time = node('td', '', Number.isNaN(date.valueOf()) ? '—' : dateFormat.format(date));
    const handoff = node('td');
    if (job.platform === 'ktt' && job.state === 'library-verified' && job.assets?.length) {
      const edit = node('button', 'text-button copy-task', '编辑团购图文');
      edit.type = 'button';
      edit.addEventListener('click', () => openGroup(job));
      handoff.append(edit, node('br'));
    }
    if (job.id) {
      const copy = node('button', 'text-button copy-task', '复制给 Codex');
      copy.type = 'button';
      copy.title = '复制任务 ' + job.id + ' 的交接摘要';
      copy.addEventListener('click', () => void copyJob(job, copy));
      handoff.append(copy);
    }
    row.append(product, platform, state, details, time, handoff);
    jobsBody.append(row);
  }
}

function refreshStatus() {
  if (refreshPromise) return refreshPromise;
  refreshButton.disabled = true;
  refreshPromise = (async () => {
    try {
      const response = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const body = await jsonResponse(response, '无法读取任务状态。');
      if (!body.platforms || !Array.isArray(body.jobs)) throw new Error('状态响应不完整。');
      status = body;
      statusUnavailable = false;
      jobs = body.jobs;
    } catch {
      statusUnavailable = true;
      status = null;
    } finally {
      renderConnections();
      renderJobs();
      updateControls();
      refreshButton.disabled = false;
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

platformSelect.addEventListener('change', updateControls);
const specButton = document.querySelector('#add-spec');
const addSpecRow = (focus = false, values) => addPairRow(specsContainer, specButton, ['规格名称', '规格值'], ['如 颜色', '如 黑色'],
  { removeLabel: '移除这条规格', focus, values });
specButton.addEventListener('click', () => addSpecRow(true));
const addCustomInfo = (focus = false, values) => addPairRow(customInfoContainer, customInfoButton,
  ['信息名称', '信息内容'], ['如 材质', '如 纯棉'],
  { maxLengths: [60, 1000], limit: 20, removeLabel: '移除这条自定义信息', focus, values });
customInfoButton.addEventListener('click', () => addCustomInfo(true));
attachmentButton.addEventListener('click', () => addAttachment());
for (const name of defaultAttachments) addAttachment(name);
const mainPicker = addMediaGroup('商品主图');
const detailPicker = addMediaGroup('商品详情图');
const productPicker = sourcePicker('产品图（包含模特图）', '产品图', '同一商品的实拍图、白底图或模特图。');
const stylePicker = sourcePicker('参考图（设计风格参考）', '设计参考图', '选传，作为风格、配色和版式参考。');
for (const radio of form.elements.assetMode) radio.addEventListener('change', updateAssetMode);
categorySelect.addEventListener('change', () => renderCatalog());
templateSelect.addEventListener('change', updateControls);
applyTemplateButton.addEventListener('click', applyTemplate);
document.querySelector('#open-save-template').addEventListener('click', openCatalogSave);
document.querySelector('#cancel-save-template').addEventListener('click', () => catalogDialog.close());
catalogForm.addEventListener('submit', saveCatalog);
refreshButton.addEventListener('click', () => void refreshStatus());
form.addEventListener('submit', submit);
groupForm.addEventListener('submit', submitGroup);
groupClose.addEventListener('click', () => groupDialog.close());
groupDialog.addEventListener('cancel', (event) => {
  if (groupClose.disabled) event.preventDefault();
});

addSpecRow();
updateAssetMode();
renderConnections();
updateControls();
void refreshStatus();
void refreshCatalog();
setInterval(() => {
  if (!document.hidden) void refreshStatus();
}, 4000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refreshStatus();
});
