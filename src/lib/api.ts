export type ApiResult<T = any> = { ok: boolean; error?: string; code?: string; data?: T; [key: string]: any };

export async function api<T = any>(url: string, options: RequestInit = {}): Promise<ApiResult<T>> {
  try {
    const resp = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const body = await resp.json().catch(() => null);
    // 服务端统一返回 { ok }；非标准响应补上错误信息，避免调用方拿到 undefined
    if (body && typeof body === 'object' && 'ok' in body) return body as ApiResult<T>;
    return { ok: false, error: `HTTP ${resp.status}${body?.error ? `：${body.error}` : ''}` } as ApiResult<T>;
  } catch (err: any) {
    return { ok: false, error: err?.message || '网络请求失败' };
  }
}

export const post = <T = any>(url: string, data?: any) => api<T>(url, { method: 'POST', body: JSON.stringify(data ?? {}) });
export const put = <T = any>(url: string, data?: any) => api<T>(url, { method: 'PUT', body: JSON.stringify(data ?? {}) });
export const del = <T = any>(url: string) => api<T>(url, { method: 'DELETE' });

export interface CommandDef {
  id: string;
  title: string;
  label: string;
  group: string;
  groupLabel: string;
  access: 'read' | 'write';
  risk: string;
  summary: string;
  flags: { flag: string; type: string; description: string; internal: boolean }[];
}
