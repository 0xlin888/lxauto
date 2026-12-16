import { mountApiPanel } from './api-panel.mjs';
import { apiLabels,singleAccount } from './api-shared.mjs';
import { supports } from './sites.mjs';
import { mountEditor } from './json-input.mjs';
import { bindDesktopSwitch } from './notifications.mjs';
import { mountRehearsal } from './rehearsal.mjs';

const $ = id => document.getElementById(id);
const installed=chrome.runtime.getManifest?.().version;
const outOfDate=!!installed && $('version').textContent!=='JSON 上号 · v'+installed;
if (installed) $('version').textContent='JSON 上号 · v'+installed+(outOfDate?' · 请重新加载':'');
const webResults={
  webClicked:'已点击提交，尚未确认入池，请在工作台核对。',
  webSuccess:'网页已确认入池成功。',
  webAccepted:'网页已受理，等待入池，请在工作台查看进度。',
  webReview:'表单未通过检查，未点击提交，请核对站点和输入框。',
  webFailed:'网页提示录入失败，请核对工作台。',
  webUnknown:'结果未知，请在工作台核对，避免重复提交。'
};
const messages = {
  webConsent:['任务未启动','请核对站点和账号后重新启动。'],
  login:['请确认量序云登录状态','在当前 Chrome 用户里登录量序云，保留工作台标签，然后点「立即重试」。'],
  denied:['量序云拒绝访问','请在工作台确认当前账号能查看录入选项，然后重试。'],
  permission:['插件缺少网站访问权限','请核对 Chrome 扩展详情中是否允许此插件访问 agy.bykey.ai。'],
  network:['未收到站点响应','请在同一 Chrome 用户中打开量序云工作台，确认页面能正常加载后重试。'],
  timeout:['站点请求超时','10 秒内未收到完整响应。请检查工作台连接，稍后重试。'],
  http:['量序云接口返回错误','请确认工作台能正常显示录入选项，稍后重试。'],
  html:['接口返回了网页','请打开量序云工作台，确认登录或验证已完成，再回来重试。'],
  json:['未能解析站点数据','接口返回的 JSON 不完整或格式有误，请刷新工作台后重试。'],
  format:['未识别录入选项','请确认工作台已切到 Antigravity，再刷新站点。'],
  limit:['网站要求降低检查频率','已暂停请求，倒计时结束后再读取站点。'],
  stopped:['监测已停止','已保留站点选择，可直接重新开始。'],
  changed:['站点列表发生变化','请刷新列表并重新选择站点。'],
  jsonMethod:['请检查 JSON 格式','所选站点不支持这种 JSON 格式，请重新选择。'],
  failed:['监测未能继续','请刷新站点，确认量序云仍然在线。'],
  busy:['请稍后再试','正在处理上一次操作。']
};
let state = {phase:'idle',channels:[]};
let selected = new Map();
let initialized = false;
let editorKind = 'empty';
const isSelected = c => selected.get(c.key) === c.name;
const pickedSites = () => state.channels.filter(isSelected);
// 分页只影响显示。全选、批次校验和监测始终使用完整的站点列表。
const maxRows = 4;
let pageSize = maxRows, pageIndex = 0;
function showSitePage() {
  const pages = Math.max(1,Math.ceil(state.channels.length / pageSize));
  pageIndex = Math.min(pages-1,Math.max(0,pageIndex));
  const start = pageIndex * pageSize;
  $('sitePages').hidden = pages === 1;
  $('sitePage').textContent = (pageIndex+1) + '/' + pages;
  $('previousSites').disabled = pageIndex === 0;
  $('nextSites').disabled = pageIndex === pages-1;
  Array.from($('sites').children).forEach((row,i) => {
    row.hidden = i < start || i >= start + pageSize;
  });
  if (!$('batchList').hidden) {
    const visible = state.channels.slice(start,start+pageSize);
    const items = pickedSites();
    Array.from($('batchList').children).forEach((label,i) => {
      const slot = visible.indexOf(items[i]);
      label.hidden = slot < 0;
      label.setAttribute('data-slot',String(slot));
    });
  }
}
$('previousSites').addEventListener('click',()=>{ pageIndex--; showSitePage(); });
$('nextSites').addEventListener('click',()=>{ pageIndex++; showSitePage(); });
// 长错误提示或续期信息需要额外空间时，减少当前页行数，避免挤掉底部按钮。
if (typeof ResizeObserver !== 'undefined') {
  const main = document.querySelector('main'), header = document.querySelector('header');
  function fitSites() {
    const sites = $('sites'), first = sites.querySelector('.row:not([hidden])');
    if (!first?.offsetHeight) return;
    const room = parseFloat(getComputedStyle(document.body).maxHeight) -
      header.offsetHeight - main.offsetHeight + sites.offsetHeight - 2;
    const size = Math.max(1,Math.min(maxRows,Math.floor(room/first.offsetHeight)));
    if (!Number.isFinite(size) || size === pageSize) return;
    pageIndex = Math.floor(pageIndex * pageSize / size);
    pageSize = size;
    showSitePage();
  }
  const observer = new ResizeObserver(()=>requestAnimationFrame(fitSites));
  observer.observe(main);
  observer.observe(header);
}
let pending = false;
let apiUi;
const clock = ms => new Date(ms).toLocaleTimeString('zh-CN',{hour12:false});
function via(s) {
  const link = s.connection;
  if (!link) return '';
  const source = link.source === 'tab' ? '工作台' : '插件后台';
  const code = link.status ? ' · HTTP ' + link.status : '';
  const fallback = {noTab:'无可用工作台标签',tab:'工作台标签不可用',network:'工作台未收到响应'};
  return source + code + (s.error && fallback[link.reason] ? ' · ' + fallback[link.reason] : '');
}
function report(code) {
  const auth=apiUi?.isApi() && !$('apiPanel').hidden && !$('apiLogin').hidden;
  const inCard=code && code===state.api?.blocked;
  $('problem').hidden=!code || !!auth || !!inCard;
  $('authError').hidden=!code || !auth;
  const text=code ? apiLabels[code] || (messages[code] || messages.failed)[1] : '';
  $('problem').textContent=auth?'':text;
  $('authError').textContent=auth?text:'';
  $('verifySite').hidden=!(auth && code==='apiDeniedAuthChallenge');
  $('authError').className=['apiCheckOk','apiCheckReachable','apiCheckAuth'].includes(code)?'checked':'';
}
function localFormat() {
  return editorKind === 'rt' ? 'rt' : editorKind === 'object' ? 'otherJson' : null;
}
function configure() {
  const total = state.channels.length;
  const items = pickedSites();
  const count = items.length;
  const locked = !!state.plan;
  const format = localFormat();
  const matches = items.filter(c => supports(c,format));
  const invalid = editorKind === 'invalid';
  const mismatch = count && !matches.length && (format || items.every(c=>c.open));
  $('picker').hidden = !total;
  $('picked').textContent = total ? '已选 ' + count + '/' + total : '';
  $('selectAll').checked = !!total && count === total;
  $('selectAll').indeterminate = count > 0 && count < total;
  $('selectAll').disabled = locked || pending || !total;
  $('start').disabled = pending || locked || !count || !!mismatch || invalid;
  $('start').textContent = invalid ? '请检查 JSON' : !count ? '请先选择站点' :
    mismatch ? '请选择兼容的站点' : '开始监测' + (count > 1 ? ' · ' + count + ' 站' : '');
  $('explain').textContent = mismatch ? '所选站点暂未提供对应格式，请重新选站。' :
    format && count ? matches.length + ' 站匹配' + (format === 'rt' ? ' RT' : '其他 JSON') + '，仅这些站点有新缺口时打开表单。' : '';
  $('explain').hidden = !$('explain').textContent;
  apiUi?.update(state,items,pending);
  showSitePage();
  if (outOfDate && (apiUi?.isApi() || editorKind==='rt')) {
    $('submitHint').hidden=true;
    $('start').disabled=true;
    $('start').textContent='请先重新加载插件';
    return;
  }
  if (apiUi?.isApi()) return;
  $('submitHint').hidden=true;
  $('jsonPanel').hidden=!!state.plan?.webOnce;
  $('config').hidden=!total || locked;
  if (state.plan?.webOnce) {
    $('stop').hidden=state.plan.webOnce==='posting';
    $('stop').textContent='停止监测并取消授权';
    return;
  }
  if (editorKind==='rt') {
    const valid=!!singleAccount($('jsonText').value);
    const allRt=matches.length===count;
    const canStart=!state.error && (!locked || state.phase==='watching' && count===state.plan.sites.length);
    const ready=!!count && valid && allRt && canStart;
    $('config').hidden=!total || (locked && state.phase!=='watching');
    $('submitHint').hidden=!ready;
    $('start').disabled=pending || !ready;
    $('start').textContent=!count?'请先选择站点':!valid?'请补全邮箱和 RT':!allRt?'请选择支持 RT 的站点':
      !canStart?'请检查站点状态':locked?'继续监测 · 自动提交一次':'开始监测 · 自动提交一次';
    $('explain').textContent=!count || ready?'':(matches.length+' 站匹配 RT。')+
      (!valid?'请输入有效的 email 和 refresh_token。':!allRt?'请取消不支持 RT 的站点。':'请刷新站点后再试。');
    $('explain').hidden=!$('explain').textContent;
  } else if (editorKind==='object' && !mismatch && count) {
    $('start').textContent='开始监测 · 手动提交';
  }
}

