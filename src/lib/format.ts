export function compact(n: number | string | undefined | null): string {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return '0';
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(1)}亿`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)}万`;
  return String(v);
}

export function dateText(value: any): string {
  if (!value) return '—';
  const n = Number(value);
  const d = Number.isFinite(n) && n > 0 ? new Date(n < 1e11 ? n * 1000 : n) : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function truncate(text: string, max = 80): string {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function downloadJson(data: any, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * CLI 返回层层嵌套（result.data.data.data.UserInfo.Nickname），层级还随命令变化。
 * 逐层下钻按候选字段名取值，避免页面直接读 undefined 后整块显示「—」。
 */
export function deepPick(node: any, keys: string[], depth = 0): any {
  if (!node || typeof node !== 'object' || depth > 6) return undefined;
  for (const key of keys) {
    const value = node[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  for (const child of ['data', 'UserInfo', 'result', 'BaseInfo']) {
    if (node[child] && typeof node[child] === 'object') {
      const hit = deepPick(node[child], keys, depth + 1);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/** 从任意层级取出头像链接 */
export function avatarOf(node: any): string {
  const raw = deepPick(node, ['AvatarLarger', 'AvatarThumb', 'Avatar', 'avatar_larger', 'avatar']);
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw.url_list)) return String(raw.url_list[0] || '');
  if (Array.isArray(raw.urlList)) return String(raw.urlList[0] || '');
  return String(raw.uri || raw.url || '');
}
