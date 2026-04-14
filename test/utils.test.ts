import { describe, it, expect } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { formatApiError } from '../src/core/utils.js';

function makeAxiosError(opts: {
  response?: { status: number; statusText?: string; data?: any };
  request?: boolean;
  code?: string;
  message?: string;
}): AxiosError {
  const error = new AxiosError(
    opts.message ?? 'request failed',
    opts.code,
    undefined,
    opts.request ? {} : undefined,
    opts.response
      ? ({
          status: opts.response.status,
          statusText: opts.response.statusText ?? '',
          data: opts.response.data,
          headers: {},
          config: { headers: new AxiosHeaders() },
        } as any)
      : undefined,
  );
  return error;
}

describe('formatApiError', () => {
  // --- response errors ---

  it('formats response error with string body', () => {
    const err = makeAxiosError({
      response: { status: 400, statusText: 'Bad Request', data: 'invalid input' },
    });
    const msg = formatApiError(err);
    expect(msg).toContain('Status 400');
    expect(msg).toContain('Bad Request');
    expect(msg).toContain('invalid input');
  });

  it('formats response error with JSON body', () => {
    const err = makeAxiosError({
      response: { status: 422, statusText: 'Unprocessable', data: { error: 'bad field' } },
    });
    const msg = formatApiError(err);
    expect(msg).toContain('Status 422');
    expect(msg).toContain('"error":"bad field"');
  });

  it('truncates long response bodies to 500 chars', () => {
    const longBody = 'x'.repeat(600);
    const err = makeAxiosError({
      response: { status: 500, data: longBody },
    });
    const msg = formatApiError(err);
    expect(msg).toContain('...');
    // The response portion should be around 500 chars + "..."
    expect(msg.length).toBeLessThan(600);
  });

  it('handles response with no body', () => {
    const err = makeAxiosError({
      response: { status: 204, data: null },
    });
    const msg = formatApiError(err);
    expect(msg).toContain('No response body received');
  });

  it('handles missing statusText', () => {
    const err = makeAxiosError({
      response: { status: 500, statusText: '', data: 'err' },
    });
    const msg = formatApiError(err);
    expect(msg).toContain('Status text not available');
  });

  // --- network errors ---

  it('formats network error with no response', () => {
    const err = makeAxiosError({ request: true });
    const msg = formatApiError(err);
    expect(msg).toContain('Network Error');
    expect(msg).toContain('No response received');
  });

  it('includes error code for network errors', () => {
    const err = makeAxiosError({ request: true, code: 'ECONNREFUSED' });
    const msg = formatApiError(err);
    expect(msg).toContain('ECONNREFUSED');
  });

  // --- setup errors ---

  it('formats request setup error', () => {
    const err = makeAxiosError({ message: 'Invalid URL' });
    const msg = formatApiError(err);
    expect(msg).toContain('Request Setup Error');
    expect(msg).toContain('Invalid URL');
  });
});
