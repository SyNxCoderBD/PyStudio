import { PYTHON_KEYWORDS, PYTHON_BUILTINS } from '../constants/python';
import { SyntaxErrorInfo } from '../types';

export function escapeHTML(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function getErrorCharRange(
  code: string,
  error: SyntaxErrorInfo
): { start: number; end: number; message: string; errorType: string } | null {
  if (!code || !error || !error.line) return null;

  const lines = code.split('\n');
  const targetLineIdx = Math.max(0, Math.min(lines.length - 1, error.line - 1));

  let lineStartPos = 0;
  for (let i = 0; i < targetLineIdx; i++) {
    lineStartPos += lines[i].length + 1; // + 1 for \n
  }

  const lineContent = lines[targetLineIdx] || '';

  // Python AST offset is 1-indexed
  let colStart = (error.column !== undefined && error.column !== null) ? error.column - 1 : 0;
  colStart = Math.max(0, Math.min(lineContent.length, colStart));

  let colEnd = colStart + 1;

  if (error.endLine && error.endLine === error.line && error.endColumn) {
    colEnd = Math.max(colStart + 1, Math.min(lineContent.length, error.endColumn - 1));
  } else {
    // If colStart is at end of line (e.g. missing colon after `def foo()`)
    if (colStart >= lineContent.length) {
      const trimmedEnd = lineContent.trimEnd();
      if (trimmedEnd.length > 0) {
        // Highlight last token or last 2 chars
        const lastWordMatch = trimmedEnd.match(/(\S+)$/);
        if (lastWordMatch && lastWordMatch.index !== undefined) {
          colStart = lastWordMatch.index;
          colEnd = trimmedEnd.length;
        } else {
          colStart = Math.max(0, trimmedEnd.length - 1);
          colEnd = trimmedEnd.length;
        }
      } else {
        colStart = 0;
        colEnd = Math.max(1, lineContent.length);
      }
    } else {
      // Find token or word length from colStart
      const remaining = lineContent.slice(colStart);
      const tokenMatch = remaining.match(/^[a-zA-Z0-9_]+|^[^\s\w]+|^\s+/);
      if (tokenMatch && tokenMatch[0].length > 0) {
        colEnd = colStart + tokenMatch[0].length;
      } else {
        colEnd = Math.min(lineContent.length, colStart + 1);
      }
    }
  }

  if (colEnd <= colStart) {
    colEnd = colStart + 1;
  }

  return {
    start: lineStartPos + colStart,
    end: Math.min(code.length, lineStartPos + colEnd),
    message: error.message || 'Syntax error',
    errorType: error.errorType || 'SyntaxError'
  };
}

export function highlightPythonCode(
  code: string,
  syntaxError?: SyntaxErrorInfo | null
): string {
  if (!code) return '';

  const errorRange = syntaxError ? getErrorCharRange(code, syntaxError) : null;
  const errorTitle = errorRange
    ? escapeHTML(`${errorRange.errorType}: ${errorRange.message}`)
    : '';

  const renderSegment = (text: string, segStart: number, className?: string): string => {
    if (!text) return '';
    const segEnd = segStart + text.length;

    // No error overlap
    if (!errorRange || segEnd <= errorRange.start || segStart >= errorRange.end) {
      const esc = escapeHTML(text);
      return className ? `<span class="${className}">${esc}</span>` : esc;
    }

    // Overlap exists -> Split into before, overlap, after
    let result = '';
    const overlapStart = Math.max(segStart, errorRange.start) - segStart;
    const overlapEnd = Math.min(segEnd, errorRange.end) - segStart;

    // 1. Before error overlap
    if (overlapStart > 0) {
      const beforeText = escapeHTML(text.slice(0, overlapStart));
      result += className ? `<span class="${className}">${beforeText}</span>` : beforeText;
    }

    // 2. Erroneous overlap segment (with squiggly underline & title)
    if (overlapEnd > overlapStart) {
      const errText = escapeHTML(text.slice(overlapStart, overlapEnd));
      const squigglyClass = className ? `${className} syntax-error-squiggly` : 'syntax-error-squiggly';
      result += `<span class="${squigglyClass}" title="${errorTitle}">${errText}</span>`;
    }

    // 3. After error overlap
    if (overlapEnd < text.length) {
      const afterText = escapeHTML(text.slice(overlapEnd));
      result += className ? `<span class="${className}">${afterText}</span>` : afterText;
    }

    return result;
  };

  let html = '';
  let cursor = 0;

  const fullRegex = /#.*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@[a-zA-Z_][a-zA-Z0-9_]*|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b(?:def|class)\s+[a-zA-Z_][a-zA-Z0-9_]*|\b[a-zA-Z_][a-zA-Z0-9_]*\b|[+\-*\/%=&|^~<>!]+|[\(\)\[\]\{\}:;,\.]/g;

  let match: RegExpExecArray | null;
  while ((match = fullRegex.exec(code)) !== null) {
    if (match.index > cursor) {
      const gapText = code.slice(cursor, match.index);
      html += renderSegment(gapText, cursor);
    }

    const tokenText = match[0];
    const matchStart = match.index;

    if (tokenText.startsWith('#')) {
      html += renderSegment(tokenText, matchStart, 'token-comment');
    } else if (tokenText.startsWith('"') || tokenText.startsWith("'")) {
      html += renderSegment(tokenText, matchStart, 'token-string');
    } else if (tokenText.startsWith('@')) {
      html += renderSegment(tokenText, matchStart, 'token-decorator');
    } else if (/^\d/.test(tokenText) || tokenText.startsWith('0x')) {
      html += renderSegment(tokenText, matchStart, 'token-number');
    } else if (tokenText.startsWith('def ') || tokenText.startsWith('class ')) {
      const parts = tokenText.split(/\s+/);
      const kw = parts[0];
      const name = parts.slice(1).join(' ');
      html += renderSegment(kw, matchStart, 'token-keyword');
      html += ' ';
      html += renderSegment(name, matchStart + kw.length + 1, 'token-def');
    } else if (PYTHON_KEYWORDS.includes(tokenText)) {
      html += renderSegment(tokenText, matchStart, 'token-keyword');
    } else if (PYTHON_BUILTINS.includes(tokenText)) {
      html += renderSegment(tokenText, matchStart, 'token-builtin');
    } else if (/[+\-*\/%=&|^~<>!]/.test(tokenText)) {
      html += renderSegment(tokenText, matchStart, 'token-operator');
    } else if (/[\(\)\[\]\{\}:;,\.]/.test(tokenText)) {
      html += renderSegment(tokenText, matchStart, 'token-punctuation');
    } else {
      html += renderSegment(tokenText, matchStart);
    }

    cursor = fullRegex.lastIndex;
  }

  if (cursor < code.length) {
    const tailText = code.slice(cursor);
    html += renderSegment(tailText, cursor);
  }

  return html;
}
