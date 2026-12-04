import { describe, expect, it } from 'vitest';
import {
  applyResponseExtractors,
  buildResolvedUrl,
  buildVariableMap,
  createEmptyRequestTemplate,
  detectLiteralSecrets,
  extractJsonPath,
  formatJsonWithComments,
  RequestTemplateSchema,
  stripJsonComments,
  substituteVariables,
} from '../src/index.js';

describe('@api-space/shared', () => {
  it('substitutes variables in a single pass without recursive expansion', () => {
    const vars = {
      base_url: 'https://api.example.com',
      nested: '{{secret}}',
      secret: 'should-not-expand',
    };

    const result = substituteVariables('{{base_url}}/items?v={{nested}}&m={{missing}}', vars);
    expect(result.resolved).toBe('https://api.example.com/items?v={{secret}}&m={{missing}}');
    expect(result.unresolved).toEqual(['missing']);
  });

  it('applies personal override precedence over shared variables', () => {
    const map = buildVariableMap(
      [
        { id: '1', key: 'base_url', value: 'https://shared.local', enabled: true },
        { id: '2', key: 'disabled_var', value: 'x', enabled: false },
      ],
      [{ id: '3', key: 'base_url', value: 'https://personal.local', enabled: true }],
    );

    expect(map).toEqual({ base_url: 'https://personal.local' });
  });

  it('preserves duplicate query params and encodes contextually', () => {
    const built = buildResolvedUrl(
      '{{base_url}}/search',
      [
        { id: 'p1', key: 'tag', value: 'a b', enabled: true },
        { id: 'p2', key: 'tag', value: 'c&d', enabled: true },
        { id: 'p3', key: 'skip', value: '1', enabled: false },
      ],
      { type: 'apiKey', key: 'api_key', value: '{{key}}', in: 'query' },
      { base_url: 'https://api.test', key: 'k123' },
    );

    expect(built.unresolved).toEqual([]);
    expect(built.url).toBe('https://api.test/search?tag=a%20b&tag=c%26d&api_key=k123');
  });

  it('detects literal secrets in auth and headers while allowing placeholders', () => {
    const template = createEmptyRequestTemplate();
    template.auth = { type: 'bearer', token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig' };
    template.headers = [{ id: 'h1', key: 'X-API-Key', value: 'sk-1234567890abcdef1234', enabled: true }];

    const warnings = detectLiteralSecrets(template);
    expect(warnings.length).toBe(2);

    template.auth = { type: 'bearer', token: '{{access_token}}' };
    template.headers = [{ id: 'h1', key: 'X-API-Key', value: '{{api_key}}', enabled: true }];
    expect(detectLiteralSecrets(template)).toEqual([]);
  });

  it('validates RequestTemplateSchema', () => {
    const parsed = RequestTemplateSchema.safeParse(createEmptyRequestTemplate());
    expect(parsed.success).toBe(true);
  });

  it('safely extracts JSON paths and blocks prototype pollution', () => {
    const payload = { DATA: { ACCESS_TOKEN: 'tok-999', ITEMS: [{ CODE: 'A1' }] } };
    expect(extractJsonPath(payload, 'DATA.ACCESS_TOKEN')).toBe('tok-999');
    expect(extractJsonPath(payload, '$.DATA.ITEMS[0].CODE')).toBe('A1');
    expect(extractJsonPath(payload, '__proto__.polluted')).toBeUndefined();

    const extracted = applyResponseExtractors(JSON.stringify(payload), [
      { id: '1', jsonPath: 'DATA.ACCESS_TOKEN', targetVar: 'token', enabled: true },
      { id: '2', jsonPath: 'DATA.MISSING', targetVar: 'skip', enabled: true },
      { id: '3', jsonPath: 'DATA.ITEMS[0].CODE', targetVar: 'code', enabled: false },
    ]);
    expect(extracted).toEqual([{ targetVar: 'token', value: 'tok-999' }]);
  });

  it('strips //, /* */, and # comments plus trailing commas while preserving strings', () => {
    const raw = `{
      // single line comment
      "url": "https://example.com/a//b#c",
      /* multi-line
         comment */
      "note": "/* keep */",
      # hash comment
      "emp_id": "DO130807",
      // "emp_id": "DO160211",
    }`;
    const parsed = JSON.parse(stripJsonComments(raw)) as Record<string, string>;
    expect(parsed).toEqual({
      url: 'https://example.com/a//b#c',
      note: '/* keep */',
      emp_id: 'DO130807',
    });
  });

  it('formats JSONC while preserving comments inside and outside blocks', () => {
    const raw = `// Info header comment\n{\n// inside comment\n"a":1,"b":[1,2], // inline note\n/* block */\n"c":"ok"\n}\n// trailing info`;
    const formatted = formatJsonWithComments(raw);
    expect(formatted).toContain('// Info header comment');
    expect(formatted).toContain('  // inside comment');
    expect(formatted).toContain('  "a": 1,');
    expect(formatted).toContain('// inline note');
    expect(formatted).toContain('  /* block */');
    expect(formatted).toContain('// trailing info');
    expect(() => formatJsonWithComments('{ invalid json')).toThrow();
  });
});
