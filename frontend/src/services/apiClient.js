const DEFAULT_API_BASE_URL = 'http://localhost:8000/api/v1';
export const DEFAULT_TIMEOUT_MS = 15000;
export const CREATE_COMPLAINT_TIMEOUT_MS = 45000;

// DRF session token is memory-only; never write it to local/session storage.
let apiAuthToken = '';

export function setApiAuthToken(token) {
  apiAuthToken = typeof token === 'string' ? token.trim() : '';
}

export function clearApiAuthToken() {
  apiAuthToken = '';
}

export class ApiError extends Error {
  constructor({ status, code, message, details = null, retryAfterSeconds = null, payload = null }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'API_ERROR';
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
    this.payload = payload;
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

function formatDetails(details) {
  if (!details || typeof details !== 'object') return '';
  const entries = Object.entries(details).filter(
    ([key]) => !['current_state', 'expected_state', 'notification_retry_available'].includes(key)
  );
  if (entries.length === 0) return '';
  return entries
    .map(([field, val]) => `${field}: ${Array.isArray(val) ? val.join(', ') : String(val)}`)
    .join(' | ');
}

function buildHttpErrorMessage(status, code, rawMessage, details, retryAfterSeconds) {
  if (status === 401) {
    return rawMessage || 'Authentication required (401). Please provide valid credentials.';
  }
  if (status === 403) {
    return (
      rawMessage ||
      'Approval authorization denied (403). Enter a valid X-Approval-Token in memory or verify backend approval settings.'
    );
  }
  if (status === 409) {
    if (code === 'DUPLICATE_WORK_ORDER') {
      return rawMessage || 'Duplicate work order detected (409). An existing work order already covers this location.';
    }
    const current = details?.current_state ? ` (current state: ${details.current_state})` : '';
    return `${rawMessage || 'State conflict (409).'}${current}`;
  }
  if (status === 429) {
    const waitHint = retryAfterSeconds ? ` Try again in ${retryAfterSeconds}s.` : '';
    return `${rawMessage || 'Too many requests (429).'}${waitHint}`;
  }
  if (status === 503) {
    return rawMessage || 'Service temporarily unavailable or database degraded (503).';
  }
  const detailSuffix = formatDetails(details);
  if (detailSuffix && rawMessage && !rawMessage.includes(detailSuffix)) {
    return `${rawMessage} (${detailSuffix})`;
  }
  return rawMessage || `Request failed with HTTP ${status}.`;
}

export async function apiRequest(
  path,
  {
    method = 'GET',
    body,
    headers = {},
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries = 0,
    allowStatus = [],
  } = {}
) {
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  const isIdempotentGet = method.toUpperCase() === 'GET';
  const maxAttempts = isIdempotentGet ? Math.max(1, retries + 1) : 1;

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };
  const normalizedPath = path.replace(/\\/+$/, '');
  const isTokenLoginRequest = normalizedPath.endsWith('/auth/token');
  if (apiAuthToken && !isTokenLoginRequest && !requestHeaders.Authorization) {
    requestHeaders.Authorization = `Token ${apiAuthToken}`;
  }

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

    if (!response.ok && !allowStatus.includes(response.status)) {
      const errPayload = parsed?.error || {};
      const retryAfterRaw = response.headers?.get?.('Retry-After');
      const retryAfterNum = retryAfterRaw ? Number(retryAfterRaw) : null;
      const retryAfterSeconds = Number.isFinite(retryAfterNum) && retryAfterNum > 0 ? retryAfterNum : null;

      const errorCode = errPayload.code || `HTTP_${response.status}`;
      const apiErr = new ApiError({
        status: response.status,
        code: errorCode,
        message: buildHttpErrorMessage(
          response.status,
          errorCode,
          errPayload.message || response.statusText,
          errPayload.details ?? null,
          retryAfterSeconds
        ),
        details: errPayload.details ?? parsed ?? null,
        retryAfterSeconds,
        payload: parsed,
      });

      // Retry only idempotent GETs on transient 502/504 (do not mask 503 if caller wants immediate state or after final retry)
      if (isIdempotentGet && (response.status === 502 || response.status === 504) && attempt < maxAttempts - 1) {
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
