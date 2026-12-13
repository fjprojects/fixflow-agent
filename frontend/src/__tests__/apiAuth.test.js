import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, clearApiAuthToken, setApiAuthToken } from '../services/apiClient';

describe('API authentication token handling', () => {
  beforeEach(() => {
    clearApiAuthToken();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => null },
      text: async () => JSON.stringify({ ok: true }),
    });
  });

  afterEach(() => {
    clearApiAuthToken();
    vi.restoreAllMocks();
  });

  it('attaches the in-memory DRF token to protected API requests', async () => {
    setApiAuthToken('test-session-token');

    await apiRequest('/complaints/');

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][1].headers.Authorization).toBe('Token test-session-token');
  });

  it('does not attach an existing token to the credential exchange endpoint', async () => {
    setApiAuthToken('old-session-token');

    await apiRequest('/auth/token/', {
      method: 'POST',
      body: { username: 'operator', password: 'example-password' },
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });
});
