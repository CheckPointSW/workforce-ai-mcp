import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SessionManager } from '../src/core/session.js';

const mockFetch = vi.fn().mockResolvedValue({
  ok: true,
  json: async () => ({ success: true, data: { token: 'jwt-123', expiresIn: 3600 } }),
});
vi.stubGlobal('fetch', mockFetch);

describe('SessionManager', () => {
  let sm: SessionManager;

  beforeEach(() => {
    sm = new SessionManager();
    vi.useFakeTimers();
    mockFetch.mockClear();
  });

  afterEach(() => {
    sm.disconnect();
    vi.useRealTimers();
  });

  // --- baseUrl ---

  it('baseUrl defaults to gateway when no override', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key');
    expect(sm.baseUrl).toBe('https://gw.example.com');
  });

  it('baseUrl returns override when provided', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key', 'http://localhost:8080');
    expect(sm.baseUrl).toBe('http://localhost:8080');
  });

  it('normalizes gateway to origin (strips path)', async () => {
    await sm.connect('https://gw.example.com/some/path', 'id', 'key');
    expect(sm.baseUrl).toBe('https://gw.example.com');
  });

  it('normalizes override to origin (strips path)', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key', 'http://localhost:8080/some/path');
    expect(sm.baseUrl).toBe('http://localhost:8080');
  });

  // --- authToken ---

  it('authToken returns the JWT after connect', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key');
    expect(sm.authToken).toBe('jwt-123');
  });

  it('authToken throws before connect', () => {
    expect(() => sm.authToken).toThrow('JWT token is not set');
  });

  // --- auth always hits real gateway ---

  it('auth POSTs to the real gateway, not the override', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key', 'http://localhost:8080');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://gw.example.com/auth/external',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('sends clientId and accessKey in auth body', async () => {
    await sm.connect('https://gw.example.com', 'cid', 'akey');
    const call = mockFetch.mock.calls[0];
    const body = JSON.parse(call[1].body);
    expect(body).toEqual({ clientId: 'cid', accessKey: 'akey' });
  });

  // --- login failure ---

  it('throws on failed login (non-ok response)', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ success: false, message: 'bad creds' }),
    });
    await expect(sm.connect('https://gw.example.com', 'id', 'key')).rejects.toThrow(
      'CI login failed (401)',
    );
  });

  it('throws on failed login (success: false)', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: false }),
    });
    await expect(sm.connect('https://gw.example.com', 'id', 'key')).rejects.toThrow(
      'CI login failed',
    );
  });

  // --- token refresh ---

  it('schedules token refresh and re-authenticates', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Advance past refresh delay (3600 - 30 = 3570s)
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: { token: 'jwt-refreshed', expiresIn: 3600 } }),
    });
    await vi.advanceTimersByTimeAsync(3570 * 1000);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(sm.authToken).toBe('jwt-refreshed');
  });

  it('uses default expiresIn of 1800 when not provided', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: { token: 'tok' } }),
    });
    await sm.connect('https://gw.example.com', 'id', 'key');

    // Should refresh at 1800 - 30 = 1770s
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: { token: 'tok2', expiresIn: 1800 } }),
    });
    await vi.advanceTimersByTimeAsync(1770 * 1000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  // --- disconnect ---

  it('disconnect clears token and stops refresh', async () => {
    await sm.connect('https://gw.example.com', 'id', 'key');
    sm.disconnect();
    expect(() => sm.authToken).toThrow('JWT token is not set');

    // Advancing timers should NOT trigger another fetch
    await vi.advanceTimersByTimeAsync(4000 * 1000);
    expect(mockFetch).toHaveBeenCalledTimes(1); // only initial
  });
});
