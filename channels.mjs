// 只保留缺口和可录入条件。options 还包含格式示例，不能整包写入扩展存储。
export const HOME = 'https://agy.bykey.ai';
export const OPTIONS = HOME + '/api/intake/options';

function count(n) {
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// 只看站点公布的单号格式示例的顶层字段。不能从“支持 JSON”推断一定支持 RT。
function isRtFormat(example) {
  if (typeof example === 'string') {
    try { example = JSON.parse(example); } catch { return false; }
  }
  if (!example || typeof example !== 'object' || Array.isArray(example)) return false;
  return Object.hasOwn(example, 'refresh_token') &&
    !['auth_method','id_token_email','token','auth_json'].some(k => Object.hasOwn(example,k));
}

export function parseChannels(payload) {
  if (payload?.product !== 'antigravity' || !Array.isArray(payload.channels) ||
      (!payload.channels.length && payload.allExcluded !== true) || payload.channels.length > 200) {
    throw new Error('format');
  }
  const seen = new Set();
  // 直接解析未经过 readOptions 的数据时同样先排除氦，不读取它的缺口或示例。
  const included = payload.channels.filter(c => typeof c?.channelName !== 'string' || !c.channelName.includes('氦'));
  return included.map(channel => {
    const key = channel?.channelKey;
    const name = channel?.channelName;
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,128}$/.test(key) ||
        seen.has(key) || typeof name !== 'string' || !name.trim() || name.length > 80 ||
        /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name)) {
      throw new Error('format');
    }
    seen.add(key);
    const gap = count(channel.gap);
    const remaining = count(channel.inflight?.remaining);
    const capacity = channel.inflight === undefined || remaining > 0;
    const open = channel.accepting === true && channel.canCreate === true && gap > 0 && capacity;
    const json = Array.isArray(channel.methods) && channel.methods.includes('json');
    const rt = json && isRtFormat(channel.formatGuide?.singleJsonExample);
    return { key, name: name.trim(), gap, remaining, open, json, rt };
  });
}

