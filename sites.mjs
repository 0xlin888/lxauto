// 固定用户看到的列表顺序。只监测当时的选择，新出现或更名的站点不自动加入。
export function selection(channels, requested) {
  if (!Array.isArray(requested) || !requested.length || requested.length > channels.length) return null;
  const wanted = new Map(requested.map(c => [c?.key, c?.name]));
  if (wanted.size !== requested.length) return null;
  const selected = channels.filter(c => wanted.get(c.key) === c.name && !c.name.includes('氦'));
  if (selected.length !== requested.length || selected.some(c =>
    channels.filter(other => other.name === c.name).length !== 1)) return null;
  return selected.map(({key,name}) => ({key,name}));
}

export function supports(channel, format) {
  if (!channel.json || channel.name?.includes('氦')) return false;
  if (format === 'rt') return !!channel.rt;
  if (format === 'otherJson') return !channel.rt;
  return !format || format === 'json';
}

// 按开始时的顺序选本次新开放的站点。已开放站点仍会显示，但不重复弹窗。
export function openings(channels, plan) {
  const previous = new Set(plan.available || []);
  const available = [];
  let first = null, found = 0, compatible = 0;
  for (const site of plan.sites) {
    const c = channels.find(c => c.key === site.key && c.name === site.name);
    if (!c || channels.filter(other => other.name === c.name).length !== 1) continue;
    found++;
    if (!supports(c,plan.format)) continue;
    compatible++;
    if (!c.open) continue;
    available.push(site.key);
    if (!first && !previous.has(site.key)) first = site;
  }
  return {first, available, found, compatible};
}
