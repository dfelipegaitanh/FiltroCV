export interface ParsedHtmlJob {
  isHtml: boolean;
  text: string;
  detectedTitle?: string;
  detectedCompany?: string;
  usedStructuredData: boolean;
}

const HTML_TAG_HINT_REGEX =
  /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<(?:div|section|article|main|p|ul|ol|li|h[1-6]|span|br|table|script|meta)\b[^>]*>/i;

const CLOSING_TAG_REGEX = /<\/(?:html|body|div|section|article|main|p|ul|ol|li|h[1-6]|span|table|script)>/i;

/**
 * Heuristic to decide whether pasted input is HTML markup rather than plain text.
 */
export function looksLikeHtml(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.length < 10) return false;
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return true;
  }
  const hasOpening = HTML_TAG_HINT_REGEX.test(trimmed);
  const hasClosing = CLOSING_TAG_REGEX.test(trimmed);
  if (hasOpening && hasClosing) return true;
  // Fragment with multiple self-closing or paired tags
  const tagMatches = trimmed.match(/<\/?[a-z][a-z0-9]*(?:\s[^<>]{0,200})?\/?>/gi);
  return Boolean(hasOpening && tagMatches && tagMatches.length >= 3);
}

interface JsonLdJobPosting {
  title?: string;
  company?: string;
  location?: string;
  employmentType?: string;
  descriptionHtml?: string;
  qualifications?: string[];
  responsibilities?: string[];
  skills?: string[];
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    const cleaned = value.trim();
    if (cleaned) out.push(cleaned);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.name === 'string') collectStrings(obj.name, out);
    else if (typeof obj.text === 'string') collectStrings(obj.text, out);
  }
}

function findJobPostingNode(node: unknown, depth = 0): Record<string, unknown> | null {
  if (!node || depth > 8) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findJobPostingNode(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const rawType = obj['@type'];
    const isJobPosting =
      rawType === 'JobPosting' ||
      (Array.isArray(rawType) && rawType.includes('JobPosting'));
    if (isJobPosting) return obj;
    if (Array.isArray(obj['@graph'])) {
      const found = findJobPostingNode(obj['@graph'], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function extractJsonLdJobPosting(doc: Document): JsonLdJobPosting | null {
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    const raw = script.textContent?.trim();
    if (!raw || raw.length > 500_000) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const job = findJobPostingNode(parsed);
      if (!job) continue;

      const title = typeof job.title === 'string' ? job.title.trim() : undefined;
      const org = job.hiringOrganization as Record<string, unknown> | string | undefined;
      const company =
        typeof org === 'string'
          ? org.trim()
          : org && typeof org === 'object' && typeof org.name === 'string'
            ? org.name.trim()
            : undefined;

      const employmentTypes: string[] = [];
      collectStrings(job.employmentType, employmentTypes);

      const qualifications: string[] = [];
      collectStrings(job.qualifications, qualifications);
      collectStrings(job.experienceRequirements, qualifications);
      collectStrings(job.educationRequirements, qualifications);

      const responsibilities: string[] = [];
      collectStrings(job.responsibilities, responsibilities);

      const skills: string[] = [];
      collectStrings(job.skills, skills);

      const descriptionHtml =
        typeof job.description === 'string' ? job.description.trim() : undefined;

      if (title || descriptionHtml || skills.length > 0 || qualifications.length > 0) {
        return {
          title,
          company,
          employmentType: employmentTypes.join(', ') || undefined,
          descriptionHtml,
          qualifications,
          responsibilities,
          skills,
        };
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
}

const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'svg',
  'canvas',
  'template',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'nav',
  'footer',
  'aside',
  'form',
  'button',
  '[aria-hidden="true"]',
  '[hidden]',
].join(',');

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
]);

function extractReadableTextFromNode(root: Node): string {
  const chunks: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node.textContent ?? '').replace(/\s+/g, ' ');
      if (value.trim()) {
        chunks.push(value);
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName;

    if (tag === 'BR') {
      chunks.push('\n');
      return;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) {
      chunks.push(tag === 'LI' ? '\n- ' : '\n');
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }

    if (isBlock) {
      chunks.push('\n');
    }
  };

  walk(root);

  return chunks
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/-\s*\n/g, '')
    .trim();
}

