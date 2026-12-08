import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const FAST_TEXT_MODEL = 'gemini-3.1-flash-lite';
const URL_CONTEXT_MODEL = 'gemini-4-hydrogen';

class ResponseCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 100, ttlMs = 2 * 60 * 60 * 1000) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh recency for LRU behavior
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

function makeCacheKey(namespace: string, payload: unknown): string {
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');
  return `${namespace}:${hash}`;
}

function normalizeForCache(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

const jobExtractCache = new ResponseCache<Record<string, unknown>>(120);
const cvAnalysisCache = new ResponseCache<Record<string, unknown>>(120);
const improvedCvCache = new ResponseCache<Record<string, unknown>>(80);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new HttpError(
      500,
      'GEMINI_API_KEY is not configured on the server (Settings > Secrets).'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface GeminiErrorInfo {
  httpStatus?: number;
  apiStatus?: string;
  detailMessage: string;
}

function extractGeminiErrorInfo(err: unknown): GeminiErrorInfo {
  const rawMessage = err instanceof Error ? err.message : String(err);
  let httpStatus =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined;
  let apiStatus: string | undefined;
  let detailMessage = rawMessage;

  // @google/genai ApiError often embeds a JSON payload in err.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') httpStatus = parsed.error.code;
        if (typeof parsed.error.status === 'string') apiStatus = parsed.error.status;
        if (typeof parsed.error.message === 'string') detailMessage = parsed.error.message;
      }
    } catch {
      // Keep raw message
    }
  }

  return { httpStatus, apiStatus, detailMessage };
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof HttpError) {
    return err.status >= 500;
  }
  const { httpStatus, apiStatus } = extractGeminiErrorInfo(err);
  // Never spam retries on 429 or permanent 4xx errors; 429 burns per-minute quota faster.
  if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) {
    return false;
  }
  if (
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    apiStatus === 'INVALID_ARGUMENT' ||
    apiStatus === 'PERMISSION_DENIED' ||
    apiStatus === 'UNAUTHENTICATED' ||
    apiStatus === 'NOT_FOUND'
  ) {
    return false;
  }
  return true;
}

function isModelFallbackEligible(err: unknown): boolean {
  const { httpStatus, apiStatus } = extractGeminiErrorInfo(err);
  return (
    httpStatus === 503 ||
    httpStatus === 429 ||
    httpStatus === 500 ||
    apiStatus === 'UNAVAILABLE' ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    apiStatus === 'INTERNAL'
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRetryableError(err)) {
        throw err;
      }
      if (attempt < maxRetries) {
        const baseDelay = 900 * Math.pow(2, attempt);
        const jitter = Math.floor(Math.random() * 250);
        await new Promise((resolve) => setTimeout(resolve, baseDelay + jitter));
      }
    }
  }
  throw lastError;
}

async function withModelFallback<T>(
  primaryFn: () => Promise<T>,
  fallbackFn: () => Promise<T>
): Promise<T> {
  try {
    return await withRetry(primaryFn, 1);
  } catch (primaryErr) {
    if (!isModelFallbackEligible(primaryErr)) {
      throw primaryErr;
    }
    // Single attempt on the alternate model bucket without retry storms
    return await fallbackFn();
  }
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const octets = lower.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => Number.isNaN(n))) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
    return false;
  }

  if (!lower.includes('.')) {
    return true;
  }

  return false;
}

function validatePublicHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new HttpError(400, 'Please enter a valid job posting URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(
      400,
      'Invalid URL format. Make sure it starts with https://.'
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'Only http:// and https:// web addresses are allowed.');
  }

  if (parsed.username || parsed.password) {
    throw new HttpError(400, 'The URL must not contain embedded credentials.');
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new HttpError(400, 'Only public job posting URLs are supported.');
  }

  return parsed.toString();
}

function parseJsonFromModelText<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '').trim();
  if (!cleaned) {
    throw new HttpError(500, 'The model returned an empty response. Please try again.');
  }

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const startIdx = candidate.indexOf('{');
    const endIdx = candidate.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      try {
        return JSON.parse(candidate.slice(startIdx, endIdx + 1)) as T;
      } catch {
        // Fall through to error below
      }
    }
    throw new HttpError(500, 'Could not parse the structured response. Please try again.');
  }
}

function normalizeKeywordList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().replace(/\s+/g, ' ');
    if (!trimmed || trimmed.length > 60) continue;
    const key = trimmed
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
    if (result.length >= 20) break;
  }

  return result;
}

const SERVER_HTML_HINT_REGEX =
  /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<(?:div|section|article|main|p|ul|ol|li|h[1-6]|span|br|table|script|meta)\b[^>]*>/i;
const SERVER_HTML_CLOSE_REGEX =
  /<\/(?:html|body|div|section|article|main|p|ul|ol|li|h[1-6]|span|table|script)>/i;

