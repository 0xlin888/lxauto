import {ring,soundEnabled} from './sound.mjs';

// 桌面通知使用 Chrome 的可选权限。声音只保存一个本地开关。
const permission = {permissions:['notifications']};

export async function notificationState() {
  try {
    if (!await chrome.permissions.contains(permission)) return 'off';
    return await chrome.notifications.getPermissionLevel() === 'granted' ? 'on' : 'blocked';
  } catch { return 'unavailable'; }
}

export async function bindDesktopSwitch(input, hint, sound) {
  let busy = false;
  const refresh = async (reason = '') => {
    const state = await notificationState();
    input.checked = state === 'on' || state === 'blocked';
    input.disabled = busy || state === 'unavailable';
    if (sound) {
      sound.checked = state === 'on' && await soundEnabled();
      sound.disabled = busy || state !== 'on';
    }
    hint.textContent = state === 'blocked' ? '通知被拦截，请检查 Chrome 和系统的通知设置。' :
      state === 'unavailable' ? '通知功能暂不可用，请重新加载插件。' : reason;
    hint.hidden = !hint.textContent;
  };
  sound?.addEventListener('change',async()=>{
    if (sound.disabled) return;
    sound.disabled=true;
    try {
      await chrome.storage.local.set({soundEnabled:sound.checked});
      await refresh();
    } catch {await refresh('无法保存提示音设置，请重试。');}
  });
  input.addEventListener('change',async () => {
    if (busy) return;
    busy = input.disabled = true;
    const enable = input.checked;
    let reason = '';
    try {
      // request 必须在用户操作中调用。
      const ok = enable ? await chrome.permissions.request(permission) : await chrome.permissions.remove(permission);
      if (!ok) reason = enable ? '未获通知权限，仍可在插件内查看结果。' : '关闭通知失败，请重试。';
    } catch { reason = '无法更改通知设置，请重试。'; }
    busy = false;
    await refresh(reason);
  });
  const changed = change => {
    if (!busy && change.permissions?.includes('notifications')) void refresh();
  };
  chrome.permissions?.onAdded?.addListener(changed);
  chrome.permissions?.onRemoved?.addListener(changed);
  await refresh();
}

async function playAlert() {
  // 系统横幅和提示音相互独立。后台重新检查声音开关和通知权限。
  try {
    if (!chrome.storage?.local) return;
    if (typeof document==='undefined') await ring();
    else await chrome.runtime.sendMessage({action:'demoSound'});
  } catch {}
}

let noticeSequence=0;
async function deliver(id,title,message,{signal,detectedAt,replyTo}={}) {
  const at=detectedAt ?? Date.now();
  const sequence=++noticeSequence;
  let status=await notificationState();
  if (signal?.aborted) return 'cancelled';
  const notice={at};
  if (status==='on') {
    // 同一次录入的两条横幅只在发现缺口时响铃。单独的接口授权或验证提醒保持原有提示音。
    if (replyTo===undefined) void playAlert();
    try {
      await chrome.notifications.create(id,{
        type:'basic',iconUrl:chrome.runtime.getURL('pulse128.png'),title,message,
        silent:true,requireInteraction:true
      });
      status='sent';
    } catch {status='failed';}
    // 只有同轮缺口开启过提示音时，才让结果横幅沿用那次播放反馈。
    try {
      if (detectedAt!==undefined && await soundEnabled()) notice.soundAt=detectedAt;
      if (replyTo!==undefined && (await chrome.storage.session.get('lastNotice')).lastNotice?.soundAt===replyTo) {
        notice.soundAt=replyTo;
      }
    } catch {}
  }
  // sent 仅表示 Chrome 接受请求。只保留最近一次状态，不保存正文或错误原文。
  if (sequence===noticeSequence) {
    try {await chrome.storage.session.set({lastNotice:{...notice,status}});} catch {}
  }
  return status;
}

export function notifyTest() {
  return deliver('agy-test','量序云 · 通知测试','这是一条测试提醒，未提交账号。');
}

export const notifySimulation = () =>
  deliver('agy-simulation','演示模式 · 已模拟提交','仅使用虚构数据，未向量序云提交账号。');

function siteLabel(name) {
  return typeof name==='string' && /^[\p{L}\p{N} .·_-]+$/u.test(name) ? name.slice(0,24) : '';
}

function siteSummary(names) {
  const summary = names.slice(0,3).map(name=>siteLabel(name)||'所选站点').join('、');
  const extra = names.length > 3 ? '等 ' + names.length + ' 站' : '';
  return summary+extra;
}

export function notifyOpenings(names,signal,{route,detectedAt,ongoing=[]}={}) {
  if (!names.length && !ongoing.length) return;
  const reminder=ongoing.length ? siteSummary(ongoing)+' 仍有缺口。' : '';
  if (!names.length) {
    return deliver('agy-opening','量序云 · 持续有缺口',reminder+'仅提醒，不会重复提交。',{signal});
  }
  const next=route==='web' ? '，正在打开网页向'+(siteLabel(names[0])||'首个匹配站点')+'录入，请勿重复提交。' :
    route==='api' ? '，正在通过接口录入，请勿重复提交。' : '，请在工作台核对。';
  return deliver('agy-opening','量序云 · 发现新缺口',siteSummary(names)+' 有可录入名额'+next+reminder,{signal,detectedAt});
}

export function notifyWeb(code,name,replyTo) {
  const title = code==='webSuccess' ? '入池成功' : code==='webAccepted' ? '已受理，等待入池' :
      code==='webClicked' ? '已点击提交，结果待确认' : code==='webFailed' ? '网页提示录入失败' :
      code==='webReview' ? '已停止，未点击提交' : '提交结果未知';
  const message = code==='webSuccess' ? '量序云已确认入池。' :
      code==='webReview' ? '请检查目标站点和录入表单。' :
      '请在工作台核对结果，避免重复提交。';
  const site = siteLabel(name);
  return deliver('agy-web','量序云 · '+title,(site?site+' · ':'')+message,{replyTo});
}

export function notifyApi(code,name,replyTo) {
  const title = code==='apiComplete' ? '入池成功' : code==='apiReview' ? '已受理，需本人验证' :
      code==='apiUncertain' ? '提交结果待核对' : code==='apiAuth' ? '请重新连接接口' :
      code==='apiFailed' ? '入池未成功' : '接口任务已暂停';
  const message = code==='apiComplete' ? '量序云已确认入池，本次任务已结束。' :
      '请在插件或量序云工作台查看详情。';
  const site = siteLabel(name);
  return deliver('agy-api','量序云 · '+title,(site?site+' · ':'')+message,{replyTo});
}
