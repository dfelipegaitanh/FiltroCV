import {
  normalizeResumeSection,
  ResumeSuggestion,
} from './resumeAdvisor';

export interface ExtractedJobContext {
  jobTitle: string;
  company: string;
  summary: string;
  keywords: string[];
  sourceUrl?: string;
}

export interface CvDeepAnalysis {
  cvQuality: 'bien' | 'regular' | 'mal';
  cvQualityLabel: string;
  overallSummary: string;
  strengths: string[];
  suggestions: ResumeSuggestion[];
}

export interface ImprovedCvResult {
  improvedResumeText: string;
  appliedChanges: string[];
  preservedStyleNotes: string;
}

const CLIENT_CACHE_STORAGE_KEY = 'filtrocv_api_cache_v1';
const CLIENT_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const CLIENT_CACHE_MAX_ENTRIES = 30;

interface CachedItem {
  value: unknown;
  expiresAt: number;
  touchedAt: number;
}

const memoryCache = new Map<string, CachedItem>();
const inFlightRequests = new Map<string, Promise<unknown>>();
let storageHydrated = false;

function normalizeForKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function hashKey(namespace: string, payload: unknown): string {
  const input = `${namespace}:${JSON.stringify(payload)}`;
  // Dual 32-bit FNV-1a hash for fast, low-collision synchronous cache keys
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${namespace}:${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${input.length}`;
}

function hydrateMemoryCache(): void {
  if (storageHydrated) return;
  storageHydrated = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(CLIENT_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedItem>;
    if (!parsed || typeof parsed !== 'object') return;
    const now = Date.now();
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.expiresAt === 'number' && entry.expiresAt > now) {
        memoryCache.set(k, entry);
      }
    }
  } catch {
    // Ignore storage parse or access errors
  }
}

function persistMemoryCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const validEntries = Array.from(memoryCache.entries())
      .filter(([, entry]) => entry.expiresAt > now)
      .sort((a, b) => b[1].touchedAt - a[1].touchedAt)
      .slice(0, CLIENT_CACHE_MAX_ENTRIES);

    memoryCache.clear();
    const serialized: Record<string, CachedItem> = {};
    for (const [k, entry] of validEntries) {
      memoryCache.set(k, entry);
      serialized[k] = entry;
    }
    window.localStorage.setItem(CLIENT_CACHE_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}

function getCachedValue<T>(key: string): T | null {
  hydrateMemoryCache();
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  entry.touchedAt = Date.now();
  return entry.value as T;
}

function setCachedValue<T>(key: string, value: T): void {
  hydrateMemoryCache();
  const now = Date.now();
  memoryCache.set(key, {
    value,
    expiresAt: now + CLIENT_CACHE_TTL_MS,
    touchedAt: now,
  });
  persistMemoryCache();
}

async function withClientCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  forceRefresh = false
): Promise<T> {
  if (!forceRefresh) {
    const cached = getCachedValue<T>(key);
    if (cached !== null) {
      return cached;
    }
  }

  const existingPromise = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existingPromise && !forceRefresh) {
    return existingPromise;
  }

  const promise = fetcher()
    .then((result) => {
      setCachedValue(key, result);
      return result;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === promise) {
        inFlightRequests.delete(key);
      }
    });

  inFlightRequests.set(key, promise);
  return promise;
}

async function postJson<T>(endpoint: string, payload: unknown): Promise<T> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const rawText = await response.text();
  let data: ({ error?: string } & Partial<T>) | null = null;

  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object') {
        data = parsed as { error?: string } & Partial<T>;
      }
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    throw new Error(
      data?.error || 'Could not complete the request on the server. Please try again.'
    );
  }

  if (!data) {
    const looksLikeWarmupHtml = /<!doctype html|<html/i.test(rawText);
    throw new Error(
      looksLikeWarmupHtml
        ? 'The server was temporarily restarting. Please try again now.'
        : 'The server returned an unexpected response. Please try again.'
    );
  }

  return data as T;
}

export async function extractJobKeywords(
  params: { mode: 'url'; url: string } | { mode: 'text'; jobText: string }
): Promise<ExtractedJobContext> {
  const cacheKey =
    params.mode === 'url'
      ? hashKey('extract-url', { url: params.url.trim() })
      : hashKey('extract-text', { text: normalizeForKey(params.jobText) });

  return withClientCache<ExtractedJobContext>(cacheKey, async () => {
    const raw = await postJson<Partial<ExtractedJobContext>>('/api/extract-job-keywords', params);
    const keywords = Array.isArray(raw.keywords)
      ? raw.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
      : [];

    if (keywords.length === 0) {
      throw new Error('No keywords could be extracted from that job posting. Please try again.');
    }

    return {
      jobTitle: typeof raw.jobTitle === 'string' ? raw.jobTitle : '',
      company: typeof raw.company === 'string' ? raw.company : '',
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      keywords,
      sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : undefined,
    };
  });
}

export async function analyzeResumeContent(params: {
  resumeText: string;
  matchedKeywords: string[];
  missingKeywords: string[];
  score: number;
  threshold: number;
  jobContext?: {
    jobTitle?: string;
    company?: string;
    summary?: string;
  } | null;
}): Promise<CvDeepAnalysis> {
  const cacheKey = hashKey('analyze-cv', {
    resumeText: normalizeForKey(params.resumeText),
    matchedKeywords: [...params.matchedKeywords].sort(),
    missingKeywords: [...params.missingKeywords].sort(),
    score: params.score,
    threshold: params.threshold,
    jobContext: params.jobContext ?? null,
  });

  return withClientCache<CvDeepAnalysis>(cacheKey, async () => {
    const raw = await postJson<Partial<CvDeepAnalysis>>('/api/analyze-cv', params);
    const cvQuality =
      raw.cvQuality === 'bien' || raw.cvQuality === 'regular' || raw.cvQuality === 'mal'
        ? raw.cvQuality
        : 'regular';

    const sanitizedSuggestions: ResumeSuggestion[] = Array.isArray(raw.suggestions)
      ? raw.suggestions
          .filter((s): s is ResumeSuggestion => Boolean(s && typeof s.title === 'string'))
          .map((s, idx) => ({
            id: typeof s.id === 'string' && s.id.trim() ? s.id : `ai-suggestion-${idx}`,
            section: normalizeResumeSection(s.section),
            priority: s.priority === 'alta' ? 'alta' : 'media',
            category: typeof s.category === 'string' && s.category.trim() ? s.category : 'Content',
            title: s.title.trim(),
            detail: typeof s.detail === 'string' ? s.detail.trim() : '',
            suggestedText:
              typeof s.suggestedText === 'string' && s.suggestedText.trim()
                ? s.suggestedText.trim()
                : undefined,
            keywordsCovered: Array.isArray(s.keywordsCovered)
              ? s.keywordsCovered.filter(
                  (kw): kw is string => typeof kw === 'string' && kw.trim().length > 0
                )
              : [],
          }))
      : [];

    return {
      cvQuality,
      cvQualityLabel:
        typeof raw.cvQualityLabel === 'string' && raw.cvQualityLabel.trim()
          ? raw.cvQualityLabel
          : 'Resume diagnosis',
      overallSummary: typeof raw.overallSummary === 'string' ? raw.overallSummary : '',
      strengths: Array.isArray(raw.strengths)
        ? raw.strengths.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : [],
      suggestions: sanitizedSuggestions,
    };
  });
}

export async function generateImprovedCv(params: {
  resumeText: string;
  targetKeywords: string[];
  missingKeywords: string[];
  suggestions: ResumeSuggestion[];
  jobContext?: {
    jobTitle?: string;
    company?: string;
    summary?: string;
  } | null;
  forceRefresh?: boolean;
}): Promise<ImprovedCvResult> {
  const cacheKey = hashKey('improved-cv', {
    resumeText: normalizeForKey(params.resumeText),
    targetKeywords: [...params.targetKeywords].sort(),
    missingKeywords: [...params.missingKeywords].sort(),
    suggestions: params.suggestions.map((s) => `${s.section}|${s.title}|${s.suggestedText ?? ''}`),
    jobContext: params.jobContext ?? null,
  });

  return withClientCache<ImprovedCvResult>(
    cacheKey,
    async () => {
      const raw = await postJson<Partial<ImprovedCvResult>>('/api/generate-improved-cv', params);
      const improvedResumeText =
        typeof raw.improvedResumeText === 'string' ? raw.improvedResumeText.trim() : '';

      if (!improvedResumeText) {
        throw new Error('Could not generate the suggested resume. Please try again.');
      }

      return {
        improvedResumeText,
        appliedChanges: Array.isArray(raw.appliedChanges)
          ? raw.appliedChanges.filter(
              (c): c is string => typeof c === 'string' && c.trim().length > 0
            )
          : [],
        preservedStyleNotes:
          typeof raw.preservedStyleNotes === 'string' ? raw.preservedStyleNotes.trim() : '',
      };
    },
    Boolean(params.forceRefresh)
  );
}