function looksLikeServerHtml(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 10) return false;
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return true;
  return SERVER_HTML_HINT_REGEX.test(trimmed) && SERVER_HTML_CLOSE_REGEX.test(trimmed);
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '—',
    ndash: '–',
    bull: '•',
    middot: '·',
    rsquo: "'",
    lsquo: "'",
    rdquo: '"',
    ldquo: '"',
  };

  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,12});/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return named[entity.toLowerCase()] ?? full;
  });
}

function stripTagBlocks(html: string, tagName: string): string {
  const lowerTag = tagName.toLowerCase();
  const openToken = `<${lowerTag}`;
  const closeToken = `</${lowerTag}>`;
  let out = '';
  let cursor = 0;
  const lower = html.toLowerCase();

  while (cursor < html.length) {
    const start = lower.indexOf(openToken, cursor);
    if (start === -1) {
      out += html.slice(cursor);
      break;
    }
    const nextChar = lower[start + openToken.length];
    if (nextChar && nextChar !== '>' && !/\s/.test(nextChar) && nextChar !== '/') {
      out += html.slice(cursor, start + openToken.length);
      cursor = start + openToken.length;
      continue;
    }
    out += html.slice(cursor, start);
    const end = lower.indexOf(closeToken, start + openToken.length);
    if (end === -1) {
      break;
    }
    cursor = end + closeToken.length;
  }

  return out;
}

function stripHtmlComments(html: string): string {
  let out = '';
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.indexOf('<!--', cursor);
    if (start === -1) {
      out += html.slice(cursor);
      break;
    }
    out += html.slice(cursor, start);
    const end = html.indexOf('-->', start + 4);
    if (end === -1) break;
    cursor = end + 3;
  }
  return out;
}

function findServerJobPostingJsonLd(node: unknown, depth = 0): Record<string, unknown> | null {
  if (!node || depth > 8) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findServerJobPostingJsonLd(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const rawType = obj['@type'];
    if (rawType === 'JobPosting' || (Array.isArray(rawType) && rawType.includes('JobPosting'))) {
      return obj;
    }
    if (Array.isArray(obj['@graph'])) {
      return findServerJobPostingJsonLd(obj['@graph'], depth + 1);
    }
  }
  return null;
}

function htmlToPlainTextServer(html: string): string {
  let cleaned = stripHtmlComments(html);
  for (const noisyTag of ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'nav', 'footer']) {
    cleaned = stripTagBlocks(cleaned, noisyTag);
  }
  cleaned = cleaned
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(?:p|div|section|article|main|h[1-6]|li|ul|ol|tr|header)>/gi, '\n')
    .replace(/<[^>]{1,1000}>/g, ' ');

  return decodeHtmlEntities(cleaned)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractJobPostingTextFromHtmlServer(rawHtml: string): string {
  const bounded = rawHtml.slice(0, 1_500_000);
  const lower = bounded.toLowerCase();

  // 1. Check JSON-LD JobPosting script blocks first
  let searchPos = 0;
  while (searchPos < bounded.length) {
    const scriptStart = lower.indexOf('<script', searchPos);
    if (scriptStart === -1) break;
    const tagClose = lower.indexOf('>', scriptStart);
    if (tagClose === -1) break;
    const scriptEnd = lower.indexOf('</script>', tagClose);
    if (scriptEnd === -1) break;

    const openTag = lower.slice(scriptStart, tagClose + 1);
    if (openTag.includes('application/ld+json')) {
      const jsonContent = bounded.slice(tagClose + 1, scriptEnd).trim();
      if (jsonContent && jsonContent.length <= 500_000) {
        try {
          const parsed = JSON.parse(jsonContent) as unknown;
          const job = findServerJobPostingJsonLd(parsed);
          if (job) {
            const parts: string[] = [];
            const title = typeof job.title === 'string' ? job.title.trim() : '';
            const org = job.hiringOrganization as Record<string, unknown> | string | undefined;
            const company =
              typeof org === 'string'
                ? org.trim()
                : org && typeof org === 'object' && typeof org.name === 'string'
                  ? org.name.trim()
                  : '';
            if (title) parts.push(company ? `${title} — ${company}` : title);
            if (typeof job.description === 'string' && job.description.trim()) {
              parts.push(htmlToPlainTextServer(job.description));
            }
            if (typeof job.qualifications === 'string' && job.qualifications.trim()) {
              parts.push(`Qualifications:\n${htmlToPlainTextServer(job.qualifications)}`);
            }
            if (typeof job.responsibilities === 'string' && job.responsibilities.trim()) {
              parts.push(`Responsibilities:\n${htmlToPlainTextServer(job.responsibilities)}`);
            }
            if (typeof job.skills === 'string' && job.skills.trim()) {
              parts.push(`Skills: ${job.skills.trim()}`);
            } else if (Array.isArray(job.skills)) {
              const skillList = job.skills
                .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                .map((s) => s.trim());
              if (skillList.length > 0) parts.push(`Skills: ${skillList.join(', ')}`);
            }
            const structured = parts.join('\n\n').trim();
            if (structured.length >= 40) {
              return structured;
            }
          }
        } catch {
          // Ignore malformed JSON-LD blocks
        }
      }
    }
    searchPos = scriptEnd + 9;
  }

  // 2. Fallback: extract <title> + cleaned body text
  const titleMatch = bounded.match(/<title[^>]*>([^<]{1,250})<\/title>/i);
  const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : '';

  const bodyStart = lower.indexOf('<body');
  let bodySegment = bounded;
  if (bodyStart !== -1) {
    const bodyTagEnd = lower.indexOf('>', bodyStart);
    const bodyClose = lower.lastIndexOf('</body>');
    if (bodyTagEnd !== -1) {
      bodySegment =
        bodyClose > bodyTagEnd ? bounded.slice(bodyTagEnd + 1, bodyClose) : bounded.slice(bodyTagEnd + 1);
    }
  } else {
    bodySegment = stripTagBlocks(bounded, 'head');
  }

  const plainBody = htmlToPlainTextServer(bodySegment);
  if (pageTitle && plainBody && !plainBody.toLowerCase().includes(pageTitle.toLowerCase().slice(0, 40))) {
    return `${pageTitle}\n\n${plainBody}`.trim();
  }
  return (plainBody || pageTitle).trim();
}