function render(s) {
  state = s;
  const locked = !!s.plan;
  $('simNote').textContent = locked ? '正式监测仍在后台独立运行，演示不会更改任务。' : '开启桌面通知和提示音后，演示完成时连响 5 声。';
  if (s.plan) selected = new Map(s.plan.sites.map(c => [c.key,c.name]));
  else {
    if (!initialized && s.picks) selected = new Map(s.picks.map(c => [c.key,c.name]));
    if (!s.error) selected = new Map(pickedSites().map(c => [c.key,c.name]));
  }
  initialized = true;
  const rows = s.channels.map((c,i) => {
    const row = document.createElement('div');
    row.className = 'row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'site-' + i;
    input.name = 'site';
    input.checked = isSelected(c);
    input.disabled = locked;
    input.addEventListener('change', () => {
      if (input.checked) selected.set(c.key,c.name);
      else selected.delete(c.key);
      report();
      configure();
    });
    const make = (cls, value, tag='span') => {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = value;
      return el;
    };
    const detail = c.rt ? 'JSON · RT' : c.json ? '其他 JSON' : '暂未提供 JSON';
    const status = c.remaining === 0 && c.gap > 0 ? '暂无槽位' : c.gap === null ? '缺口未知' : c.open ? '缺 ' + c.gap + ' 个' :
      c.gap === 0 ? '已满' : '暂停 · 缺 ' + c.gap;
    const label = make('name',c.name,'label');
    label.htmlFor = input.id;
    label.title = c.name;
    row.append(input, label, make('detail', detail), make(c.open ? 'tag green' : 'tag', status));
    return row;
  });
  $('sites').replaceChildren(...rows);
  $('empty').hidden = rows.length > 0 || !!s.error;
  $('empty').textContent = s.updated ? '暂无可监测站点' : '正在读取站点…';
  $('stamp').textContent = s.updated ? '更新于 ' + clock(s.updated) : '等待更新';
  $('stamp').title = via(s);
  const base = messages[s.error] || messages[s.phase];
  $('diagnostic').textContent = s.error ? via(s) : '';
  $('diagnostic').hidden = !$('diagnostic').textContent;
  $('status').hidden = !locked && !base;
  const event = s.lastEvent;
  const needsCheck = locked && event?.phase === 'review';
  $('status').className = s.error || needsCheck || (!locked && base && s.phase !== 'stopped') ? 'warning' : '';
  if (s.error || !locked && base) {
    const [title,desc] = base || messages.failed;
    $('headline').textContent = title;
    $('note').textContent = desc;
  } else if (locked) {
    const format = s.plan.format === 'rt' ? ' RT' : s.plan.format === 'otherJson' ? '其他 JSON' : ' JSON';
    const count = s.plan.compatible ?? s.plan.sites.filter(site =>
      s.channels.some(c=>c.key === site.key && c.name === site.name && supports(c,s.plan.format))).length;
    $('headline').textContent = s.phase === 'opening' ? '正在打开 · ' + event.name :
      '持续监测中 · ' + s.plan.sites.length + ' 站 · ' + count + ' 站匹配' + format;
    $('note').textContent = s.phase === 'opening' ? '正在定位单号 JSON 输入框。' :
      s.plan.found === 0 ? '暂未找到已选站点，继续检查。' :
      s.plan.found < s.plan.sites.length ? '本次找到 ' + s.plan.found + ' 个已选站点，继续检查。' :
      !count ? '暂时没有兼容的站点，继续检查。' :
      event ? clock(event.at) + '  ' + event.name + (needsCheck ? ' · 请检查网页表单' : ' · 已打开表单') :
      '关闭弹窗后继续检查，发现匹配的缺口时打开表单。';
    if (s.plan.webOnce) {
      $('headline').textContent=s.plan.webOnce==='posting'?'正在提交 · '+event.name:
        s.phase==='opening'?'正在打开 · '+event.name:'已授权一次 · 监测 '+s.plan.sites.length+' 站';
      $('note').textContent=s.plan.webOnce==='posting'?'正在等待网页反馈，请勿重复提交。':
        '账号已为本次任务暂存。首个匹配站点有缺口时自动填写并提交一次。';
    } else if (s.webResult && !s.plan.route && s.phase!=='opening' &&
               (!event || event.phase===s.webResult.code)) {
      const r=s.webResult;
      $('note').textContent=clock(r.at)+'  '+r.name+' · '+(webResults[r.code]||webResults.webUnknown)+' 已恢复普通监测。';
      if (['webReview','webFailed','webUnknown'].includes(r.code)) $('status').className='warning';
    }
  }
  $('config').hidden = locked || !rows.length;
  $('stop').hidden = !locked;
  $('login').hidden = !s.error;
  $('retry').hidden = !s.error;
  $('dot').className = locked ? 'on' : '';
  $('foot').textContent = locked ? '持续监测 · 每 5 秒检查一次' :
    s.error ? '尚未开始监测' : '每 5 秒检查一次 · 持续至手动停止';
  countdown();
  configure();
  rehearsal.update();
}

