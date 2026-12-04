/**
 * Strips JSONC comments (`// ...`, `/* ... *\/`, `# ...`) and trailing commas
 * outside of string literals so developers can comment JSON payloads safely.
 */
export function stripJsonComments(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    // Single-line // comment or # comment
    if ((ch === '/' && next === '/') || ch === '#') {
      i += ch === '#' ? 1 : 2;
      while (i < input.length && input[i] !== '\n' && input[i] !== '\r') {
        i += 1;
      }
      continue;
    }

    // Multi-line /* ... */ comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        if (input[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return stripTrailingCommas(out);
}

function stripTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j]!)) j += 1;
      if (input[j] === '}' || input[j] === ']') {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

interface JsoncToken {
  type: 'string' | 'lineComment' | 'blockComment' | 'punct' | 'atom';
  value: string;
  hadNewlineBefore: boolean;
}

function tokenizeJsonc(input: string): JsoncToken[] {
  const tokens: JsoncToken[] = [];
  let i = 0;
  let hadNewlineBefore = false;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '\n' || ch === '\r') {
      hadNewlineBefore = true;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }

    const next = input[i + 1];
    if ((ch === '/' && next === '/') || ch === '#') {
      const start = i;
      i += ch === '#' ? 1 : 2;
      while (i < input.length && input[i] !== '\n' && input[i] !== '\r') i += 1;
      tokens.push({ type: 'lineComment', value: input.slice(start, i).trimEnd(), hadNewlineBefore });
      hadNewlineBefore = false;
      continue;
    }

    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i = Math.min(i + 2, input.length);
      tokens.push({ type: 'blockComment', value: input.slice(start, i), hadNewlineBefore });
      hadNewlineBefore = false;
      continue;
    }

    if (ch === '"') {
      const start = i;
      i += 1;
      let escaped = false;
      while (i < input.length) {
        const c = input[i]!;
        i += 1;
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') break;
      }
      tokens.push({ type: 'string', value: input.slice(start, i), hadNewlineBefore });
      hadNewlineBefore = false;
      continue;
    }

    if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === ':' || ch === ',') {
      tokens.push({ type: 'punct', value: ch, hadNewlineBefore });
      hadNewlineBefore = false;
      i += 1;
      continue;
    }

    const start = i;
    while (
      i < input.length &&
      !/[\s{}\[\]:,"]/.test(input[i]!) &&
      !(input[i] === '/' && (input[i + 1] === '/' || input[i + 1] === '*')) &&
      input[i] !== '#'
    ) {
      i += 1;
    }
    tokens.push({ type: 'atom', value: input.slice(start, i), hadNewlineBefore });
    hadNewlineBefore = false;
  }

  return tokens;
}

/**
 * Formats JSONC while preserving `//`, `/* ... *\/`, and `#` comments
 * both inside and outside `{}` / `[]` blocks.
 */
export function formatJsonWithComments(input: string, indentSize = 2): string {
  const stripped = stripJsonComments(input).trim();
  if (!stripped) {
    return input
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .join('\n')
      .trim();
  }

  // Validate JSON structure before formatting
  JSON.parse(stripped);

  const tokens = tokenizeJsonc(input);
  const indent = (d: number) => ' '.repeat(Math.max(0, d) * indentSize);
  let out = '';
  let depth = 0;
  let atLineStart = true;

  const ensureNewline = () => {
    if (!atLineStart) {
      out += '\n';
      atLineStart = true;
    }
  };

  const writeIndentIfNeeded = () => {
    if (atLineStart) {
      out += indent(depth);
      atLineStart = false;
    }
  };

  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    const next = tokens[idx + 1];

    if (tok.type === 'lineComment' || tok.type === 'blockComment') {
      if (!atLineStart && !tok.hadNewlineBefore) {
        out += ` ${tok.value}`;
        ensureNewline();
      } else {
        ensureNewline();
        writeIndentIfNeeded();
        out += tok.value;
        ensureNewline();
      }
      continue;
    }

    if (tok.type === 'punct' && (tok.value === '{' || tok.value === '[')) {
      const closing = tok.value === '{' ? '}' : ']';
      if (next?.type === 'punct' && next.value === closing) {
        writeIndentIfNeeded();
        out += `${tok.value}${closing}`;
        idx += 1;
        continue;
      }
      writeIndentIfNeeded();
      out += tok.value;
      depth += 1;
      ensureNewline();
      continue;
    }

    if (tok.type === 'punct' && (tok.value === '}' || tok.value === ']')) {
      depth = Math.max(0, depth - 1);
      ensureNewline();
      writeIndentIfNeeded();
      out += tok.value;
      continue;
    }

    if (tok.type === 'punct' && tok.value === ':') {
      out += ': ';
      atLineStart = false;
      continue;
    }

    if (tok.type === 'punct' && tok.value === ',') {
      out += ',';
      atLineStart = false;
      const nextIsInlineComment =
        next && (next.type === 'lineComment' || next.type === 'blockComment') && !next.hadNewlineBefore;
      if (!nextIsInlineComment) {
        ensureNewline();
      }
      continue;
    }

    writeIndentIfNeeded();
    out += tok.value;
  }

  return out.trimEnd();
}
