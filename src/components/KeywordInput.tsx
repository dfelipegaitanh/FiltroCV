import React, { useState } from 'react';
import { AlertCircle, Link2, Loader2, Plus, Search, X } from 'lucide-react';
import { ExtractedJobContext } from '../lib/apiClient';
import { looksLikeHtml, parseJobHtmlInput } from '../lib/htmlJobParser';
import { parseKeywordInput } from '../lib/keywordMatcher';

export type JobSourceMode = 'manual' | 'text' | 'url';

interface KeywordInputProps {
  sourceMode: JobSourceMode;
  onSourceModeChange: (mode: JobSourceMode) => void;
  keywords: string[];
  draft: string;
  onDraftChange: (value: string) => void;
  onAddKeywords: (items: string[]) => void;
  onRemoveKeyword: (keyword: string) => void;
  onClearAll: () => void;
  jobUrl: string;
  onJobUrlChange: (value: string) => void;
  jobOfferText: string;
  onJobOfferTextChange: (value: string) => void;
  jobContext: ExtractedJobContext | null;
  onClearJobContext: () => void;
  onExtractFromOffer: () => void;
  isExtracting: boolean;
  extractError: string | null;
}

const PRESETS: Array<{ label: string; keywords: string[] }> = [
  {
    label: 'Web Development',
    keywords: ['React', 'TypeScript', 'Tailwind CSS', 'Git', 'REST APIs', 'Scrum', 'Node.js', 'SQL'],
  },
  {
    label: 'Data & BI',
    keywords: ['Python', 'SQL', 'Power BI', 'Excel', 'ETL', 'Statistics', 'English'],
  },
  {
    label: 'Digital Marketing',
    keywords: ['SEO', 'Google Ads', 'Meta Ads', 'Analytics', 'Copywriting', 'CRM', 'Email Marketing'],
  },
];

const SAMPLE_JOB_OFFER = `We are looking for a Senior Frontend Developer to lead new features across our SaaS web platform.

Key requirements:
- 4+ years of experience with React, TypeScript, and modern JavaScript.
- Strong command of Tailwind CSS, HTML5, and responsive UI design.
- Experience integrating REST APIs and GraphQL endpoints.
- Hands-on experience with automated testing (Jest or Testing Library) and Git workflows.
- Agile collaboration within Scrum teams.
- Nice to have: Node.js, Docker, and AWS deployment experience.
- Fluent English for technical documentation and cross-functional communication.`;

