import { describe, expect, it } from 'vitest';
import { ApiSpaceError, createEmptyRequestTemplate } from '@api-space/shared';
import {
  createMockTransport,
  createRedactedHistoryEntry,
  executeDirectFetch,
  normalizeRequest,
  redactHeaders,
  redactUrl,
} from '../src/index.js';

describe('@api-space/transport', () => {
  it('normalizes request with bearer auth, query params, and flags forbidden browser headers', () => {
    const template = createEmptyRequestTemplate();
    template.url = '{{base}}/users';
    template.headers = [
      { id: 'h1', key: 'Accept', value: 'application/json', enabled: true },
      { id: 'h2', key: 'Host', value: 'evil.local', enabled: true },
    ];
    template.auth = { type: 'bearer', token: '{{tok}}' };

    const normalized = normalizeRequest('GET', template, {
      base: 'https://api.example.com',
      tok: 'abc123',
    });

    expect(normalized.url).toBe('https://api.example.com/users');
    expect(normalized.forbiddenBrowserHeaders).toEqual(['Host']);
    expect(normalized.headers).toContainEqual({ key: 'Authorization', value: 'Bearer abc123' });
  });

  it('throws UNRESOLVED_VARIABLES when a variable is missing', () => {
    const template = createEmptyRequestTemplate();
    template.url = 'https://api.example.com/{{missing_id}}';

    expect(() => normalizeRequest('GET', template, {})).toThrowError(ApiSpaceError);
  });

  it('redacts sensitive headers and query parameters in history', () => {
    const headers = redactHeaders([
      { key: 'Authorization', value: 'Bearer secret-token' },
      { key: 'Accept', value: 'application/json' },
    ]);
    expect(headers).toEqual([
      { key: 'Authorization', value: '[REDACTED]' },
      { key: 'Accept', value: 'application/json' },
    ]);

    expect(redactUrl('https://api.test/v1?api_key=secret&page=2')).toBe(
      'https://api.test/v1?api_key=REDACTED&page=2',
    );

    const entry = createRedactedHistoryEntry({
      id: '1',
      workspaceId: 'local',
      requestId: null,
      requestName: 'Test',
      method: 'GET',
      url: 'https://api.test/v1?token=abc',
      requestHeaders: [{ key: 'X-API-Key', value: '123' }],
      status: 200,
      statusText: 'OK',
      durationMs: 42,
      bytes: 128,
      errorCode: null,
    });
    expect(entry.url).toContain('token=REDACTED');
    expect(entry.requestHeaders[0]?.value).toBe('[REDACTED]');
  });

  it('executes direct fetch with credentials omit and redirect error', async () => {
    const template = createEmptyRequestTemplate();
    template.url = 'https://api.example.com/ping';
    const req = normalizeRequest('GET', template, {});

    let capturedInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedInit = init;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
      });
    };

    const res = await executeDirectFetch(req, undefined, mockFetch);
    expect(capturedInit?.credentials).toBe('omit');
    expect(capturedInit?.redirect).toBe('error');
    expect(res.status).toBe(200);
    expect(res.body).toBe('{"ok":true}');
    expect(res.transportMode).toBe('direct');
  });

  it('supports mock transport for offline local testing', async () => {
    const template = createEmptyRequestTemplate();
    template.url = 'https://mock.local/hello';
    const req = normalizeRequest('GET', template, {});
    const transport = createMockTransport(() => ({
      status: 200,
      statusText: 'OK',
      headers: [{ key: 'content-type', value: 'text/plain' }],
      durationMs: 1,
      bytes: 5,
      encoding: 'utf8',
      body: 'hello',
      truncated: false,
    }));

    const res = await transport(req);
    expect(res.transportMode).toBe('mock');
    expect(res.body).toBe('hello');
  });
});
