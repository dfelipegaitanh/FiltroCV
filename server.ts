import 'dotenv/config';
import express from 'express';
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

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (err instanceof HttpError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if (attempt < maxRetries) {
        const delayMs = 400 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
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

  const message = err instanceof Error ? err.message : String(err);
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : undefined;

  console.error('[FiltroCV API error]', { status, message: message.slice(0, 300) });

  if (
    status === 403 ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('API_KEY_INVALID')
  ) {
    return new HttpError(
      401,
      'Gemini authentication failed. Please check your API key in Settings > Secrets.'
    );
  }

  if (status === 429 || message.includes('RESOURCE_EXHAUSTED')) {
    return new HttpError(
      429,
      'Temporary rate limit reached. Please wait a few seconds and try again.'
    );
  }

  return new HttpError(
    500,
    'Could not complete the analysis right now. Please try again.'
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
    priority: 'alta' | 'media';
    category: string;
    title: string;
    detail: string;
    example?: string;
  }>;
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

    const ai = getGeminiClient();

    if (mode === 'url') {
      if (typeof body.url !== 'string') {
        throw new HttpError(400, 'Please provide a job posting URL.');
      }
      const safeUrl = validatePublicHttpUrl(body.url);

      const parsed = await withRetry(async () => {
        const response = await ai.models.generateContent({
          model: URL_CONTEXT_MODEL,
          contents: `Analyze the job posting at this URL: ${safeUrl}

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
}`,
          config: {
            tools: [{ urlContext: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        return parseJsonFromModelText<ExtractedJobResponse>(response.text);
      });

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

      return res.json({
        jobTitle: typeof parsed.jobTitle === 'string' ? parsed.jobTitle.trim() : '',
        company: typeof parsed.company === 'string' ? parsed.company.trim() : '',
        summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
        keywords,
        sourceUrl: safeUrl,
      });
    }

    // mode === 'text'
    if (typeof body.jobText !== 'string' || body.jobText.trim().length < 20) {
      throw new HttpError(
        400,
        'Please paste a job description with at least 20 characters.'
      );
    }

    const trimmedJobText = body.jobText.trim().slice(0, 25000);

    const parsed = await withRetry(async () => {
      const response = await ai.models.generateContent({
        model: FAST_TEXT_MODEL,
        contents: `Extract the role title, company (if mentioned), a brief summary in English, and the most important keywords from this job posting to match against a candidate's resume.

Rules for keywords:
- Return 8 to 15 concrete keywords (1 to 3 words each: tools, technologies, frameworks, methodologies, certifications, languages, or specific skills).
- Keep technical terms in their standard spelling (e.g., Python, SQL, Power BI, Scrum, React).
- Avoid generic filler like "proactive" or "team player" unless central to the role.

JOB POSTING:
${trimmedJobText}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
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
          },
        },
      });

      return parseJsonFromModelText<ExtractedJobResponse>(response.text);
    });

    const keywords = normalizeKeywordList(parsed.keywords);

    if (keywords.length === 0) {
      throw new HttpError(
        422,
        'No clear keywords were detected in the pasted text. Make sure it contains a job description.'
      );
    }

    return res.json({
      jobTitle: typeof parsed.jobTitle === 'string' ? parsed.jobTitle.trim() : '',
      company: typeof parsed.company === 'string' ? parsed.company.trim() : '',
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
      keywords,
    });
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

    const ai = getGeminiClient();

    const jobContextBlock = jobTitle || jobSummary
      ? `JOB CONTEXT:
- Role: ${jobTitle || 'Not specified'}${company ? ` (${company})` : ''}
- Summary: ${jobSummary || 'Not specified'}`
      : 'JOB CONTEXT: Direct evaluation against a target keyword list.';

    const prompt = `You are a hiring specialist and resume reviewer.
Give an honest, direct assessment of whether the following resume is GOOD ("bien"), FAIR ("regular"), or POOR ("mal"), considering:
1. Alignment with the target keywords and role.
2. Structure and essential sections (summary, experience, education, skills, contact details).
3. Impact and measurable results (concrete metrics vs. generic task lists).
4. Writing clarity (action verbs, conciseness, scannability).

EXACT MATCH METRICS (do not contradict these or invent different percentages):
- Keyword match score: ${score}% (minimum threshold: ${threshold}%)
- Matched keywords (${matchedKeywords.length}): ${matchedKeywords.join(', ') || 'None'}
- Missing keywords (${missingKeywords.length}): ${missingKeywords.join(', ') || 'None'}

${jobContextBlock}

CANDIDATE RESUME:
${resumeText.slice(0, 25000)}

Output instructions in natural, direct English:
- "cvQuality": must be exactly "bien" (well-crafted, clear, strong resume), "regular" (solid base with notable gaps), or "mal" (weak, sparse, unstructured, or poorly aligned).
- "cvQualityLabel": short 3 to 7 word headline indicating overall resume quality (e.g., "Your resume is well-structured", "Your resume is fair and needs adjustments", "Your resume needs major improvements").
- "overallSummary": 2 to 3 clear sentences stating directly whether the resume is strong or weak, why, and how ready it is for this role.
- "strengths": 2 to 3 real strengths observed in this resume.
- "suggestions": 3 to 5 specific, actionable suggestions tailored to this resume (including how to incorporate missing keywords, how to quantify achievements from their actual experience, or structural/writing fixes). Include a short "example" rewrite when helpful.`;

    const parsed = await withRetry(async () => {
      const response = await ai.models.generateContent({
        model: FAST_TEXT_MODEL,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseSchema: {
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
                    priority: {
                      type: Type.STRING,
                      description: 'Must be "alta" or "media".',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'Short category in English (e.g. Keywords, Impact, Writing, Structure).',
                    },
                    title: {
                      type: Type.STRING,
                      description: 'Short actionable suggestion title in English.',
                    },
                    detail: {
                      type: Type.STRING,
                      description: 'Concrete explanation grounded in this resume in English.',
                    },
                    example: {
                      type: Type.STRING,
                      description: 'Optional brief rewrite example in English.',
                    },
                  },
                  required: ['priority', 'category', 'title', 'detail'],
                },
              },
            },
            required: ['cvQuality', 'cvQualityLabel', 'overallSummary', 'strengths', 'suggestions'],
          },
        },
      });

      return parseJsonFromModelText<AnalyzedCvResponse>(response.text);
    });

    const validQuality =
      parsed.cvQuality === 'bien' || parsed.cvQuality === 'regular' || parsed.cvQuality === 'mal'
        ? parsed.cvQuality
        : 'regular';

    const sanitizedSuggestions = Array.isArray(parsed.suggestions)
      ? parsed.suggestions
          .filter((s) => s && typeof s.title === 'string' && typeof s.detail === 'string')
          .slice(0, 6)
          .map((s, idx) => ({
            id: `ai-suggestion-${idx}`,
            priority: s.priority === 'alta' ? 'alta' : 'media',
            category: typeof s.category === 'string' && s.category.trim() ? s.category.trim() : 'Content',
            title: s.title.trim(),
            detail: s.detail.trim(),
            example: typeof s.example === 'string' && s.example.trim() ? s.example.trim() : undefined,
          }))
      : [];

    const sanitizedStrengths = Array.isArray(parsed.strengths)
      ? parsed.strengths
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 4)
          .map((s) => s.trim())
      : [];

    return res.json({
      cvQuality: validQuality,
      cvQualityLabel:
        typeof parsed.cvQualityLabel === 'string' && parsed.cvQualityLabel.trim()
          ? parsed.cvQualityLabel.trim()
          : 'Resume Diagnosis',
      overallSummary:
        typeof parsed.overallSummary === 'string' ? parsed.overallSummary.trim() : '',
      strengths: sanitizedStrengths,
      suggestions: sanitizedSuggestions,
    });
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
