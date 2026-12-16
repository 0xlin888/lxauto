import {apiLabels,singleAccount,batchKey} from './api-shared.mjs';
import {canBind,autoBind} from './catalogue.mjs';

const time=at=>new Date(at).toLocaleTimeString('zh-CN',{hour12:false});
const titles={
  apiStopped:'查询已停止',apiReview:'已受理 · 需要本人验证',apiComplete:'入池成功',
  apiUncertain:'提交结果待核实',apiFailed:'入池未成功',apiAuth:'接口授权已失效',
  apiConflict:'任务冲突',apiQuota:'暂无录入额度',apiBatch:'批次已变化'
};

export async function mountApiPanel(doc,{send,report,render,configure,editor}) {
  const $=id=>doc.getElementById(id);
  const session=chrome.storage.session;
  let api=false, tokenMode=false, previous='', cache='', defaults=new Map();
  let state, busy, fields=[], connected=false, checking=false;
  try {api=(await session.get('entryRoute')).entryRoute==='api';} catch {}
  $('autoRenew').checked=false;

  function clearAuth() {
    $('apiUser').value=$('apiPass').value=$('apiToken').value='';
    $('autoRenew').checked=false;
  }
  function switchRoute(next) {
    if (busy || !state || state.plan || next===api) return;
    clearAuth();
    report();
    api=next;
    editor.conceal();
    void session.set({entryRoute:api?'api':'web'}).catch(()=>{});
    render(state);
  }
  $('webRoute').addEventListener('click',()=>switchRoute(false));
  $('apiRoute').addEventListener('click',()=>switchRoute(true));
  $('authKind').addEventListener('click',()=>{
    if (busy) return;
    report();
    clearAuth();
    tokenMode=!tokenMode;
    $('authKind').textContent=tokenMode?'使用账号密码':'使用令牌';
    $('renewLine').hidden=tokenMode;
    $('authHint').hidden=!tokenMode;
    $('authHint').textContent='手动令牌到期后需重新粘贴。自动续期请使用量序云账号登录。';
    $('apiFields').hidden=tokenMode;
    $('apiToken').hidden=!tokenMode;
    configure();
  });
  $('apiCheck').addEventListener('click',async()=>{
    if (!api || busy || state.plan || connected || !$('simPanel').hidden) return;
    checking=true;
    try { await send('apiCheck'); }
    finally { checking=false; configure(); }
  });
  $('apiConnect').addEventListener('click',()=>{
    if (!api || busy || state.plan || connected) return;
    const auth=tokenMode ? {type:'token',token:$('apiToken').value.trim()} :
      {type:'login',username:$('apiUser').value.trim(),password:$('apiPass').value};
    if (tokenMode ? !auth.token : !auth.username || !auth.password) return report('apiInput');
    if (!tokenMode && $('autoRenew').checked) auth.autoRenew=true;
    clearAuth();
    return send('apiConnect',{auth});
  });
  for (const action of ['apiRefresh','apiDisconnect','apiResume']) {
    $(action).addEventListener('click',()=>{
      if (!api || busy || state.plan || !connected) return;
      if (action==='apiDisconnect') defaults.clear();
      return send(action,action==='apiResume'?{at:state.apiResult?.at}:{});
    });
  }
  $('renewOff').addEventListener('click',()=>{
    if (!busy && state.api?.renewAt) return send('apiRenewOff');
  });
  function conceal() {
    clearAuth();
    editor.conceal();
    configure();
  }

  // 服务端明确关联且唯一的批次才能预选。未关联的候选必须由本人逐站确认。
  function drawBatches(s,items,enabled) {
    const id=enabled ? JSON.stringify([s.api.id,s.api.batches,items.map(c=>[c.key,c.name,c.rt])]) : '';
    if (cache!==id) {
      cache=id;
      fields=[];
      $('batchList').replaceChildren();
      if (enabled) for (const site of items) {
        const label=doc.createElement('label'), name=doc.createElement('span'), select=doc.createElement('select');
        const options=s.api.batches.filter(b=>canBind(site,b));
        name.textContent=name.title=site.name;
        select.setAttribute('aria-label',site.name+'的录入批次');
        function add(value,text) {
          const option=doc.createElement('option');
          option.textContent=text;
          option.value=value;
          select.append(option);
        }
        add('',!site.rt?'不支持 RT，需取消勾选':options.length?'选择录入批次':'没有匹配批次');
        for (const b of options) add(batchKey(b),b.label);
        const key=JSON.stringify([s.api.id,site.key,site.name]);
        const chosen=options.find(b=>batchKey(b)===defaults.get(key))||autoBind(site,options);
        select.value=chosen?batchKey(chosen):'';
        select.title=chosen?.label||'';
        select.addEventListener('change',()=>{
          defaults.set(key,select.value);
          select.title=options.find(b=>batchKey(b)===select.value)?.label||'';
          configure();
        });
        label.append(name,select);
        $('batchList').append(label);
        fields.push({key:site.key,select});
      }
    }
    for (const {select} of fields) select.disabled=busy;
    $('batchList').hidden=!fields.length;
  }

  function status(s) {
    const p=s.plan, result=s.apiResult;
    if ((s.error && !result) || (!p && !result)) return;
    $('status').hidden=false;
    $('status').className='';
    if (p) {
      const checking=p.stage==='tracking', waiting=p.stage==='waiting';
      $('headline').textContent=waiting?'监测中 · '+p.sites.length+' 站 · 仅提交一次':
        p.name+(checking?' · 已提交，等待入池':' · 正在提交');
      $('note').textContent=p.retry ? (p.retry==='apiLimit'?'接口限流，稍后自动重试。':'连接中断，稍后自动重试。')+
        (checking?'只查进度，不会重复提交。':'将重新确认缺口。') :
        waiting?(s.api.renewAt?'接口自动续期已开启':'已授权至 '+time(s.api.until))+'，发现缺口后在后台提交。':
        checking?(p.lastState==='finalizing'?'量序云正在完成入池。':'量序云已受理。')+'每 5 秒查询一次结果。':
        '正在等待量序云返回任务编号，请勿重复录入。';
    } else {
      $('headline').textContent=(titles[result.code]||'接口任务已结束')+' · '+result.name;
      $('note').textContent=time(result.at)+'  '+(apiLabels[result.code]||'请在工作台核对录入记录。')+
        (s.error?' 站点刷新失败，请检查网页登录。':'');
      if (result.code!=='apiComplete') $('status').className='warning';
    }
  }
  function update(s,items,pending) {
    state=s;
    busy=pending;
    const locked=!!s.plan;
    if (locked) api=s.plan.route==='api';
    const kind=api?'api':'web';
    $('apiRoute').setAttribute('aria-pressed',String(api));
    $('webRoute').setAttribute('aria-pressed',String(!api));
    $('apiRoute').disabled=$('webRoute').disabled=locked || busy;
    $('apiRoute').title=$('webRoute').title=locked?'停止当前任务后可切换':'';
    $('apiPanel').hidden=!api || locked;
    $('submitHint').hidden=true;
    $('jsonPanel').hidden=api && locked;
    $('stop').textContent=api && s.plan?.stage==='tracking'?'停止查询':'停止监测';
    if (previous!==kind) {
      previous=kind;
      editor.setApi(api);
    }
    $('renewBar').hidden=!s.api?.renewAt;
    $('renewTime').textContent=s.api?.renewAt?(s.api.renewRetry?'续期连接中断 · 重试于 ':'自动续期 · 下次 ')+time(s.api.renewAt):'';
    $('renewOff').disabled=busy;
    $('renewIssue').hidden=!api || !s.renewIssue || !!s.api || !!s.apiResult;
    $('renewIssue').textContent=s.renewIssue?'自动续期已暂停。'+(apiLabels[s.renewIssue]||apiLabels.apiAuth):'';
    if (!api) {
      drawBatches(s,items,false);
      return;
    }
    status(s);
    const lost=connected && !s.api && !locked && !s.apiResult && !busy;
    connected=!!s.api && s.api.until>Date.now();
    $('apiLogin').hidden=connected;
    if (lost && !s.renewIssue) report('apiAuth');
    $('apiConnected').hidden=!connected;
    $('apiConnect').disabled=$('authKind').disabled=$('apiCheck').disabled=$('autoRenew').disabled=busy;
    $('apiCheck').textContent=checking?'检查中…':'检查连接';
    $('apiConnect').textContent=busy && !checking?'正在连接…':'连接并读取批次';
    $('apiRefresh').disabled=$('apiDisconnect').disabled=$('apiResume').disabled=busy;
    $('apiResume').hidden=!connected || !s.apiResult?.jobId;
    $('authTime').textContent=connected?(s.api.blocked?'已取令牌 · 至 ':s.api.renewAt?'当前令牌至 ':'已连接 · 最晚至 ')+time(s.api.until):'';
    const unavailable=!connected?'apiAuth':s.api.blocked?s.api.blocked:s.api.stale?'apiStale':!s.api.canCreate?'apiQuota':
      !s.api.batches.length?'apiBatch':'';
    $('apiInfo').className=unavailable?'denied':'';
    $('apiInfo').textContent=connected && s.api.blocked?apiLabels[unavailable]+' 可直接刷新批次，无需重复登录。':
      unavailable?apiLabels[unavailable]:'选择站点并核对批次，多个站同时开放时按列表顺序提交。';
    drawBatches(s,items,!locked && !unavailable);
    $('config').hidden=locked || !connected || !!s.api?.blocked || !s.channels.length;
    if (locked) {
      if (s.plan.stage==='posting') {
        $('stop').hidden=true;
        $('foot').textContent='等待提交响应';
      }
      return;
    }
    const account=singleAccount($('jsonText').value);
    const issue=unavailable || (!items.length?'apiSites':items.some(c=>!c.rt || !c.json)?'apiRt':
      fields.some(f=>!f.select.value)?'apiChoose':!account?'apiAccount':'');
    $('explain').hidden=!issue || !!unavailable || issue==='apiSites' || (issue==='apiAccount' && !$('jsonText').value);
    $('explain').textContent=apiLabels[issue]||'';
    $('submitHint').hidden=!!issue || !!s.error;
    $('start').disabled=busy || !!issue || !!s.error;
    $('start').textContent=!items.length?'请先选择站点':issue==='apiChoose'?'请先选择批次':
      issue==='apiAccount'?'请填写单号 JSON':issue || s.error?'请检查录入条件':'开始监测 · 自动提交一次';
    if (!s.error) $('foot').textContent='每 5 秒检查一次 · 提交后自动查询结果';
  }

  async function arm(sites) {
    const account=singleAccount($('jsonText').value);
    if (!api || busy || state.plan || !connected || $('start').disabled || $('submitHint').hidden ||
        !account || state.api.until<=Date.now() || !$('simPanel').hidden ||
        fields.length!==sites.length || fields.some(f=>!f.select.value)) return;
    const bindings=fields.map(({key,select})=>({key,batch:select.value}));
    const authId=state.api.id;
    editor.conceal();
    const armed=await send('apiArm',{sites,account,confirmed:true,authId,bindings});
    if (armed || state.api?.id!==authId || state.plan?.route==='api') editor.release();
  }
  function checkClock() {
    if (api && !state?.plan && connected && !state.api?.renewAt && state.api?.until<=Date.now()) {
      configure();
      report('apiAuth');
    }
  }
  return {update,arm,conceal,checkClock,isApi:()=>api};
}
