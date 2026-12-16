// 开放 API 选项目录。只保留选站与单号 JSON 录入需要的字段。
const keyPattern = /^[A-Za-z0-9_.:/-]{1,128}$/;
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const unsafe = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>氦]/u;
const validKey = key => typeof key === 'string' && keyPattern.test(key);
const validName = name => typeof name === 'string' && !!name.trim() && name.length <= 128 && !unsafe.test(name);
const omitted = value => value == null || value === '';

// 可选字段缺失时允许手动选批次，有冲突或格式不明时不能降级成未关联。
function association(template, batch, field, validate) {
  const values = [template[field],batch[field]].filter(v=>!omitted(v));
  if (!values.every(validate)) return null;
  const distinct = new Set(values.map(v=>v.trim()));
  return distinct.size > 1 ? null : distinct.values().next().value || '';
}

export function parseCatalogue(body) {
  if (!Array.isArray(body?.templates)) return {canCreate:false,stale:true,batches:[]};
  const items = new Map();
  for (const template of body.templates) {
    if (!Array.isArray(template?.credentialTypes) || !template.credentialTypes.includes('AGY_REFRESH_TOKEN') ||
        !Array.isArray(template.batches)) continue;
    const {templateKey,templateRevision} = template;
    if (!validKey(templateKey) || !Number.isSafeInteger(templateRevision) || templateRevision < 1 ||
        !omitted(template.name) && !validName(template.name)) continue;
    for (const batch of template.batches) {
      const batchId = batch?.batchId;
      if (typeof batchId !== 'string' || !uuidPattern.test(batchId) ||
          !omitted(batch.name) && !validName(batch.name) ||
          !omitted(batch.code) && !validName(batch.code)) continue;
      const channelKey = association(template,batch,'channelKey',validKey);
      const channelName = association(template,batch,'channelName',validName);
      const id = JSON.stringify([templateKey,templateRevision,batchId.toLowerCase()]);
      const label = (template.name || templateKey).trim() + ' · ' + (batch.name || batch.code || batchId).trim();
      const item = {templateKey,templateRevision,batchId,label,channelKey,channelName};
      // 同一提交标识不能代表不同站点，出现矛盾时整组剔除。
      const old = items.get(id);
      if (channelKey === null || channelName === null ||
          old !== undefined && (old?.channelKey !== channelKey || old?.channelName !== channelName)) {
        items.set(id,null);
      } else if (!old) items.set(id,item);
    }
  }
  const batches = [...items.values()].filter(Boolean);
  const counts = new Map();
  for (const b of batches) counts.set(b.label,(counts.get(b.label)||0)+1);
  for (const b of batches) {
    if (counts.get(b.label)>1) b.label += ' · ' + b.templateKey + ' v' + b.templateRevision + ' · ' + b.batchId;
  }
  return {
    canCreate:body.quota?.canCreate === true,
    stale:body.catalogueStale !== undefined && body.catalogueStale !== false,
    batches
  };
}

export function canBind(site,batch) {
  if (!batch || typeof batch !== 'object' || Array.isArray(batch) || site?.rt !== true ||
      !validKey(site.key) || !validName(site.name) || batch.label?.includes?.('氦')) return false;
  return (omitted(batch.channelKey) || batch.channelKey === site.key) &&
    (omitted(batch.channelName) || batch.channelName === site.name);
}

export function autoBind(site,batches) {
  if (!Array.isArray(batches)) return null;
  const exact = batches.filter(batch=>canBind(site,batch) && (batch.channelKey || batch.channelName));
  return exact.length === 1 ? exact[0] : null;
}
