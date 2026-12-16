import { parseCatalogue } from './catalogue.mjs';

// 只允许官方单号流程。页面、接口响应和账号 JSON 均不能指定请求目标。
const base = 'https://agy.bykey.ai/open/v1';
const bearer = value => typeof value === 'string' && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
const jobKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const uuid = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function retryAfter(header) {
  const text = header?.trim() || '';
  const delay = /^\d+$/.test(text) ? Number(text)*1000 : Date.parse(text)-Date.now();
  return Number.isSafeInteger(delay) && delay > 0 ? delay : 60000;
}

// 仅保留已知操作和固定原因。绝不回显响应、令牌、任务编号或验证链接。
async function denied(path,response) {
  const stage = path==='/auth/token'?'Auth':path==='/intake/options'?'Options':
    path==='/intake/jobs'?'Create':'Status';
  const type=response.headers.get('Content-Type')||'';
  let kind='Other';
  if (response.headers.get('cf-mitigated')==='challenge') kind='Challenge';
  else if (/text\/html|application\/xhtml/i.test(type)) kind='Page';
  else if (/\bjson\b/i.test(type)) {
    kind='Json';
    try {
      const data=await response.json();
      const code=typeof data?.error==='string' ? data.error.trim().toLowerCase() : '';
      const message=typeof data?.message==='string' ? data.message.slice(0,240) : '';
      if (/^(?:origin_(?:forbidden|denied|not_allowed)|(?:invalid|forbidden|disallowed)_origin|csrf_(?:failed|forbidden|invalid|mismatch))$/.test(code) ||
          /invalid origin|origin (?:is )?not allowed|跨域请求被拒绝|请求来源不允许|非法请求来源|来源校验失败/i.test(message)) kind='Origin';
      else if (/^(?:open_?api_disabled|api_disabled|api_not_enabled|open_?api_not_enabled)$/.test(code) ||
          /(?:开放接口|开放\s*API).{0,8}(?:未开通|已禁用|未启用)/i.test(message)) kind='Disabled';
      else if (/^(?:insufficient_scope|insufficient_permissions?|permission_denied|open_?api_forbidden)$/.test(code) ||
          /权限不足|无权使用|没有访问权限|insufficient permission/i.test(message)) kind='Permission';
      else if (stage==='Auth' && (/^(?:invalid_credentials|invalid_password|bad_credentials)$/.test(code) ||
          /用户名或密码错误|账号或密码错误|invalid credentials/i.test(message))) kind='Credentials';
      else if (/^(?:login_cooldown|too_many_attempts|account_locked)$/.test(code)) kind='Locked';
    } catch {kind='Other';}
  }
  return Object.assign(new Error('apiDenied'),{stage,kind});
}

async function transfer(path, options,checkOnly=false) {
  let response;
  try { response = await fetch(base+path,options); }
  catch { throw new Error('apiNetwork'); }
  const {status} = response;
  // 绝不把服务端错误正文、凭据、验证网址或原始异常传到弹窗或日志。
  if (status === 403) throw await denied(path,response);
  if (checkOnly && status!==429) {
    const json=/\bjson\b/i.test(response.headers.get('Content-Type')||'');
    if (status===401 && json) return 'apiCheckOk';
    if (status===401) return 'apiCheckAuth';
    if (response.ok && json) return 'apiCheckReachable';
    return 'apiCheckOther';
  }
  if (status === 401) throw new Error('apiAuth');
  if (status === 409) throw new Error('apiConflict');
  if (status === 429) throw Object.assign(new Error('apiLimit'),{
    delay:retryAfter(response.headers.get('Retry-After'))
  });
  if (status >= 500 || !status) throw new Error('apiNetwork');
  if (!response.ok || response.redirected) throw new Error('apiRequest');
  if (!/\bjson\b/i.test(response.headers.get('Content-Type') || '')) throw new Error('apiFormat');
  let result;
  try { result = await response.json(); }
  catch (error) { throw new Error(error?.name === 'SyntaxError' ? 'apiFormat' : 'apiNetwork'); }
  if (!plain(result)) throw new Error('apiFormat');
  return result;
}