/**
 * Maps errors to JSON-safe HTTP status codes (avoiding 403/502/503/504 which
 * reverse proxies may intercept and replace with HTML error pages).
 */
function mapGeminiError(err: unknown): HttpError {
  if (err instanceof HttpError) {
    const safeStatus =
      err.status === 403 || err.status === 502 || err.status === 503 || err.status === 504
        ? 500
        : err.status;
    return new HttpError(safeStatus, err.message);
  }

  const { httpStatus, apiStatus, detailMessage } = extractGeminiErrorInfo(err);
  const upperMsg = detailMessage.toUpperCase();

  console.log(
    `[FiltroCV API] handled upstream status=${httpStatus ?? 'unknown'} code=${apiStatus ?? 'unknown'}`
  );

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    apiStatus === 'PERMISSION_DENIED' ||
    apiStatus === 'UNAUTHENTICATED' ||
    upperMsg.includes('PERMISSION_DENIED') ||
    upperMsg.includes('API_KEY_INVALID') ||
    upperMsg.includes('API KEY')
  ) {
    return new HttpError(
      401,
      'Gemini authentication failed. Please check your API key in Settings > Secrets.'
    );
  }

  if (
    httpStatus === 429 ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    upperMsg.includes('RESOURCE_EXHAUSTED')
  ) {
    return new HttpError(
      429,
      'Rate limit reached. Please wait a moment and try again, or select a billing-enabled API key in Settings > Secrets.'
    );
  }

  if (httpStatus === 404 || apiStatus === 'NOT_FOUND') {
    return new HttpError(
      500,
      'The configured AI model is currently unavailable. Please try again later.'
    );
  }

  if (httpStatus === 400 || apiStatus === 'INVALID_ARGUMENT') {
    return new HttpError(
      400,
      'The analysis request could not be processed. Please review your input and try again.'
    );
  }

  if (httpStatus === 503 || apiStatus === 'UNAVAILABLE') {
    return new HttpError(
      500,
      'The AI service is temporarily experiencing high demand. Please wait a few seconds and try again.'
    );
  }

  return new HttpError(
    500,
    'Could not complete the analysis right now. Please try again in a few seconds.'
  );
}

interface ExtractedJobResponse {
  accessible?: boolean;
  inaccessibleReason?: string;
  jobTitle?: string;
  company?: string;
  summary?: string;
  keywords?: string[];
}

interface AnalyzedCvResponse {
  cvQuality: 'bien' | 'regular' | 'mal';
  cvQualityLabel: string;
  overallSummary: string;
  strengths: string[];
  suggestions: Array<{
    section: string;
    priority: 'alta' | 'media';
    category: string;
    title: string;
    detail: string;
    suggestedText?: string;
    keywordsCovered?: string[];
  }>;
}

function normalizeServerSection(raw: unknown): string {
  if (typeof raw !== 'string') return 'Work Experience';
  const lower = raw.trim().toLowerCase();
  if (lower.includes('summary') || lower.includes('profile') || lower.includes('objective')) {
    return 'Professional Summary';
  }
  if (lower.includes('skill') || lower.includes('tech') || lower.includes('tool')) {
    return 'Technical Skills';
  }
  if (lower.includes('project') || lower.includes('certif')) {
    return 'Projects & Certifications';
  }
  if (lower.includes('education') || lower.includes('contact') || lower.includes('header')) {
    return 'Education & Contact';
  }
  return 'Work Experience';
}