function countdown() {
  const blocked = state.retryAfter > Date.now();
  $('retry').disabled = $('refresh').disabled = pending || blocked || state.phase === 'opening';
  $('retry').textContent = pending ? '正在连接…' : blocked ?
    '请等待 ' + Math.ceil((state.retryAfter-Date.now())/1000) + ' 秒' : '立即重试';
  if (!state.plan && state.error && state.next) {
    const secs = Math.ceil((state.next - Date.now())/1000);
    $('foot').textContent = (pending || secs <= 0 ? '正在重连' : secs+' 秒后重试') + ' · 尚未开始监测';
    return;
  }
  if (state.phase !== 'watching' || !state.plan?.due) return;
  const secs = Math.max(0, Math.ceil((state.plan.due - Date.now()) / 1000));
  const hint = state.error || state.plan.retry ? '等待重试' : state.plan.stage==='tracking' ? '下次查询' : '下次检查';
  $('foot').textContent = (secs ? hint + ' ' + secs + ' 秒' : '正在检查…') + ' · 正常间隔 5 秒';
}
setInterval(() => {
  apiUi?.checkClock();
  countdown();
  if ($('simPanel').hidden && !pending && !state.plan && state.error && state.next && Date.now() >= state.next) {
    send('recheck');
  }
}, 250);

