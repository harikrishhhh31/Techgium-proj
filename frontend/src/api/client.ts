export const API_BASE = (import.meta as any).env?.VITE_API_BASE || '/api';

const AUTH_API = '/auth/v1';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
let loginRedirectStarted = false;

function redirectToLogin() {
  if (loginRedirectStarted) return;
  loginRedirectStarted = true;
  window.location.assign(`${API_BASE}${AUTH_API}/login`);
}

export class ApiError extends Error {
  readonly status: number;
  readonly detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export type WorkspaceRole = 'change_manager' | 'planner' | 'resource_manager';

function getSession(signal?: AbortSignal) {
  return request<{ sub: string; roles: string[]; csrf_token: string; workspace_role?: WorkspaceRole }>(
    `${AUTH_API}/session`, { signal },
  );
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body !== undefined && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  const method = options.method?.toUpperCase() ?? 'GET';
  if (!SAFE_METHODS.has(method)) {
    const session = await getSession(options.signal ?? undefined);
    headers.set('X-CSRF-Token', session.csrf_token);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'same-origin',
    headers,
  });
  if (!res.ok) {
    if (res.status === 401) redirectToLogin();
    let msg = `Request failed (${res.status})`;
    let detail: unknown;
    try {
      const body = await res.json();
      detail = body.detail;
      if (typeof detail === 'string') msg = detail;
    } catch {}
    throw new ApiError(res.status, msg, detail);
  }
  return res.status === 204 ? undefined as T : res.json();
}

export const api = {
  session: getSession,
  logout: async () => {
    await request<void>(`${AUTH_API}/logout`, { method: 'POST' });
    redirectToLogin();
  },
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  put: <T>(path: string, body: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  upload: <T>(path: string, file: File, mapping?: Record<string, string>) => {
    const body = new FormData();
    body.append('file', file);
    if (mapping) body.append('mapping', JSON.stringify(mapping));
    return request<T>(path, { method: 'POST', body });
  },
  post: <T>(path: string, body?: any) => request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
};