// 下面的函数也会由 Chrome 序列化到工作台标签的隔离环境执行。
// 禁止依赖模块变量、页面脚本、用户的输入或网页提供的 URL。
export async function readOptions(inTab, signal) {
  const origin = 'https://agy.bykey.ai';
  if (inTab && (location.origin !== origin || location.pathname !== '/' || window.top !== window)) {
    return {error:'tab'};
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) return {error:'aborted'};
  signal?.addEventListener('abort', cancel, {once:true});
  const timer = setTimeout(cancel, 10000);
  let status = 0;
  try {
    const res = await fetch(origin + '/api/intake/options', {
      method:'GET', credentials:inTab ? 'same-origin' : 'include', redirect:'manual',
      mode:inTab ? 'same-origin' : 'cors', cache:'no-store',
      referrerPolicy:inTab ? 'strict-origin' : 'no-referrer',
      headers:{Accept:'application/json'}, signal:controller.signal
    });
    status = res.status;
    if (res.type === 'opaqueredirect' || status === 401) return {error:'login', status};
    if (!res.ok) {
      const header = res.headers.get('Retry-After');
      const ms = !header ? 0 : /^\d+$/.test(header) ? Number(header)*1000 : Date.parse(header)-Date.now();
      const delay = Number.isFinite(ms) ? Math.max(0,ms) : 0;
      if (status === 429) return {error:'limit', status, delay:delay || 60000};
      return {error:status === 403 ? 'denied' : 'http', status, delay};
    }
    const type = res.headers.get('content-type') || '';
    if (/text\/html/i.test(type)) return {error:'html',status};
    if (!/\bjson\b/i.test(type)) return {error:'format',status};
    const body = await res.json();
    if (!Array.isArray(body?.channels) || !body.channels.length || body.channels.length > 200) return {error:'format',status};
    // 此函数要独立注入页面。接口一次返回全量站点，在读取其余字段之前跳过氦。
    const included = body.channels.filter(c => typeof c?.channelName !== 'string' || !c.channelName.includes('氦'));
    // 只保留站点列表所需字段。单号示例只返回字段名，不返回值。
    const channels = included.map(c => {
      let sample = c?.formatGuide?.singleJsonExample;
      if (typeof sample === 'string') {
        try { sample = JSON.parse(sample); } catch { sample = null; }
      }
      const shape = {};
      if (sample && typeof sample === 'object' && !Array.isArray(sample)) {
        for (const k of ['refresh_token','auth_method','id_token_email','token','auth_json']) {
          if (Object.hasOwn(sample,k)) shape[k] = null;
        }
      }
      return {
        channelKey:c?.channelKey, channelName:c?.channelName, gap:c?.gap,
        accepting:c?.accepting === true, canCreate:c?.canCreate === true,
        ...(c?.inflight === undefined ? {} : {inflight:{remaining:c?.inflight?.remaining}}),
        methods:Array.isArray(c?.methods) && c.methods.includes('json') ? ['json'] : [],
        formatGuide:{singleJsonExample:shape}
      };
    });
    return {status,payload:{product:body.product,channels,...(!channels.length ? {allExcluded:true} : {})}};
  } catch (err) {
    const error = signal?.aborted ? 'aborted' : controller.signal.aborted || err?.name === 'TimeoutError' ? 'timeout' :
      err?.name === 'SyntaxError' ? 'json' : 'network';
    return {error,status};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}

// 被冻结的标签可能不会完成 executeScript，后台独立限制等待时间。
export function bounded(task, signal, ms) {
  return new Promise((resolve,reject) => {
    const stop = () => { cleanup(); reject(new Error('aborted')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('tabTimeout')); }, ms);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort',stop); };
    task.then(value=>{cleanup();resolve(value);},err=>{cleanup();reject(err);});
    if (signal?.aborted) { stop(); return; }
    signal?.addEventListener('abort',stop,{once:true});
  });
}

async function workbench(signal) {
  const tabs = await bounded(chrome.tabs.query({url:HOME+'/*'}), signal, 2000);
  if (signal?.aborted) throw new Error('aborted');
  const eligible = tabs.filter(tab => {
    if (!Number.isInteger(tab.id) || tab.discarded || tab.frozen || tab.status !== 'complete') return false;
    try {
      const url = new URL(tab.url);
      return url.origin === HOME && url.pathname === '/';
    } catch { return false; }
  });
  const tab = eligible.find(t=>t.active) || eligible[0];
  if (!tab) return {error:'noTab'};
  const [response] = await bounded(chrome.scripting.executeScript({
    target:{tabId:tab.id}, world:'ISOLATED', func:readOptions, args:[true]
  }),signal,11500);
  return response?.result || {error:'tab'};
}

export async function getChannels(signal) {
  const connection = {source:'tab',status:0};
  const fail = (code,delay=0) => Object.assign(new Error(code), {connection,delay});
  if (signal?.aborted) throw fail('aborted');
  let result;
  try {
    result = await workbench(signal);
  } catch (err) {
    if (signal?.aborted) throw fail('aborted');
    result = {error:err.message === 'tabTimeout' ? 'timeout' : 'tab'};
  }
  // 仅在缺少可用标签、注入失败或没有收到站点响应时回退。服务端拒绝、限流和超时均不重发。
  if (['tab','noTab','network'].includes(result.error) && !result.status) {
    connection.source = 'background';
    connection.reason = result.error;
    if (chrome.permissions?.contains && !await chrome.permissions.contains({origins:[HOME+'/*']})) {
      throw fail('permission');
    }
    result = await readOptions(false,signal);
  }
  if (signal?.aborted) throw fail('aborted');
  connection.status = result.status || 0;
  if (result.error) throw fail(result.error,result.delay);
  try { return {channels:parseChannels(result.payload),connection}; }
  catch { throw fail('format'); }
}
