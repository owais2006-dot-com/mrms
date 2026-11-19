export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: { field: string; message: string }[], public requestId?: string) { super(message); }
}

const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };
export const setSessionLostHandler = (fn: () => void) => { onSessionLost = fn; };

async function parse(res: Response) {
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? 'Something went wrong. Please try again.', Array.isArray(e?.details) ? e.details : undefined, e?.requestId);
  }
  return data;
}

let refreshing: Promise<boolean> | null = null;
/** One refresh at a time, shared by concurrent requests. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'mrms' } });
      if (!res.ok) return false;
      setAccessToken((await res.json()).accessToken);
      return true;
    } catch { return false; } finally { setTimeout(() => { refreshing = null; }, 0); }
  })();
  return refreshing;
}

interface Opts { method?: string; body?: unknown | FormData; query?: Record<string, string | number | undefined | null> }

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const qs = opts.query ? new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString() : '';
  const send = () => fetch(`${API_BASE}/api${path}${qs ? '?' + qs : ''}`, {
    method: opts.method ?? 'GET', credentials: 'include',
    headers: { ...(opts.body !== undefined && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), 'X-Requested-With': 'mrms' },
    body: opts.body === undefined ? undefined : opts.body instanceof FormData ? opts.body : JSON.stringify(opts.body),
  }).catch(() => { throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.'); });

  let res = await send();
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    if (await refreshSession()) res = await send(); else { setAccessToken(null); onSessionLost?.(); }
  }
  return parse(res) as Promise<T>;
}

export interface Page<T> { data: T[]; page: number; pageSize: number; total: number }

/** Fetches a protected file (PDF, image, export) with the bearer token and returns it as a Blob. */
export async function apiBlob(path: string, query?: Record<string, string | number | undefined | null>): Promise<Blob> {
  const qs = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString() : '';
  const send = () => fetch(`${API_BASE}/api${path}${qs ? '?' + qs : ''}`, { credentials: 'include', headers: { ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), 'X-Requested-With': 'mrms' } })
    .catch(() => { throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.'); });
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (!res.ok) await parse(res);
  return res.blob();
}
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
