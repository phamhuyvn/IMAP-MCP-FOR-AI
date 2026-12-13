import type { ApiError, AuthResponse, ErrorCode } from '@mailgateway/contracts';

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

// Held in memory only; restored from /auth/me after a reload.
let csrfToken = '';

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(method !== 'GET' && csrfToken ? { 'x-csrf-token': csrfToken } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (data as ApiError | null)?.error;
    throw new ApiFailure(response.status, error?.code ?? 'INTERNAL_ERROR', error?.message ?? 'Request failed');
  }
  const session = data as Partial<AuthResponse> | null;
  if (session?.csrf_token) csrfToken = session.csrf_token;
  return data as T;
}
