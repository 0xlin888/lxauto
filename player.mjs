import {playFive} from './chime.mjs';

// 仅接收扩展内部的播放或停止信号，无外部音源和可控播放参数。
let current;
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id !== chrome.runtime.id || message?.target !== 'chime') return false;
  if (message.action === 'silence') {
    current?.stop();
    current=undefined;
    reply({stopped:true});
    return false;
  }
  if (message.action !== 'ring') return false;
  if (!current) current=playFive();
  const active=current;
  active.done.then(played=>{
    if (current===active) current=undefined;
    reply({played});
  });
  return true;
});