function filterToActualMissingKeywords(
  claimed: unknown,
  missingKeywords: string[]
): string[] {
  if (!Array.isArray(claimed) || missingKeywords.length === 0) return [];
  const missingMap = new Map<string, string>();
  for (const mk of missingKeywords) {
    const norm = mk
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    missingMap.set(norm, mk);
  }

  const seen = new Set<string>();
  const validated: string[] = [];
  for (const item of claimed) {
    if (typeof item !== 'string') continue;
    const norm = item
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    const canonical = missingMap.get(norm);
    if (canonical && !seen.has(norm)) {
      seen.add(norm);
      validated.push(canonical);
    }
  }
  return validated;
}

const app = express();
app.use(express.json({ limit: '2mb' }));

// Return clean JSON for malformed JSON bodies or oversized payloads
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (err && typeof err === 'object' && 'status' in err) {
      const status = typeof err.status === 'number' ? err.status : 400;
      if (status === 413) {
        return res.status(413).json({
          error: 'The submitted text is too large. Please shorten the input and try again.',
        });
      }
      return res.status(400).json({ error: 'Invalid request payload.' });
    }
    return next(err);
  }
);

app.post('/api/extract-job-keywords', async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const mode = body?.mode;

    if (mode !== 'url' && mode !== 'text') {
      throw new HttpError(400, 'Invalid job source mode. Use "url" or "text".');
    }

    if (mode === 'url') {
      if (typeof body.url !== 'string') {
        throw new HttpError(400, 'Please provide a job posting URL.');
      }
      const safeUrl = validatePublicHttpUrl(body.url);
      const cacheKey = makeCacheKey('job-url', { url: safeUrl });
      const cached = jobExtractCache.get(cacheKey);
      if (cached) {
        return res.json(cached);
      }

      const ai = getGeminiClient();

      const urlPrompt = `Analyze the job posting at this URL: ${safeUrl}

Extract the core details and the most important keywords an ATS filter and recruiter would look for in a resume for this role (technical skills, tools, frameworks, methodologies, certifications, languages, or specific domain competencies).

Rules:
- If you cannot read the page (for example, it requires sign-in, blocks automated access, or is empty), return "accessible": false and briefly explain why in English in "inaccessibleReason".
- If you can read the job posting, return "accessible": true and between 8 and 15 concise, concrete keywords (1 to 3 words each, e.g., "React", "TypeScript", "SQL", "Scrum", "Excel", "AWS"). Avoid vague filler phrases like "great attitude" or "eager to learn".
- Respond ONLY with a valid JSON object (no extra text) matching this structure:
{
  "accessible": true,
  "inaccessibleReason": "",
  "jobTitle": "Role title",
  "company": "Company name or empty string",
  "summary": "1-sentence summary of the target profile in English",
  "keywords": ["Keyword 1", "Keyword 2"]
}`;

      const parsed = await withModelFallback(
        async () => {
          const response = await ai.models.generateContent({
            model: URL_CONTEXT_MODEL,
            contents: urlPrompt,
            config: {
              tools: [{ urlContext: {} }],
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          });
          return parseJsonFromModelText<ExtractedJobResponse>(response.text);
        },
        async () => {
          const response = await ai.models.generateContent({
            model: FAST_TEXT_MODEL,
            contents: urlPrompt,
            config: {
              tools: [{ urlContext: {} }],
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            },
          });
          return parseJsonFromModelText<ExtractedJobResponse>(response.text);
        }
      );

      const keywords = normalizeKeywordList(parsed.keywords);

      if (parsed.accessible === false || keywords.length === 0) {
        const reason =
          parsed.inaccessibleReason?.trim() ||
          'Could not read the public content of that URL (some portals like LinkedIn require sign-in).';
        throw new HttpError(
          422,
          `${reason} You can copy the job description and paste it in the "Job text" tab.`
        );
      }

      const payload = {
        jobTitle: typeof parsed.jobTitle === 'string' ? parsed.jobTitle.trim() : '',
        company: typeof parsed.company === 'string' ? parsed.company.trim() : '',
        summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
        keywords,
        sourceUrl: safeUrl,
      };
      jobExtractCache.set(cacheKey, payload);
      return res.json(payload);
    }

    // mode === 'text' (supports both plain text and pasted HTML)
    if (typeof body.jobText !== 'string' || body.jobText.trim().length < 20) {
      throw new HttpError(
        400,
        'Please paste a job description or HTML with at least 20 characters.'
      );
    }

    const rawJobInput = body.jobText.trim();
    const cleanedJobInput = looksLikeServerHtml(rawJobInput)
      ? extractJobPostingTextFromHtmlServer(rawJobInput)
      : rawJobInput;

    if (cleanedJobInput.length < 20) {
      throw new HttpError(
        422,
        'Could not find readable job description text inside the pasted HTML. Make sure you copied the job posting content.'
      );
    }

    const trimmedJobText = cleanedJobInput.slice(0, 25000);
    const cacheKey = makeCacheKey('job-text', { text: normalizeForCache(trimmedJobText) });
    const cached = jobExtractCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const ai = getGeminiClient();

    const jobTextPrompt = `Extract the role title, company (if mentioned), a brief summary in English, and the most important keywords from this job posting to match against a candidate's resume.

Rules for keywords:
- Return 8 to 15 concrete keywords (1 to 3 words each: tools, technologies, frameworks, methodologies, certifications, languages, or specific skills).
- Keep technical terms in their standard spelling (e.g., Python, SQL, Power BI, Scrum, React).
- Avoid generic filler like "proactive" or "team player" unless central to the role.

JOB POSTING:
${trimmedJobText}`;

    const jobTextResponseSchema = {
      type: Type.OBJECT,
      properties: {
        jobTitle: { type: Type.STRING, description: 'Role title from the job posting.' },
        company: { type: Type.STRING, description: 'Company name if mentioned, or empty string.' },
        summary: { type: Type.STRING, description: '1-sentence summary in English of the ideal candidate.' },
        keywords: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of 8 to 15 concrete keywords required by the job.',
        },
      },
      required: ['jobTitle', 'company', 'summary', 'keywords'],
    };

    const parsed = await withModelFallback(
      async () => {
        const response = await ai.models.generateContent({
          model: FAST_TEXT_MODEL,
          contents: jobTextPrompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: jobTextResponseSchema,
          },
        });
        return parseJsonFromModelText<ExtractedJobResponse>(response.text);
      },
      async () => {
        const response = await ai.models.generateContent({
          model: URL_CONTEXT_MODEL,
          contents: jobTextPrompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: jobTextResponseSchema,
          },
        });
        return parseJsonFromModelText<ExtractedJobResponse>(response.text);
      }
    );

    const keywords = normalizeKeywordList(parsed.keywords);

    if (keywords.length === 0) {
      throw new HttpError(
        422,
        'No clear keywords were detected in the pasted text. Make sure it contains a job description.'
      );
    }

    const payload = {
      jobTitle: typeof parsed.jobTitle === 'string' ? parsed.jobTitle.trim() : '',
      company: typeof parsed.company === 'string' ? parsed.company.trim() : '',
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
      keywords,
    };
    jobExtractCache.set(cacheKey, payload);
    return res.json(payload);
  } catch (err) {
    const httpErr = mapGeminiError(err);
    return res.status(httpErr.status).json({ error: httpErr.message });
  }
});

