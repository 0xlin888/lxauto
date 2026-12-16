import { runSimulation, sample } from './simulation.mjs';
import { notifySimulation } from './notifications.mjs';

// 只发送候选站点的标识，不接触账号正文，也不改变正式监测任务。
export function mountRehearsal(doc,conceal,eligible) {
  const el = id => doc.getElementById(id);
  const panel = el('simPanel');
  const start = el('runSim');
  const stages = [0,1,2,3].map(i=>el('stage'+i));
  const titles = ['正在检查缺口','发现新缺口','模拟填写中','已模拟提交'];
  const details = [
    '演示站点当前已满，等待模拟名额。',
    '演示站点出现 1 个名额，虚构账号的 RT 格式匹配。',
    '已将虚构数据填入模拟表单。',
    '演示结束，未点击真实提交按钮，未发送账号数据。'
  ];
  let cancel, generation = 0;
  let pending=false;
  const web=el('webDemo');

  function update() {
    const sites=eligible();
    const count=sites.filter(c=>c.open).length;
    el('webScope').textContent = !sites.length ? '暂无可选 RT 站点，请检查站点选择或使用离线演示。' :
      sites.length + ' 个候选站点 · ' + (count ? count+' 站有可用名额，按列表顺序选择。' :
        '暂无可用名额，将模拟 1 个缺口。');
    web.disabled=pending || !sites.length;
  }
  function result(record) {
    if (!record?.status) return;
    const status = record.status === 'opening' && Date.now()-record.at > 95000 ? 'failed' : record.status;
    const label = {
      opening:'正在打开工作台…',simulated:'已模拟提交，未发送账号数据。',product:'请先切换到 Antigravity。',
      page:'未找到录入入口，请确认登录状态。',form:'未找到录入弹窗。',station:'未选中目标站点。',
      options:'工作台未能加载站点选项，请检查网页后重试。',
      occupied:'账号框已有内容，演示已停止，原内容保持不变。',
      jsonMethod:'未能切换到单个账号 JSON。',jsonField:'未找到账号输入框。',submitButton:'未找到提交按钮。',
      busy:'已有演示正在进行，请稍后再试。',changed:'站点已变化，请刷新后重试。'
    }[status] || '演示未完成，请检查新标签页或稍后重试。';
    el('webResult').textContent=(record.name ? record.name+' · ' : '')+label;
    el('webResult').hidden=false;
  }
  const offline = active => {
    el('webPreview').hidden=active;
    el('offlinePreview').hidden=!active;
    el('toWebDemo').hidden=!active;
    start.className=active ? 'primary' : 'offlineLink';
    if (!active) start.textContent='仅在插件内离线演示';
  };
  function reset() {
    stop();
    showStep(-1);
    offline(false);
    update();
  }
  web.addEventListener('click',async()=>{
    if (panel.hidden || web.disabled || el('webPreview').hidden) return;
    const keys=eligible().map(c=>c.key);
    if (!keys.length) return update();
    pending=true;
    update();
    result({status:'opening',at:Date.now()});
    try {
      const response=await chrome.runtime.sendMessage({action:'rehearse',keys});
      if (response?.error) result({status:response.error});
    } catch {result({status:'failed'});}
    finally {pending=false;update();}
  });
  el('toWebDemo').addEventListener('click',reset);

  function showStep(step) {
    const complete = step === 3;
    stages.forEach((row,i)=>{
      row.className = complete || i < step ? 'done' : i === step ? 'current' : '';
    });
    el('simGap').textContent = step >= 1 ? '缺 1 个' : '已满';
    el('simInput').textContent = step >= 2 ? sample : '等待填入虚构账号…';
    el('simGap').className = step >= 1 ? 'tag green' : 'tag';
    el('simTitle').textContent = titles[step] || '仅在本机演示';
    el('simDetail').textContent = details[step] || '无需填写账号，不会打开工作台或提交数据。';
    el('simSummary').className = complete ? 'complete' : '';
    start.disabled = step >= 0 && !complete;
    start.textContent = complete ? '再演示一次' : start.disabled ? '演示中…' : '开始演示';
  }
  function stop() {
    generation++;
    cancel?.();
    cancel = undefined;
  }
  function switchMode(demo) {
    if (demo === !panel.hidden) return;
    conceal();
    panel.hidden = !demo;
    el('livePanel').hidden = demo;
    el('home').hidden = demo;
    el('simMode').setAttribute('aria-pressed',String(demo));
    el('liveMode').setAttribute('aria-pressed',String(!demo));
    reset();
    if (demo) chrome.storage.session.get('rehearsal').then(data=>result(data.rehearsal)).catch(()=>{});
  }
  el('liveMode').addEventListener('click',()=>switchMode(false));
  el('simMode').addEventListener('click',()=>switchMode(true));
  doc.addEventListener('visibilitychange',()=>{
    if (doc.hidden && !panel.hidden) switchMode(false);
  });
  start.addEventListener('click',()=>{
    if (panel.hidden || start.disabled) return;
    stop();
    offline(true);
    const run = generation;
    cancel = runSimulation({
      onStep:showStep,
      async onComplete() {
        const result = await notifySimulation();
        if (run !== generation || panel.hidden) return;
        if (result === 'sent') el('simDetail').textContent = '未提交真实数据。已向系统发送演示通知。';
        else if (result !== 'off') el('simDetail').textContent = '未提交真实数据。通知发送失败，请检查通知权限。';
      }
    });
  });
  return {update,result};
}