export function KeywordInput({
  sourceMode,
  onSourceModeChange,
  keywords,
  draft,
  onDraftChange,
  onAddKeywords,
  onRemoveKeyword,
  onClearAll,
  jobUrl,
  onJobUrlChange,
  jobOfferText,
  onJobOfferTextChange,
  jobContext,
  onClearJobContext,
  onExtractFromOffer,
  isExtracting,
  extractError,
}: KeywordInputProps) {
  const [htmlNotice, setHtmlNotice] = useState<string | null>(null);

  const commitDraft = () => {
    const parsed = parseKeywordInput(draft);
    if (parsed.length > 0) {
      onAddKeywords(parsed);
      onDraftChange('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitDraft();
    } else if (e.key === 'Backspace' && draft === '' && keywords.length > 0) {
      onRemoveKeyword(keywords[keywords.length - 1]);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (/[,;\n\r]/.test(pasted)) {
      e.preventDefault();
      const parsed = parseKeywordInput(pasted);
      if (parsed.length > 0) {
        onAddKeywords(parsed);
      }
    }
  };

  const handleJobTextPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    if (!looksLikeHtml(pasted)) {
      setHtmlNotice(null);
      return;
    }

    const parsed = parseJobHtmlInput(pasted);
    if (parsed.isHtml && parsed.text.length >= 20) {
      e.preventDefault();
      onJobOfferTextChange(parsed.text);
      setHtmlNotice(
        parsed.usedStructuredData
          ? 'Parsed job posting from pasted HTML (structured job data detected).'
          : 'Parsed readable job description from pasted HTML.'
      );
    }
  };

  const handleCleanRawHtml = () => {
    const parsed = parseJobHtmlInput(jobOfferText);
    if (parsed.isHtml && parsed.text.length >= 20) {
      onJobOfferTextChange(parsed.text);
      setHtmlNotice(
        parsed.usedStructuredData
          ? 'Parsed job posting from HTML (structured job data detected).'
          : 'Parsed readable job description from HTML.'
      );
    }
  };

  const rawHtmlInTextarea = sourceMode === 'text' && looksLikeHtml(jobOfferText);

  const canExtract =
    !isExtracting &&
    ((sourceMode === 'url' && jobUrl.trim().length > 0) ||
      (sourceMode === 'text' && jobOfferText.trim().length >= 20));

  return (
    <section className="p-6" aria-labelledby="step-keywords-heading">
      <div className="flex items-baseline justify-between gap-4 mb-3">
        <div>
          <h2
            id="step-keywords-heading"
            className="text-base font-semibold text-slate-900 tracking-tight"
          >
            02. Role requirements
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Enter keywords manually or extract them from a job description or URL.
          </p>
        </div>

        {keywords.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-xs"
          >
            Clear ({keywords.length})
          </button>
        )}
      </div>

      {/* Mode Switcher: Manual Keywords | Job Text | Job URL */}
      <div
        className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-4"
        role="tablist"
        aria-label="Job requirements source"
      >
        {(
          [
            { id: 'manual', label: 'Keywords' },
            { id: 'text', label: 'Job text' },
            { id: 'url', label: 'Job URL' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={sourceMode === tab.id}
            onClick={() => onSourceModeChange(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sourceMode === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Manual keywords */}
      {sourceMode === 'manual' && (
        <div>
          <div className="flex gap-2">
            <label htmlFor="keyword-field" className="sr-only">
              Add keywords
            </label>
            <input
              id="keyword-field"
              type="text"
              value={draft}
              onChange={(e) => onDraftChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="e.g. React, TypeScript, Excel, SQL..."
              className="flex-1 min-w-0 h-10 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
            />
            <button
              type="button"
              onClick={commitDraft}
              disabled={!draft.trim()}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 disabled:hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add</span>
            </button>
          </div>

          {keywords.length === 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
              <span>Quick templates:</span>
              {PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onAddKeywords(preset.keywords)}
                  className="text-slate-700 hover:text-blue-700 underline underline-offset-4 decoration-slate-300 hover:decoration-blue-600 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-xs"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Job Offer Text or HTML */}
      {sourceMode === 'text' && (
        <div className="space-y-3">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="job-offer-textarea" className="text-xs font-medium text-slate-600">
                Job description or HTML
              </label>
              <div className="flex items-center gap-3">
                {rawHtmlInTextarea && (
                  <button
                    type="button"
                    onClick={handleCleanRawHtml}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Clean HTML
                  </button>
                )}
                {!jobOfferText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setHtmlNotice(null);
                      onJobOfferTextChange(SAMPLE_JOB_OFFER);
                    }}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Load sample job
                  </button>
                )}
              </div>
            </div>
            <textarea
              id="job-offer-textarea"
              value={jobOfferText}
              onChange={(e) => {
                if (!e.target.value.trim()) setHtmlNotice(null);
                onJobOfferTextChange(e.target.value);
              }}
              onPaste={handleJobTextPaste}
              rows={5}
              placeholder="Paste the job posting text or raw HTML from a job page (requirements, responsibilities, technologies)..."
              className="w-full p-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg resize-y min-h-[124px] leading-relaxed focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
            />
            {htmlNotice && jobOfferText.trim() && (
              <p className="text-xs text-emerald-700 mt-1.5">{htmlNotice}</p>
            )}
            {rawHtmlInTextarea && (
              <p className="text-xs text-slate-500 mt-1.5">
                HTML detected — it will be parsed automatically when extracting keywords, or click
                Clean HTML to preview now.
              </p>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Extract keywords now or click Evaluate directly.
            </span>
            <button
              type="button"
              onClick={onExtractFromOffer}
              disabled={!canExtract}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Extracting…</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Extract keywords</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Job Offer URL */}
      {sourceMode === 'url' && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <label htmlFor="job-url-input" className="sr-only">
              Job posting URL
            </label>
            <div className="relative flex-1 min-w-0">
              <Link2
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="job-url-input"
                type="url"
                value={jobUrl}
                onChange={(e) => onJobUrlChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (canExtract) onExtractFromOffer();
                  }
                }}
                placeholder="https://company.com/careers/role"
                className="w-full h-10 pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={onExtractFromOffer}
              disabled={!canExtract}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Reading…</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Extract</span>
                </>
              )}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Works with public job listings. If a portal requires sign-in, paste the description in
            the Job text tab.
          </p>
        </div>
      )}

      {/* Extraction error banner */}
      {extractError && (
        <div
          className="flex items-start gap-2.5 mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
          role="alert"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1.5">
            <p>{extractError}</p>
            {sourceMode === 'url' && (
              <button
                type="button"
                onClick={() => onSourceModeChange('text')}
                className="font-medium text-red-800 underline underline-offset-2 cursor-pointer"
              >
                Switch to Job text
              </button>
            )}
          </div>
        </div>
      )}

      {/* Detected Job Offer Summary */}
      {jobContext && (jobContext.jobTitle || jobContext.summary) && (
        <div className="mt-4 pt-3.5 border-t border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {jobContext.jobTitle || 'Detected job posting'}
              {jobContext.company ? ` · ${jobContext.company}` : ''}
            </p>
            {jobContext.summary && (
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {jobContext.summary}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClearJobContext}
            className="text-xs text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Remove job
          </button>
        </div>
      )}

      {/* Active Keyword List (always visible & editable when present) */}
      {keywords.length > 0 && (
        <div className="mt-4">
          {sourceMode !== 'manual' && (
            <p className="text-xs text-slate-500 mb-2">
              Detected keywords ({keywords.length}) — click any keyword to remove it:
            </p>
          )}
          <div
            className="flex flex-wrap gap-2"
            role="list"
            aria-label="Keywords to evaluate"
          >
            {keywords.map((kw) => (
              <button
                key={kw}
                type="button"
                onClick={() => onRemoveKeyword(kw)}
                className="group inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-red-50 hover:text-red-700 border border-slate-200 hover:border-red-200 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                title={`Remove "${kw}"`}
              >
                <span>{kw}</span>
                <X
                  className="w-3.5 h-3.5 text-slate-400 group-hover:text-red-600 transition-colors"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