app.post('/api/analyze-cv', async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const resumeText = typeof body?.resumeText === 'string' ? body.resumeText.trim() : '';

    if (resumeText.length < 20) {
      throw new HttpError(400, 'Resume content is too short to analyze.');
    }

    const matchedKeywords = normalizeKeywordList(body.matchedKeywords);
    const missingKeywords = normalizeKeywordList(body.missingKeywords);
    const score = typeof body.score === 'number' ? Math.max(0, Math.min(100, Math.round(body.score))) : 0;
    const threshold = typeof body.threshold === 'number' ? Math.max(1, Math.min(100, Math.round(body.threshold))) : 70;

    const jobContext =
      typeof body.jobContext === 'object' && body.jobContext !== null
        ? (body.jobContext as Record<string, unknown>)
        : null;

    const jobTitle = typeof jobContext?.jobTitle === 'string' ? jobContext.jobTitle.trim() : '';
    const company = typeof jobContext?.company === 'string' ? jobContext.company.trim() : '';
    const jobSummary = typeof jobContext?.summary === 'string' ? jobContext.summary.trim() : '';

    const analysisCacheKey = makeCacheKey('analyze-cv', {
      resumeText: normalizeForCache(resumeText.slice(0, 25000)),
      matchedKeywords: [...matchedKeywords].sort(),
      missingKeywords: [...missingKeywords].sort(),
      score,
      threshold,
      jobTitle,
      company,
      jobSummary,
    });
    const cachedAnalysis = cvAnalysisCache.get(analysisCacheKey);
    if (cachedAnalysis) {
      return res.json(cachedAnalysis);
    }

    const ai = getGeminiClient();

    const jobContextBlock = jobTitle || jobSummary
      ? `JOB CONTEXT:
- Role: ${jobTitle || 'Not specified'}${company ? ` (${company})` : ''}
- Summary: ${jobSummary || 'Not specified'}`
      : 'JOB CONTEXT: Direct evaluation against a target keyword list.';

    const prompt = `You are a hiring specialist and resume editor.
Evaluate whether the following resume is GOOD ("bien"), FAIR ("regular"), or POOR ("mal"), and generate a concrete, section-by-section editing plan showing EXACTLY what to change to cover all missing keywords and strengthen the resume.

EXACT MATCH METRICS (never contradict these or invent different percentages):
- Keyword match score: ${score}% (minimum threshold: ${threshold}%)
- Matched keywords (${matchedKeywords.length}): ${matchedKeywords.join(', ') || 'None'}
- Missing keywords (${missingKeywords.length}): ${missingKeywords.join(', ') || 'None'}

${jobContextBlock}

CANDIDATE RESUME:
${resumeText.slice(0, 25000)}

Output instructions in natural, crisp English:
- "cvQuality": must be exactly "bien", "regular", or "mal".
- "cvQualityLabel": short 3 to 7 word headline on overall resume quality.
- "overallSummary": 2 to 3 clear sentences stating directly whether the resume is strong or weak, why, and how well it fits the role.
- "strengths": 2 to 3 real strengths observed in this resume.
- "suggestions": 4 to 7 concrete, actionable edits grouped across the most relevant resume sections.
  - Each suggestion MUST set "section" to one of:
    "Professional Summary", "Work Experience", "Technical Skills", "Projects & Certifications", "Education & Contact".
  - IMPORTANT: Cover EVERY missing keyword across the appropriate suggestions (e.g., place technical tools/skills in "Technical Skills" and/or realistic bullet points in "Work Experience" or "Projects & Certifications", and role positioning in "Professional Summary").
  - "title": concise instruction of what to change (e.g., "Weave Docker and AWS into your CloudPeak Tech experience").
  - "detail": 1-2 sentences explaining why this edit closes the gap or strengthens the resume.
  - "suggestedText": ready-to-copy resume wording tailored to this candidate's actual background (a bullet point, updated summary, or skills line — no markdown headings, ready to paste directly).
  - "keywordsCovered": array of exact strings copied ONLY from the Missing keywords list above that are explicitly included in "suggestedText" (use an empty array [] if the edit is purely structural/impact-focused without adding missing keywords).`;

    const analysisResponseSchema = {
      type: Type.OBJECT,
      properties: {
        cvQuality: {
          type: Type.STRING,
          description: 'Must be exactly "bien", "regular", or "mal".',
        },
        cvQualityLabel: {
          type: Type.STRING,
          description: 'Short label summarizing overall resume quality in English.',
        },
        overallSummary: {
          type: Type.STRING,
          description: '2 to 3 sentence direct diagnosis in English.',
        },
        strengths: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2 to 3 concrete positive aspects in English.',
        },
        suggestions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              section: {
                type: Type.STRING,
                description:
                  'One of: "Professional Summary", "Work Experience", "Technical Skills", "Projects & Certifications", "Education & Contact".',
              },
              priority: {
                type: Type.STRING,
                description: 'Must be "alta" or "media".',
              },
              category: {
                type: Type.STRING,
                description: 'Short category in English (e.g. Missing keywords, Impact, Writing, Structure).',
              },
              title: {
                type: Type.STRING,
                description: 'Short actionable description of what to change.',
              },
              detail: {
                type: Type.STRING,
                description: 'Concrete explanation grounded in this resume.',
              },
              suggestedText: {
                type: Type.STRING,
                description: 'Copy-ready resume wording incorporating the suggested change.',
              },
              keywordsCovered: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Exact missing keywords from the input list covered by suggestedText.',
              },
            },
            required: [
              'section',
              'priority',
              'category',
              'title',
              'detail',
              'suggestedText',
              'keywordsCovered',
            ],
          },
        },
      },
      required: ['cvQuality', 'cvQualityLabel', 'overallSummary', 'strengths', 'suggestions'],
    };

    const parsed = await withModelFallback(
      async () => {
        const response = await ai.models.generateContent({
          model: FAST_TEXT_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: analysisResponseSchema,
          },
        });
        return parseJsonFromModelText<AnalyzedCvResponse>(response.text);
      },
      async () => {
        const response = await ai.models.generateContent({
          model: URL_CONTEXT_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: analysisResponseSchema,
          },
        });
        return parseJsonFromModelText<AnalyzedCvResponse>(response.text);
      }
    );

    const validQuality =
      parsed.cvQuality === 'bien' || parsed.cvQuality === 'regular' || parsed.cvQuality === 'mal'
        ? parsed.cvQuality
        : 'regular';

    const sanitizedSuggestions = Array.isArray(parsed.suggestions)
      ? parsed.suggestions
          .filter((s) => s && typeof s.title === 'string' && typeof s.detail === 'string')
          .slice(0, 8)
          .map((s, idx) => ({
            id: `ai-suggestion-${idx}`,
            section: normalizeServerSection(s.section),
            priority: s.priority === 'alta' ? 'alta' : 'media',
            category: typeof s.category === 'string' && s.category.trim() ? s.category.trim() : 'Content',
            title: s.title.trim(),
            detail: s.detail.trim(),
            suggestedText:
              typeof s.suggestedText === 'string' && s.suggestedText.trim()
                ? s.suggestedText.trim()
                : undefined,
            keywordsCovered: filterToActualMissingKeywords(s.keywordsCovered, missingKeywords),
          }))
      : [];

    // Ensure any missing keyword not yet covered by AI suggestions gets a concrete Technical Skills edit
    const coveredSet = new Set(
      sanitizedSuggestions.flatMap((s) =>
        s.keywordsCovered.map((k) =>
          k
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
        )
      )
    );
    const uncoveredMissing = missingKeywords.filter(
      (mk) =>
        !coveredSet.has(
          mk
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
        )
    );
    if (uncoveredMissing.length > 0) {
      sanitizedSuggestions.push({
        id: 'ai-suggestion-remaining-keywords',
        section: 'Technical Skills',
        priority: 'alta',
        category: 'Missing keywords',
        title: `Add remaining target keywords (${uncoveredMissing.join(', ')})`,
        detail:
          'Include these remaining missing terms in your skills section if they reflect your real experience so ATS filters detect full alignment.',
        suggestedText: `Additional Skills & Tools: ${uncoveredMissing.join(', ')}`,
        keywordsCovered: uncoveredMissing,
      });
    }

    const sanitizedStrengths = Array.isArray(parsed.strengths)
      ? parsed.strengths
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 4)
          .map((s) => s.trim())
      : [];

    const analysisPayload = {
      cvQuality: validQuality,
      cvQualityLabel:
        typeof parsed.cvQualityLabel === 'string' && parsed.cvQualityLabel.trim()
          ? parsed.cvQualityLabel.trim()
          : 'Resume Diagnosis',
      overallSummary:
        typeof parsed.overallSummary === 'string' ? parsed.overallSummary.trim() : '',
      strengths: sanitizedStrengths,
      suggestions: sanitizedSuggestions,
    };
    cvAnalysisCache.set(analysisCacheKey, analysisPayload);
    return res.json(analysisPayload);
  } catch (err) {
    const httpErr = mapGeminiError(err);
    return res.status(httpErr.status).json({ error: httpErr.message });
  }
});

