const page='sound.html';
let creating,revision=0;

export async function soundEnabled() {
  if (!chrome.storage?.local) return false;
  try {return (await chrome.storage.local.get('soundEnabled')).soundEnabled !== false;}
  catch {return false;}
}

async function exists() {
  const contexts=await chrome.runtime.getContexts({
    contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[chrome.runtime.getURL(page)]
  });
  return contexts.length>0;
}

async function openPlayer() {
  if (await exists()) return;
  await chrome.offscreen.createDocument({
    url:page,reasons:['AUDIO_PLAYBACK'],justification:'在工具栏关闭后播放五声本地提醒'
  });
}

function ensurePlayer() {
  // 创建过程中 getContexts 可能已能看到文档，但脚本尚未注册消息监听器。
  creating ??= openPlayer().finally(()=>{creating=undefined;});
  return creating;
}

// 播放由后台管理，通知、录入和下一次缺口检查均无需等待声音结束。
export async function ring() {
  const id=revision;
  try {
    if (!await soundEnabled() || !await chrome.permissions.contains({permissions:['notifications']})) return;
    await ensurePlayer();
    if (id!==revision) return;
    const result=await chrome.runtime.sendMessage({target:'chime',action:'ring'});
    if (id===revision) await chrome.storage.session.set({lastSound:{at:Date.now(),played:result?.played===true}});
  } catch {
    if (id===revision) {
      try {await chrome.storage.session.set({lastSound:{at:Date.now(),played:false}});} catch {}
    }
  }
}

export async function silence() {
  revision++;
  try {if (await exists()) await chrome.runtime.sendMessage({target:'chime',action:'silence'});} catch {}
}
