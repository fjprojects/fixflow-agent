const DEFAULT_API_BASE_URL = 'http://localhost:8000/api/v1';

export class ApiError extends Error {
  constructor({ status, code, message, details = null }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'API_ERROR';
    this.details = details;
  }
}

export function getApiBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return (configured && configured.trim() ? configured.trim() : DEFAULT_API_BASE_URL).replace(/\/+$/, '');
}

export async function apiRequest(path, { method = 'GET', body, headers = {}, signal } = {}) {
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (networkErr) {
    if (networkErr?.name === 'AbortError') throw networkErr;
    throw new ApiError({
      status: 0,
      code: 'NETWORK_UNREACHABLE',
      message: 'Unable to reach the FixFlow backend API.',
      details: { cause: networkErr?.message || 'Network error' },
    });
  }

  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }

  if (!response.ok) {
    const errPayload = parsed?.error || {};
    throw new ApiError({
      status: response.status,
      code: errPayload.code || `HTTP_${response.status}`,
      message: errPayload.message || response.statusText || 'Request failed',
      details: errPayload.details ?? parsed ?? null,
    });
  }

  return parsed;
}

export function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
