export interface MatchRange {
  start: number;
  end: number;
  keyword: string;
}

export interface KeywordResult {
  keyword: string;
  found: boolean;
  count: number;
  snippets: string[];
  ranges: MatchRange[];
}

export type EvaluationVerdict = 'aplica' | 'parcial' | 'no_aplica';

export interface EvaluationResult {
  score: number;
  verdict: EvaluationVerdict;
  threshold: number;
  totalKeywords: number;
  matchedCount: number;
  missingCount: number;
  keywords: KeywordResult[];
  allRanges: MatchRange[];
  evaluatedAt: string;
}

/**
 * Normalizes a string (lowercase + strips Spanish/Latin diacritics)
 * while maintaining an exact index map back to the original string.
 */
function normalizeWithMap(input: string): { normalized: string; indexMap: number[] } {
  let normalized = '';
  const indexMap: number[] = [];

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const stripped = ch
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    for (let j = 0; j < stripped.length; j++) {
      normalized += stripped[j];
      indexMap.push(i);
    }
  }

  return { normalized, indexMap };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAlphaNumeric(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[\p{L}\p{N}]/u.test(ch);
}

function buildSnippet(text: string, start: number, end: number): string {
  const contextRadius = 48;
  const snippetStart = Math.max(0, start - contextRadius);
  const snippetEnd = Math.min(text.length, end + contextRadius);

  const prefix = snippetStart > 0 ? '…' : '';
  const suffix = snippetEnd < text.length ? '…' : '';

  const raw = text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim();
  return `${prefix}${raw}${suffix}`;
}

export function parseKeywordInput(raw: string): string[] {
  const parts = raw
    .split(/[,;\n\r]+/)
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

  const seen = new Set<string>();
  const unique: string[] = [];

  for (const part of parts) {
    const key = part
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }

  return unique;
}

export function evaluateResume(
  resumeText: string,
  keywords: string[],
  threshold = 70
): EvaluationResult {
  const { normalized, indexMap } = normalizeWithMap(resumeText);
  const allRanges: MatchRange[] = [];

  const keywordResults: KeywordResult[] = keywords.map((keyword) => {
    const cleanKeyword = keyword.trim().replace(/\s+/g, ' ');
    const normKeyword = cleanKeyword
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    if (!normKeyword) {
      return {
        keyword: cleanKeyword,
        found: false,
        count: 0,
        snippets: [],
        ranges: [],
      };
    }

    // Allow flexible whitespace between words inside multi-word keywords
    const patternBody = normKeyword
      .split(/\s+/)
      .map(escapeRegExp)
      .join('\\s+');

    const regex = new RegExp(patternBody, 'g');
    const ranges: MatchRange[] = [];
    const snippets: string[] = [];

    let match: RegExpExecArray | null;
    while ((match = regex.exec(normalized)) !== null) {
      const matchStart = match.index;
      const matchEnd = matchStart + match[0].length;

      const prevChar = matchStart > 0 ? normalized[matchStart - 1] : undefined;
      const nextChar = matchEnd < normalized.length ? normalized[matchEnd] : undefined;

      const startsWithWord = isAlphaNumeric(normKeyword[0]);
      const endsWithWord = isAlphaNumeric(normKeyword[normKeyword.length - 1]);

      const leftBoundaryOk = !startsWithWord || !isAlphaNumeric(prevChar);
      const rightBoundaryOk = !endsWithWord || !isAlphaNumeric(nextChar);

      if (leftBoundaryOk && rightBoundaryOk) {
        const origStart = indexMap[matchStart] ?? 0;
        const origEnd = (indexMap[matchEnd - 1] ?? origStart) + 1;

        ranges.push({ start: origStart, end: origEnd, keyword: cleanKeyword });
        allRanges.push({ start: origStart, end: origEnd, keyword: cleanKeyword });

        if (snippets.length < 2) {
          snippets.push(buildSnippet(resumeText, origStart, origEnd));
        }
      }
    }

    return {
      keyword: cleanKeyword,
      found: ranges.length > 0,
      count: ranges.length,
      snippets,
      ranges,
    };
  });

  const totalKeywords = keywordResults.length;
  const matchedCount = keywordResults.filter((k) => k.found).length;
  const missingCount = totalKeywords - matchedCount;
  const score = totalKeywords === 0 ? 0 : Math.round((matchedCount / totalKeywords) * 100);

  let verdict: EvaluationVerdict;
  if (score >= threshold) {
    verdict = 'aplica';
  } else if (score >= Math.max(40, threshold - 20)) {
    verdict = 'parcial';
  } else {
    verdict = 'no_aplica';
  }

  return {
    score,
    verdict,
    threshold,
    totalKeywords,
    matchedCount,
    missingCount,
    keywords: keywordResults,
    allRanges,
    evaluatedAt: new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

export interface TextSegment {
  text: string;
  highlighted: boolean;
}

export function buildHighlightedSegments(text: string, ranges: MatchRange[]): TextSegment[] {
  if (!ranges.length) {
    return [{ text, highlighted: false }];
  }

  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Array<{ start: number; end: number }> = [];

  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev || r.start > prev.end) {
      merged.push({ start: r.start, end: r.end });
    } else if (r.end > prev.end) {
      prev.end = r.end;
    }
  }

  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const range of merged) {
    if (range.start > cursor) {
      segments.push({ text: text.slice(cursor, range.start), highlighted: false });
    }
    segments.push({ text: text.slice(range.start, range.end), highlighted: true });
    cursor = range.end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }

  return segments;
}
