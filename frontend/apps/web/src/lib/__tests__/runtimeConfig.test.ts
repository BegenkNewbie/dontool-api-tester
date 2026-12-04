import { beforeEach, describe, expect, it } from 'vitest';
import {
  getAllowInsecureTls,
  getRecentServerHosts,
  getServerHost,
  normalizeServerHost,
  removeRecentServerHost,
  setAllowInsecureTls,
  setServerHost,
} from '../runtimeConfig.js';

describe('runtimeConfig', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
    });
  });

  it('normalizes valid http/https server hosts and strips trailing slashes', () => {
    expect(normalizeServerHost('http://192.168.1.10:8080/')).toBe('http://192.168.1.10:8080');
    expect(normalizeServerHost('192.168.1.10:8080')).toBe('http://192.168.1.10:8080');
    expect(normalizeServerHost('https://api.company.com/sub/')).toBe('https://api.company.com/sub');
  });

  it('rejects empty or non-http schemes', () => {
    expect(() => normalizeServerHost('   ')).toThrow();
    expect(() => normalizeServerHost('ftp://example.com')).toThrow();
  });

  it('persists active host, recent hosts (deduplicated), and insecure TLS flag', () => {
    setServerHost('http://192.168.1.10:8080/');
    setServerHost('https://api.company.com');
    setServerHost('http://192.168.1.10:8080');

    expect(getServerHost()).toBe('http://192.168.1.10:8080');
    expect(getRecentServerHosts()).toEqual(['http://192.168.1.10:8080', 'https://api.company.com']);

    removeRecentServerHost('https://api.company.com');
    expect(getRecentServerHosts()).toEqual(['http://192.168.1.10:8080']);

    expect(getAllowInsecureTls()).toBe(false);
    setAllowInsecureTls(true);
    expect(getAllowInsecureTls()).toBe(true);
  });
});