async function request(path,token,payload,signal,checkOnly=false) {
  if (checkOnly && (path!=='/intake/options' || payload || token)) throw new Error('apiRequest');
  if (signal?.aborted) throw new Error('aborted');
  const headers = {Accept:'application/json'};
  if (path !== '/auth/token' && !checkOnly) {
    if (!bearer(token)) throw new Error('apiAuth');
    headers.Authorization = 'Bearer '+token;
  }
  if (payload) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const cancelled = new Promise((_,reject)=>{
    controller.signal.addEventListener('abort',()=>{
      reject(new Error(signal?.aborted ? 'aborted' : 'apiNetwork'));
    },{once:true});
  });
  signal?.addEventListener('abort',cancel,{once:true});
  const timer = setTimeout(cancel,10000);
  try {
    // 仅工作台账号登录和续期沿用该域正常的浏览器会话，验证需在量序云网页完成。
    // 只读连接检查和 Bearer 业务接口仍与浏览器会话隔离。不读取、导出或手工设置 Cookie。
    const credentials=path==='/auth/token'?'include':'omit';
    const options = {
      method:payload ? 'POST' : 'GET', credentials, redirect:'error', cache:'no-store',
      mode:'cors', referrerPolicy:'no-referrer', headers, signal:controller.signal
    };
    if (payload) options.body = JSON.stringify(payload);
    return await Promise.race([transfer(path,options,checkOnly),cancelled]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}

// 只检查文档列出的选项接口是否响应。无需且不能附带认证信息。
export async function checkApiConnection(signal) {
  try {
    return await request('/intake/options',null,null,signal,true);
  } catch (error) {
    if (error.message==='apiDenied') {
      return ['Challenge','Page'].includes(error.kind)?'apiCheckPage':'apiCheckDenied';
    }
    throw error;
  }
}

// 仅在用户主动授权时调用一次。监测、刷新选项和轮询均不使用密码。
export async function authToken(login,signal) {
  const {username,password} = login || {};
  if (typeof username !== 'string' || !username.trim() ||
      typeof password !== 'string' || !password) throw new Error('apiRequest');
  const result = await request('/auth/token',null,{username:username.trim(),password},signal);
  const token = result.access_token;
  const seconds = result.expires_in;
  if (!bearer(token) || !Number.isSafeInteger(seconds) || seconds <= 0 ||
      result.token_type !== undefined && !/^bearer$/i.test(result.token_type)) throw new Error('apiFormat');
  return {token,seconds:Math.min(3600,seconds)};
}

export async function getCatalogue(token,signal) {
  const data = await request('/intake/options',token,null,signal);
  if (!Array.isArray(data.templates) || typeof data.quota?.canCreate !== 'boolean') throw new Error('apiFormat');
  return parseCatalogue(data);
}

function jobResult(data,expectedId) {
  const item = Object.hasOwn(data,'item') ? data.item : data;
  if (!plain(item) || !jobKey(item.jobId) || expectedId && item.jobId !== expectedId ||
      typeof item.state !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/i.test(item.state) ||
      item.verificationUrl != null && typeof item.verificationUrl !== 'string') throw new Error('apiFormat');
  return {jobId:item.jobId,state:item.state.toLowerCase(),verify:!!item.verificationUrl?.trim()};
}

export async function createJob(token,batch,account,clientSubmissionId,signal) {
  const {templateKey,templateRevision,batchId} = batch || {};
  const {email,refresh_token} = account || {};
  if (!plain(batch) || !plain(account) || typeof templateKey !== 'string' ||
      !/^[A-Za-z0-9_.:/-]{1,128}$/.test(templateKey) || !Number.isSafeInteger(templateRevision) ||
      templateRevision < 1 || !uuid(batchId) || !jobKey(clientSubmissionId) ||
      typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof refresh_token !== 'string' || !refresh_token || /[\s\u0000-\u001f\u007f]/u.test(refresh_token) ||
      /^(ya29\.|DEMO_ONLY_INVALID_RT$|仅供演示$)/i.test(refresh_token)) throw new Error('apiRequest');
  // 固定白名单，不携带 JSON 里的其他凭据、代理、URL 或选站参数。提交不自动重试。
  const payload = {
    email,templateKey,templateRevision,batchId,clientSubmissionId,
    credentialType:'AGY_REFRESH_TOKEN',antigravityAccount:{email,refresh_token}
  };
  return jobResult(await request('/intake/jobs',token,payload,signal));
}

export async function getJob(token,jobId,signal) {
  if (!jobKey(jobId)) throw new Error('apiRequest');
  return jobResult(await request('/intake/jobs/'+jobId,token,null,signal),jobId);
}
