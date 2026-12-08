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
}

export interface ImprovedCvResult {
  improvedResumeText: string;
  appliedChanges: string[];
  preservedStyleNotes: string;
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
}): Promise<ImprovedCvResult> {
  const raw = await postJson<Partial<ImprovedCvResult>>('/api/generate-improved-cv', params);
  const improvedResumeText =
    typeof raw.improvedResumeText === 'string' ? raw.improvedResumeText.trim() : '';

  if (!improvedResumeText) {
    throw new Error('Could not generate the suggested resume. Please try again.');
  }

  return {
    improvedResumeText,
    appliedChanges: Array.isArray(raw.appliedChanges)
      ? raw.appliedChanges.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : [],
    preservedStyleNotes:
      typeof raw.preservedStyleNotes === 'string' ? raw.preservedStyleNotes.trim() : '',
  };
}
