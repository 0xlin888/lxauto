// 用音频时钟一次排好五声，避免后台定时器延迟改变间隔。
export function playFive() {
  let context, resolve, finished = false, ended = 0;
  const tones = [];
  const done = new Promise(r => { resolve = r; });
  const timeout = setTimeout(() => finish(false), 6000);

  function finish(ok) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    for (const [source, gain] of tones) {
      source.onended = null;
      if (!ok) {
        try { source.stop(); } catch {}
      }
      try { source.disconnect(); } catch {}
      try { gain.disconnect(); } catch {}
    }
    tones.length = 0;
    if (context) {
      context.onstatechange = null;
      if (context.state !== 'closed') {
        try { Promise.resolve(context.close()).catch(() => {}); } catch {}
      }
    }
    resolve(ok);
  }

  async function play() {
    context = new AudioContext();
    if (context.state === 'suspended') await context.resume();
    if (finished) return;
    if (context.state !== 'running') return finish(false);
    context.onstatechange = () => {
      if (context.state !== 'running') finish(false);
    };
    const first = context.currentTime + 0.04;
    for (let i = 0; i < 5; i++) {
      const source = context.createOscillator();
      const gain = context.createGain();
      tones.push([source, gain]);
      const start = first + i * 0.7;
      source.type = 'sine';
      source.frequency.value = 880;
      source.connect(gain);
      gain.connect(context.destination);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.32);
      gain.gain.linearRampToValueAtTime(0, start + 0.34);
      source.onended = () => {
        if (++ended === 5) finish(context.state === 'running');
      };
      source.start(start);
      source.stop(start + 0.34);
    }
  }

  play().catch(() => finish(false));
  return { done, stop: () => finish(false) };
}