function htmlFragmentToPlainText(fragment: string): string {
  if (!looksLikeHtml(fragment)) {
    return fragment.replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(fragment, 'text/html');
  doc.querySelectorAll(NOISE_SELECTORS).forEach((el) => el.remove());
  return extractReadableTextFromNode(doc.body);
}

/**
 * Safely parses raw HTML (full page or HTML snippet) into clean plain job text
 * using an inert DOMParser document (never executes scripts or touches live DOM).
 */
export function parseJobHtmlInput(rawInput: string): ParsedHtmlJob {
  const trimmed = rawInput.trim();
  if (!looksLikeHtml(trimmed) || typeof DOMParser === 'undefined') {
    return {
      isHtml: false,
      text: trimmed,
      usedStructuredData: false,
    };
  }

  // Cap raw HTML size to keep browser parsing instantaneous
  const boundedHtml = trimmed.slice(0, 1_500_000);
  const parser = new DOMParser();
  const doc = parser.parseFromString(boundedHtml, 'text/html');

  // 1. Prefer Schema.org JobPosting JSON-LD when available (common on major job boards)
  const jsonLd = extractJsonLdJobPosting(doc);
  if (jsonLd) {
    const parts: string[] = [];
    if (jsonLd.title) {
      parts.push(
        jsonLd.company ? `${jsonLd.title} — ${jsonLd.company}` : jsonLd.title
      );
    } else if (jsonLd.company) {
      parts.push(`Company: ${jsonLd.company}`);
    }
    if (jsonLd.employmentType) {
      parts.push(`Employment type: ${jsonLd.employmentType}`);
    }
    if (jsonLd.descriptionHtml) {
      const descText = htmlFragmentToPlainText(jsonLd.descriptionHtml);
      if (descText) parts.push(descText);
    }
    if (jsonLd.responsibilities && jsonLd.responsibilities.length > 0) {
      parts.push(
        `Responsibilities:\n${jsonLd.responsibilities.map((r) => `- ${htmlFragmentToPlainText(r)}`).join('\n')}`
      );
    }
    if (jsonLd.qualifications && jsonLd.qualifications.length > 0) {
      parts.push(
        `Qualifications:\n${jsonLd.qualifications.map((q) => `- ${htmlFragmentToPlainText(q)}`).join('\n')}`
      );
    }
    if (jsonLd.skills && jsonLd.skills.length > 0) {
      parts.push(`Skills: ${jsonLd.skills.join(', ')}`);
    }

    const structuredText = parts.join('\n\n').trim();
    if (structuredText.length >= 40) {
      return {
        isHtml: true,
        text: structuredText.slice(0, 25_000),
        detectedTitle: jsonLd.title,
        detectedCompany: jsonLd.company,
        usedStructuredData: true,
      };
    }
  }

  // 2. Capture useful page metadata before removing non-body elements
  const pageTitle =
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('title')?.textContent?.trim() ||
    '';
  const firstHeading = doc.querySelector('h1')?.textContent?.trim() || '';

  // Remove non-content elements from the inert document
  doc.querySelectorAll(NOISE_SELECTORS).forEach((el) => el.remove());

  // 3. Prefer focused job content containers when substantial
  const preferredSelectors = [
    '[class*="job-description"]',
    '[class*="jobDescription"]',
    '[id*="job-description"]',
    '[id*="jobDescription"]',
    '[data-testid*="job-description"]',
    'main',
    'article',
    '[role="main"]',
  ];

  let bodyText = '';
  for (const selector of preferredSelectors) {
    const candidate = doc.querySelector(selector);
    if (!candidate) continue;
    const extracted = extractReadableTextFromNode(candidate);
    if (extracted.length >= 120) {
      bodyText = extracted;
      break;
    }
  }

  if (!bodyText && doc.body) {
    bodyText = extractReadableTextFromNode(doc.body);
  }

  const headerLine = firstHeading || pageTitle;
  const combined =
    headerLine && bodyText && !bodyText.toLowerCase().includes(headerLine.toLowerCase().slice(0, 40))
      ? `${headerLine}\n\n${bodyText}`
      : bodyText || headerLine;

  return {
    isHtml: true,
    text: combined.trim().slice(0, 25_000),
    detectedTitle: firstHeading || pageTitle || undefined,
    usedStructuredData: false,
  };
}
