export class ApiError extends Error {
  status: number;
  requestId?: string;
  code?: string;
  constructor(status: number, message: string, requestId?: string, code?: string) {
    super(message);
    this.status = status;
    this.requestId = requestId;
    this.code = code;
  }
}

export type ApiInit = { method?: string; body?: unknown; campusId?: string };

export function createApi(deps: {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  onUnauthorized: () => void;
  fetch?: typeof fetch;
}) {
  let signedOut = false;
  return async function api<T = any>(path: string, init: ApiInit = {}): Promise<T> {
    const token = await deps.getToken();
    const res = await (deps.fetch ?? fetch)(`${deps.baseUrl}/api${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.campusId ? { 'x-campus-id': init.campusId } : {}),
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (res.ok) {
      signedOut = false;
      return data as T;
    }
    // One sign-out for a burst of expired-token requests; nothing is retried.
    if (res.status === 401 && !signedOut) {
      signedOut = true;
      deps.onUnauthorized();
    }
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, res.headers.get('X-Request-Id') ?? undefined, data?.code);
  };
}
