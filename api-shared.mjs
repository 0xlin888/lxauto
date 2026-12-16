// 接口模式只接受本人明确交给这一次任务的单号数据，拒绝演示样例和短期访问令牌。
export function singleAccount(value) {
  let data=value;
  if (typeof value==='string') {
    if (value.length>65536) return null;
    try {data=JSON.parse(value);} catch {return null;}
  }
  if (!data || Array.isArray(data) || typeof data!=='object' ||
    typeof data.email!=='string' || typeof data.refresh_token!=='string') return null;
  const email=data.email.trim(), rt=data.refresh_token.trim();
  if (!/^[^@\s\u0000-\u001f]+@[^@\s\u0000-\u001f]+\.[^@\s\u0000-\u001f]+$/u.test(email) ||
      email.length>254 || /\.invalid$/i.test(email) ||
      !rt || rt.length>16384 || /[\s\u0000-\u001f\u007f]/.test(rt) ||
      /^(?:ya29\.|DEMO_ONLY|仅供演示|<)/i.test(rt)) return null;
  return {email,refresh_token:rt};
}
export const batchKey = b => JSON.stringify([b.templateKey,b.templateRevision,b.batchId]);
export const apiLabels={
  apiInput:'请填写量序云用户名和密码，或切换为接口令牌。',
  apiSites:'请勾选目标站点。',
  apiRt:'请取消不支持 JSON RT 的站点。',
  apiChoose:'请核对每个站点的录入批次。',
  apiAuth:'接口授权无效或已过期，请重新连接量序云。',
  apiDenied:'量序云拒绝了接口请求（HTTP 403），具体原因未明。',
  apiCheckOk:'未带令牌请求批次接口，收到预期的 401。接口可达，尚未验证登录。',
  apiCheckAuth:'批次接口返回 401，未带令牌。尚未验证登录。',
  apiCheckReachable:'批次接口可达。本次未使用账号，未验证登录。',
  apiCheckOther:'批次接口未返回预期响应，请先确认工作台可访问。',
  apiCheckDenied:'未带账号或令牌时，批次接口也返回 403。仅凭这个结果无法判断账号权限。',
  apiCheckPage:'未带账号或令牌时，批次接口返回 403 网页。请在工作台确认访问状态。',
  apiLimit:'请求受限，请按网站要求等待后再试。',
  apiConflict:'任务状态冲突，请先在工作台核对录入记录。',
  apiRequest:'接口拒绝请求，请检查账号、批次与录入条件。',
  apiNetwork:'连接超时或服务暂不可用，请稍后再试。',
  apiFormat:'接口返回格式异常，请稍后核对工作台。',
  apiAccount:'请输入本人有权使用的单个账号 JSON，需包含 email 和有效的 refresh_token。',
  apiBatch:'批次不可用或已变化，请刷新批次并重新确认。',
  apiQuota:'当前无可用录入额度，请先在量序云确认额度。',
  apiStale:'量序云返回了缓存批次，请稍后刷新。',
  apiBusy:'请先停止当前任务，再切换录入方式。',
  apiMissing:'本次授权数据已清除，请重新设置。',
  apiUncertain:'提交结果未知，已停止自动提交。请在工作台核实，避免重复录入。',
  apiReview:'需要账号持有人在量序云工作台继续验证。',
  apiFailed:'量序云未完成录入，请在工作台查看任务详情。',
  apiComplete:'量序云已确认入池。',
  apiTracking:'任务已受理，正在确认入池结果。',
  apiStopped:'已停止查询。已发出的请求不会被撤销，请在工作台核对结果。'
};

const deniedStages={Auth:'获取令牌',Options:'读取批次',Create:'提交录入',Status:'查询进度'};
const deniedKinds={
  Json:'接口返回 JSON，未识别到具体原因。',
  Credentials:'平台提示登录信息不匹配，请核对量序云账号和密码。',
  Other:'请求被拒，未收到可识别的接口说明。',
  Page:'收到网页响应，请确认工作台可以正常访问。',
  Challenge:'网站要求验证，请先在工作台完成验证。',
  Origin:'服务端拒绝了请求来源。请使用网页录入或联系平台确认支持的调用方式。',
  Disabled:'平台提示开放 API 未启用，请联系量序云确认。',
  Permission:'平台提示权限不足，请联系量序云确认开放 API 权限。',
  Locked:'平台提示登录受限，请等待限制解除。'
};
for (const [stage,label] of Object.entries(deniedStages)) {
  for (const [kind,reason] of Object.entries(deniedKinds)) {
    const hint = stage==='Create'?'不会自动重发，请先核对工作台记录。':
      stage==='Status'?'请用原账号继续查询，无需重新提交。':
      stage==='Auth'?'尚未读取批次，请勿反复尝试登录。':'未提交账号。';
    apiLabels['apiDenied'+stage+kind]=label+'被拒（HTTP 403） · '+reason+hint;
  }
}

apiLabels.apiDeniedAuthChallenge='获取令牌被拒（HTTP 403） · 量序云要求浏览器验证。请在当前 Chrome 用户中按网站提示验证。若网页没有提示或仍被拒，请联系平台确认开放 API 的验证方式。';

export function denialCode(error) {
  const code='apiDenied'+error.stage+error.kind;
  return Object.hasOwn(apiLabels,code)?code:'apiDenied';
}