async function sync() { const {state:s} = await chrome.storage.session.get('state'); if (s) render(s); }
async function send(action, data = {}) {
  report();
  pending = true;
  $('retry').disabled = $('refresh').disabled = true;
  configure();
  try {
    const reply = await chrome.runtime.sendMessage({action, ...data});
    await sync();
    report(reply?.error);
    return !!reply && !reply.error;
  } catch {
    // 连接被 Chrome 重置时不要让倒计时不断发送失效消息。
    state.next = 0;
    report('failed');
  }
  finally {
    pending = false;
    $('retry').disabled = $('refresh').disabled = state.phase === 'opening' || state.retryAfter > Date.now();
    configure();
  }
}

$('selectAll').addEventListener('change', () => {
  if (pending || state.plan) return;
  selected = new Map($('selectAll').checked ? state.channels.map(c => [c.key,c.name]) : []);
  report();
  render(state);
});
// 输入、恢复草稿和更新列表只决定按钮状态，任务仅由启动按钮发起。
const editor = await mountEditor(document,chrome.storage.session,kind => {
  editorKind = kind;
  configure();
});
apiUi=await mountApiPanel(document,{send,report,render,configure,editor});
const conceal=apiUi.conceal;
document.addEventListener('visibilitychange', () => { if (document.hidden) conceal(); });
const rehearsal=mountRehearsal(document,conceal,()=>{
  const scope = state.plan || selected.size ? pickedSites() : state.channels;
  return scope.filter(c=>supports(c,'rt'));
});
let lastNotice,lastSound;
const noticeText={sent:'Chrome 已接收',blocked:'通知被拦截',failed:'发送失败',off:'请先开启桌面通知',
  unavailable:'通知不可用',pending:'正在发送'};
