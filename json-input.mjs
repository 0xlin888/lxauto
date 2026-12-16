// 本地编辑区与监测状态分开。只向弹窗控制逻辑传递格式类别。
const CACHE = 'localJsonDraft';
const REMEMBER = 'localJsonRemember';

export function inspectJSON(text) {
  if (!text?.trim()) return {kind:'empty',message:'填好邮箱和 RT 并启动后自动提交一次，留空只监测并打开表单。'};
  let data;
  try { data = JSON.parse(text.trim()); }
  catch { return {kind:'invalid',message:'JSON 格式有误，请检查双引号、逗号和括号。'}; }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
    return {kind:'invalid',message:'请粘贴一个非空的 JSON 对象。'};
  if (!Object.hasOwn(data,'refresh_token'))
    return {kind:'object',message:'JSON 格式正确，未找到顶层 RT 字段。'};
  if (typeof data.refresh_token !== 'string' || !data.refresh_token.trim())
    return {kind:'invalid',message:'refresh_token 应为非空字符串。'};
  return {kind:'rt',message:'格式正确 · 已识别 RT'};
}

export async function mountEditor(doc,store,notify) {
  const input = doc.getElementById('jsonText');
  const remember = doc.getElementById('jsonRemember');
  const reveal = doc.getElementById('jsonReveal');
  const clear = doc.getElementById('jsonClear');
  const hint = doc.getElementById('jsonHint');
  let shown = false, revision = 0, writes = 0;
  input.disabled = remember.disabled = true;
  remember.checked = true;
  input.value = '';
  let error = '', api=false, saving=false;
  try {
    const session = await store.get([CACHE,REMEMBER]);
    remember.checked = session[REMEMBER] !== false;
    const saved = session[CACHE];
    if (remember.checked && typeof saved === 'string' && saved.trim()) input.value = saved;
  } catch {
    remember.checked = false;
    error = '暂存不可用。关闭弹窗后内容将清除。';
  }

  function mask() {
    if (!input.value) shown = false;
    input.classList.toggle('masked',!shown && !!input.value);
    reveal.setAttribute('aria-pressed',String(shown));
    reveal.textContent = shown ? '隐藏' : '显示';
    reveal.disabled = clear.disabled = !input.value;
  }
  function updateHint({kind,message}) {
    const invalid = kind === 'invalid';
    const suffix = kind==='empty' ? '' : !remember.checked ? ' · 不另存草稿' :
      saving ? ' · 暂存中…' : ' · 已暂存草稿';
    const apiHint=kind==='empty' ? '填写 email 和 refresh_token，所有站点共用一份。' :
      invalid ? message : '启动后仅为本次任务暂存邮箱和 RT。';
    hint.textContent = error || (api ? apiHint : message) + suffix;
    hint.className = invalid || error ? 'warning' : kind === 'rt' ? 'valid' : '';
  }
  function refresh() {
    mask();
    const inspected = inspectJSON(input.value);
    input.setAttribute('aria-invalid',String(inspected.kind === 'invalid'));
    updateHint(inspected);
    notify(inspected.kind);
  }
  // 草稿和手动选择仅存于本次扩展会话，关闭暂存会移除已有正文。
  async function update(toggled = false) {
    const id = ++revision;
    const enabled = remember.checked;
    const remove = !enabled || !input.value.trim();
    error = '';
    saving = !remove;
    refresh();
    if (!enabled && !toggled) return;
    writes++;
    try {
      const values = toggled ? {[REMEMBER]:enabled} : {};
      if (remove) {
        await Promise.all([store.remove(CACHE), toggled && store.set(values)]);
      } else {
        await store.set({...values,[CACHE]:input.value});
      }
    } catch {
      if (id !== revision) return;
      error = remove ? '暂存状态未能同步，请重启浏览器清除旧内容。' : '暂存失败，请勿关闭弹窗。';
      if (!remove) {
        remember.checked = false;
        try { await store.remove(CACHE); }
        catch { error = '暂存更新失败，请重启浏览器清除旧内容。'; }
      }
    } finally {
      writes--;
      if (id===revision) {
        saving=false;
        updateHint(inspectJSON(input.value));
      }
    }
  }
  input.addEventListener('input',() => update());
  reveal.addEventListener('click',() => { shown = !shown; mask(); });
  remember.addEventListener('change',() => update(true));
  clear.addEventListener('click',() => {
    input.value = '';
    return update();
  });
  const conceal = () => { shown = false; mask(); };
  const onCache = (changes,area) => {
    if (writes || area !== 'session') return;
    const preferenceChanged = Object.hasOwn(changes,REMEMBER);
    if (preferenceChanged) {
      remember.checked = changes[REMEMBER].newValue !== false;
      shown = false;
      if (!remember.checked || !Object.hasOwn(changes,CACHE)) {
        // 其他弹窗开启暂存时，不能把本地尚未写入的内容标成已保存。
        error = remember.checked && input.value.trim() ? '当前内容尚未暂存，编辑后会自动保存。' : '';
        refresh();
        return;
      }
    }
    if (!remember.checked || !Object.hasOwn(changes,CACHE)) return;
    const value = changes[CACHE].newValue;
    if (!preferenceChanged && (value === input.value || (value === undefined && !input.value))) return;
    input.value = typeof value === 'string' ? value : '';
    error = '';
    shown = false;
    refresh();
  };
  input.disabled = remember.disabled = false;
  refresh();
  function setApi(value) {
    if (api===value) return;
    api=value;
    shown=false;
    refresh();
  }
  function release() {
    if (remember.checked) return;
    input.value='';
    refresh();
  }
  return {conceal,onCache,setApi,release};
}