interface ImprovedCvResponse {
  improvedResumeText?: string;
  appliedChanges?: string[];
  preservedStyleNotes?: string;
}

app.post('/api/generate-improved-cv', async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const resumeText = typeof body?.resumeText === 'string' ? body.resumeText.trim() : '';

    if (resumeText.length < 20) {
      throw new HttpError(400, 'Resume content is too short to generate an improved version.');
    }

    const targetKeywords = normalizeKeywordList(body.targetKeywords);
    const missingKeywords = normalizeKeywordList(body.missingKeywords);

    const rawSuggestions = Array.isArray(body.suggestions) ? body.suggestions : [];
    const normalizedSuggestions = rawSuggestions
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 12)
      .map((item) => ({
        section: typeof item.section === 'string' ? item.section.trim() : 'Work Experience',
        title: typeof item.title === 'string' ? item.title.trim() : '',
        detail: typeof item.detail === 'string' ? item.detail.trim() : '',
        suggestedText: typeof item.suggestedText === 'string' ? item.suggestedText.trim() : '',
        keywordsCovered: normalizeKeywordList(item.keywordsCovered),
      }))
      .filter((s) => s.title || s.suggestedText);

    const jobContext =
      typeof body.jobContext === 'object' && body.jobContext !== null
        ? (body.jobContext as Record<string, unknown>)
        : null;
    const jobTitle = typeof jobContext?.jobTitle === 'string' ? jobContext.jobTitle.trim() : '';
    const company = typeof jobContext?.company === 'string' ? jobContext.company.trim() : '';
    const jobSummary = typeof jobContext?.summary === 'string' ? jobContext.summary.trim() : '';
    const forceRefresh = body.forceRefresh === true;

    const improvedCacheKey = makeCacheKey('improved-cv', {
      resumeText: normalizeForCache(resumeText.slice(0, 25000)),
      targetKeywords: [...targetKeywords].sort(),
      missingKeywords: [...missingKeywords].sort(),
      suggestions: normalizedSuggestions.map((s) => `${s.section}|${s.title}|${s.suggestedText}`),
      jobTitle,
      company,
      jobSummary,
    });

    if (!forceRefresh) {
      const cachedImproved = improvedCvCache.get(improvedCacheKey);
      if (cachedImproved) {
        return res.json(cachedImproved);
      }
    }

    const ai = getGeminiClient();

    const suggestionsBlock =
      normalizedSuggestions.length > 0
        ? normalizedSuggestions
            .map((s, idx) => {
              const lines = [`${idx + 1}. [${s.section}] ${s.title}`];
              if (s.detail) lines.push(`   Reason: ${s.detail}`);
              if (s.suggestedText) lines.push(`   Suggested wording: ${s.suggestedText}`);
              if (s.keywordsCovered.length > 0) {
                lines.push(`   Keywords to cover: ${s.keywordsCovered.join(', ')}`);
              }
              return lines.join('\n');
            })
            .join('\n')
        : 'Strengthen clarity, action verbs, measurable impact, and keyword alignment.';

    const jobBlock =
      jobTitle || jobSummary
        ? `TARGET ROLE:
- Role: ${jobTitle || 'Not specified'}${company ? ` (${company})` : ''}
- Summary: ${jobSummary || 'Not specified'}`
        : 'TARGET ROLE: Align with the target keywords listed below.';

    const prompt = `You are a meticulous resume editor.
Rewrite the candidate's resume below into a complete, ready-to-use example CV that:
1. STRICTLY PRESERVES THE ORIGINAL STYLE AND FORMAT of the input resume:
   - Keep the same overall layout, section order, heading capitalization/style (e.g., ALL CAPS vs Title Case), bullet markers (-, •, etc.), separator style (|, ·, —), date format, tone, and conciseness.
   - Keep the SAME language as the original resume (if the resume is in Spanish, write improvedResumeText in Spanish; if in English, write it in English).
   - Keep the candidate's real identity, contact info, employers, job titles, dates, degrees, and background intact. Never fabricate fake companies or degrees.
   - If a recommendation asks for a metric or contact detail that is not present in the original resume, use a clean bracketed placeholder like [X%] or [your.email@domain.com] so the candidate can fill in their real figure.
2. APPLIES EVERY RECOMMENDATION AND COVERS MISSING KEYWORDS:
   - Incorporate ALL recommendations listed below into their corresponding sections naturally.
   - Naturally weave all target/missing keywords into the appropriate sections (Professional Summary, Work Experience, Technical Skills, Projects & Certifications) using their exact standard spelling so ATS filters match them cleanly.
   - Replace passive phrasing with strong action verbs and clearer impact framing.
   - Do NOT wrap the resume in markdown code fences or add explanatory commentary inside improvedResumeText — output clean plain-text resume formatting only.

${jobBlock}

TARGET KEYWORDS (${targetKeywords.length}): ${targetKeywords.join(', ') || 'None'}
MISSING KEYWORDS TO INCORPORATE (${missingKeywords.length}): ${missingKeywords.join(', ') || 'None'}

RECOMMENDATIONS TO APPLY:
${suggestionsBlock}

ORIGINAL RESUME:
${resumeText.slice(0, 25000)}

Return JSON matching the schema:
- "improvedResumeText": the full improved resume preserving the exact original style and structure.
- "appliedChanges": 3 to 6 concise bullet points (in English) summarizing the concrete edits applied.
- "preservedStyleNotes": 1 short sentence (in English) describing which original layout/style traits were preserved.`;

    const improvedCvSchema = {
      type: Type.OBJECT,
      properties: {
        improvedResumeText: {
          type: Type.STRING,
          description:
            'Complete rewritten plain-text resume preserving the original style, layout, and language while applying all recommendations.',
        },
        appliedChanges: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '3 to 6 concise English summaries of the edits incorporated.',
        },
        preservedStyleNotes: {
          type: Type.STRING,
          description: '1 short English sentence noting the original style traits preserved.',
        },
      },
      required: ['improvedResumeText', 'appliedChanges', 'preservedStyleNotes'],
    };

    const parsed = await withModelFallback(
      async () => {
        const response = await ai.models.generateContent({
          model: FAST_TEXT_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: 'application/json',
            responseSchema: improvedCvSchema,
          },
        });
        return parseJsonFromModelText<ImprovedCvResponse>(response.text);
      },
      async () => {
        const response = await ai.models.generateContent({
          model: URL_CONTEXT_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: improvedCvSchema,
          },
        });
        return parseJsonFromModelText<ImprovedCvResponse>(response.text);
      }
    );

    const improvedResumeText =
      typeof parsed.improvedResumeText === 'string' ? parsed.improvedResumeText.trim() : '';

    if (!improvedResumeText) {
      throw new HttpError(500, 'Could not generate the improved resume right now. Please try again.');
    }

    const appliedChanges = Array.isArray(parsed.appliedChanges)
      ? parsed.appliedChanges
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 8)
          .map((item) => item.trim())
      : [];

    const preservedStyleNotes =
      typeof parsed.preservedStyleNotes === 'string' ? parsed.preservedStyleNotes.trim() : '';

    const improvedPayload = {
      improvedResumeText,
      appliedChanges,
      preservedStyleNotes,
    };
    improvedCvCache.set(improvedCacheKey, improvedPayload);
    return res.json(improvedPayload);
  } catch (err) {
    const httpErr = mapGeminiError(err);
    return res.status(httpErr.status).json({ error: httpErr.message });
  }
});

// Prevent any unknown /api/* path from falling through to HTML SPA fallback
app.all('/api/{*splat}', (_req, res) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FiltroCV server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
