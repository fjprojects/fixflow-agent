const DEFAULT_API_BASE_URL = 'http://localhost:8000/api/v1';
export const DEFAULT_TIMEOUT_MS = 15000;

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

function combineSignals(externalSignal, timeoutSignal) {
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  externalSignal.addEventListener('abort', abort, { once: true });
  timeoutSignal.addEventListener('abort', abort, { once: true });
  return controller.signal;
}

export async function apiRequest(
  path,
  { method = 'GET', body, headers = {}, signal, timeoutMs = DEFAULT_TIMEOUT_MS, retries = 0 } = {}
) {
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  const isIdempotentGet = method.toUpperCase() === 'GET';
  const maxAttempts = isIdempotentGet ? Math.max(1, retries + 1) : 1;

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const combinedSignal = combineSignals(signal, timeoutController.signal);

    let response;
    try {
      response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: combinedSignal,
      });
    } catch (networkErr) {
      clearTimeout(timer);
      if (signal?.aborted) {
        throw networkErr;
      }
      if (timeoutController.signal.aborted) {
        lastError = new ApiError({
          status: 408,
          code: 'REQUEST_TIMEOUT',
          message: `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
          details: { path, timeoutMs },
        });
      } else {
        lastError = new ApiError({
          status: 0,
          code: 'NETWORK_UNREACHABLE',
          message: 'Unable to reach the FixFlow backend API.',
          details: { cause: networkErr?.message || 'Network error' },
        });
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      throw lastError;
    }

    clearTimeout(timer);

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
      const apiErr = new ApiError({
        status: response.status,
        code: errPayload.code || `HTTP_${response.status}`,
        message: errPayload.message || response.statusText || 'Request failed',
        details: errPayload.details ?? parsed ?? null,
      });
      if (isIdempotentGet && response.status >= 500 && attempt < maxAttempts - 1) {
        lastError = apiErr;
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      throw apiErr;
    }

    return parsed;
  }

  throw lastError;
}

export function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