function showNotice() {
  const status=lastNotice?.status;
  $('noticeResult').textContent=!status?'持续有缺口每 5 分钟提醒':
    (lastNotice.at ? clock(lastNotice.at)+' · ' : '')+(noticeText[status]||'请重新测试');
  $('noticeResult').title=status==='sent'?'如果未见横幅，请检查系统的 Chrome 通知和勿扰设置。':'';
  $('noticeResult').className=['blocked','failed','unavailable'].includes(status)?'warning':'';
  const current=lastSound?.at && lastSound.at>=(lastNotice?.soundAt ?? lastNotice?.at) && ['sent','failed'].includes(status);
  $('soundResult').hidden=!current;
  $('soundResult').textContent=current?(lastSound.played?'已播放 5 声':'声音播放失败'):'';
  $('soundResult').className=current && !lastSound.played?'warning':'';
}
void bindDesktopSwitch($('desktop'),$('desktopHint'),$('sound'));
void Promise.all(['lastNotice','lastSound'].map(key=>chrome.storage.session.get(key))).then(([notice,sound])=>{
  lastNotice??=notice.lastNotice;
  lastSound??=sound.lastSound;
  showNotice();
}).catch(()=>{});
$('testNotice').addEventListener('click',async()=>{
  if ($('testNotice').disabled) return;
  $('testNotice').disabled=true;
  const at=Date.now();
  lastNotice={at,status:'pending'};
  showNotice();
  try {
    const reply=await chrome.runtime.sendMessage({action:'testNotice'});
    if (lastNotice.status==='pending') lastNotice={at,status:reply?.status||'failed'};
  } catch {lastNotice={at,status:'failed'};}
  finally {showNotice();$('testNotice').disabled=false;}
});
$('config').addEventListener('submit', async e => {
  e.preventDefault();
  if (!$('simPanel').hidden || $('config').hidden || document.hidden) return;
  const sites = pickedSites().map(({key,name}) => ({key,name}));
  if (!sites.length || $('start').disabled || pending) return;
  if (apiUi.isApi()) return apiUi.arm(sites);
  if (editorKind==='rt') {
    const account=singleAccount($('jsonText').value);
    if ($('submitHint').hidden || !account || outOfDate || state.plan?.webOnce) return;
    editor.conceal();
    const data={sites,account,confirmed:true};
    if (state.plan) data.started=state.plan.started;
    if (await send('webArm',data)) editor.release();
    return;
  }
  if (state.plan) return;
  const options = {sites,mode:'json'};
  if (localFormat()) options.format = localFormat();
  editor.conceal();
  send('arm', options);
});
$('login').onclick = () => $('home').click();
$('retry').onclick = $('refresh').onclick = () => send('refresh');
$('stop').onclick = () => send('stop');
chrome.storage.onChanged.addListener((changes, area) => {
  editor.onCache(changes,area);
  if (area === 'session' && changes.rehearsal?.newValue) rehearsal.result(changes.rehearsal.newValue);
  if (area === 'session' && (changes.lastSound || changes.lastNotice)) {
    if (changes.lastNotice) lastNotice=changes.lastNotice.newValue;
    if (changes.lastSound) lastSound=changes.lastSound.newValue;
    showNotice();
  }
  if (area === 'session' && changes.state?.newValue) render(changes.state.newValue);
});
await sync();
await send('view');
