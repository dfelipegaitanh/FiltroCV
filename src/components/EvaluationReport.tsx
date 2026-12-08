import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCopy,
  FileSearch,
  Lightbulb,
  Loader2,
  XCircle,
} from 'lucide-react';
import { CvDeepAnalysis, ExtractedJobContext } from '../lib/apiClient';
import {
  buildHighlightedSegments,
  EvaluationResult,
} from '../lib/keywordMatcher';
import { CvVariableCheck, ResumeSuggestion } from '../lib/resumeAdvisor';

interface EvaluationReportProps {
  result: EvaluationResult | null;
  jobContext: ExtractedJobContext | null;
  cvVariables: CvVariableCheck[];
  fallbackSuggestions: ResumeSuggestion[];
  deepAnalysis: CvDeepAnalysis | null;
  isAnalyzingDeep: boolean;
  deepAnalysisError: string | null;
  resumeText: string | null;
  resumeFileName: string | null;
  hasPendingChanges: boolean;
}

type ActiveTab = 'keywords' | 'document';
type KeywordFilter = 'all' | 'found' | 'missing';

export function EvaluationReport({
  result,
  jobContext,
  cvVariables,
  fallbackSuggestions,
  deepAnalysis,
  isAnalyzingDeep,
  deepAnalysisError,
  resumeText,
  resumeFileName,
  hasPendingChanges,
}: EvaluationReportProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('keywords');
  const [filter, setFilter] = useState<KeywordFilter>('all');
  const [copiedMissing, setCopiedMissing] = useState(false);

  const missingKeywords = useMemo(
    () => (result ? result.keywords.filter((k) => !k.found) : []),
    [result]
  );

  const filteredKeywords = useMemo(() => {
    if (!result) return [];
    if (filter === 'found') return result.keywords.filter((k) => k.found);
    if (filter === 'missing') return result.keywords.filter((k) => !k.found);
    return result.keywords;
  }, [result, filter]);

  const highlightedSegments = useMemo(() => {
    if (!result || !resumeText) return [];
    return buildHighlightedSegments(resumeText, result.allRanges);
  }, [result, resumeText]);

  const displayedSuggestions =
    deepAnalysis && deepAnalysis.suggestions.length > 0
      ? deepAnalysis.suggestions
      : fallbackSuggestions;

  const handleCopyMissing = async () => {
    if (!missingKeywords.length) return;
    const text = missingKeywords.map((k) => k.keyword).join(', ');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMissing(true);
      window.setTimeout(() => setCopiedMissing(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  if (!result) {
    return (
      <div className="p-8 sm:p-10 flex flex-col items-center justify-center text-center min-h-[460px]">
        <FileSearch className="w-9 h-9 text-slate-300 mb-4" aria-hidden="true" />
        <h2 className="text-lg font-semibold text-slate-900">
          Evaluation results
        </h2>
        <p className="text-sm text-slate-500 max-w-md mt-2 leading-relaxed">
          Upload your resume (PDF, Word, or text), add target keywords or a job posting, and click{' '}
          <span className="font-medium text-slate-700">Evaluate resume</span> to see your match
          percentage and full resume diagnosis.
        </p>

        <div className="mt-8 w-full max-w-md border-t border-slate-200 pt-6 grid grid-cols-3 gap-4 text-left">
          <div>
            <p className="text-xs font-medium text-slate-900">Exact match</p>
            <p className="text-xs text-slate-500 mt-1">
              Score against manual or job-extracted keywords.
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-900">Resume quality</p>
            <p className="text-xs text-slate-500 mt-1">
              Clear verdict on whether your resume is strong or weak.
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-900">Suggestions</p>
            <p className="text-xs text-slate-500 mt-1">
              Actionable steps to strengthen your content.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const verdictConfig = {
    aplica: {
      label: 'Good fit',
      description:
        result.missingCount === 0
          ? `Your resume includes all ${result.totalKeywords} required keywords.`
          : `Matches ${result.matchedCount} of ${result.totalKeywords} keywords and meets the ${result.threshold}% threshold.`,
      textColor: 'text-emerald-700',
      barColor: 'bg-emerald-600',
      Icon: CheckCircle2,
    },
    parcial: {
      label: 'Partial fit',
      description: `Matches ${result.matchedCount} of ${result.totalKeywords} keywords. Close to the ${result.threshold}% threshold, but consider adding the ${result.missingCount} missing terms.`,
      textColor: 'text-amber-700',
      barColor: 'bg-amber-500',
      Icon: AlertTriangle,
    },
    no_aplica: {
      label: 'Not a match yet',
      description: `Only matches ${result.matchedCount} of ${result.totalKeywords} keywords. ${result.missingCount} key terms are missing to reach the ${result.threshold}% threshold.`,
      textColor: 'text-red-700',
      barColor: 'bg-red-600',
      Icon: XCircle,
    },
  }[result.verdict];

  const VerdictIcon = verdictConfig.Icon;

  const qualityConfig = deepAnalysis
    ? {
        bien: {
          badgeText: 'Strong resume',
          color: 'text-emerald-700',
          Icon: CheckCircle2,
        },
        regular: {
          badgeText: 'Fair · Room to improve',
          color: 'text-amber-700',
          Icon: AlertTriangle,
        },
        mal: {
          badgeText: 'Weak · Needs rework',
          color: 'text-red-700',
          Icon: XCircle,
        },
      }[deepAnalysis.cvQuality]
    : null;

  return (
    <div className="divide-y divide-slate-200">
      {/* Score & Verdict Summary */}
      <section className="p-6 sm:p-8" aria-live="polite">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className="truncate max-w-[240px]" title={resumeFileName ?? undefined}>
                {resumeFileName}
              </span>
              {jobContext?.jobTitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[240px] text-slate-700 font-medium">
                    {jobContext.jobTitle}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Evaluated {result.evaluatedAt}</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mt-3">
              <span className="font-mono tabular-nums text-5xl font-semibold tracking-tight text-slate-900">
                {result.score}%
              </span>
              <div
                className={`inline-flex items-center gap-1.5 text-base font-semibold ${verdictConfig.textColor}`}
              >
                <VerdictIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>{verdictConfig.label}</span>
              </div>
            </div>
          </div>

          {hasPendingChanges && (
            <p className="text-xs font-medium text-amber-700">
              Unsaved changes — click Evaluate to refresh
            </p>
          )}
        </div>

        {/* Clean Progress Bar with Threshold Marker */}
        <div className="mt-5">
          <div className="relative h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${verdictConfig.barColor}`}
              style={{ width: `${result.score}%` }}
              role="progressbar"
              aria-valuenow={result.score}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Keyword match ${result.score} percent`}
            />
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-slate-900/45"
              style={{ left: `${result.threshold}%` }}
              title={`Minimum threshold: ${result.threshold}%`}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
            <span>0%</span>
            <span>Minimum to apply: {result.threshold}%</span>
            <span>100%</span>
          </div>
        </div>

        <p className="text-sm text-slate-700 mt-4 leading-relaxed">
          {verdictConfig.description}
        </p>

        {/* Flat 3-column metric strip */}
        <dl className="grid grid-cols-3 divide-x divide-slate-200 border-t border-slate-200 mt-6 pt-5">
          <div className="pr-4">
            <dt className="text-xs text-slate-500">Matched</dt>
            <dd className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-0.5">
              {result.matchedCount}
            </dd>
          </div>
          <div className="px-4">
            <dt className="text-xs text-slate-500">Missing</dt>
            <dd className="text-xl font-semibold font-mono tabular-nums text-red-700 mt-0.5">
              {result.missingCount}
            </dd>
          </div>
          <div className="pl-4">
            <dt className="text-xs text-slate-500">Total checked</dt>
            <dd className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
              {result.totalKeywords}
            </dd>
          </div>
        </dl>
      </section>

      {/* Overall CV Quality Verdict */}
      <section className="p-6 sm:p-8" aria-labelledby="cv-diagnosis-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h3
            id="cv-diagnosis-heading"
            className="text-sm font-semibold text-slate-900 tracking-tight"
          >
            Resume diagnosis
          </h3>
          {qualityConfig && (
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${qualityConfig.color}`}
            >
              <qualityConfig.Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{qualityConfig.badgeText}</span>
            </span>
          )}
        </div>

        {isAnalyzingDeep ? (
          <div className="space-y-2.5 py-2" role="status" aria-live="polite">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin" aria-hidden="true" />
              <span>Reviewing structure, writing, measurable impact, and role alignment…</span>
            </div>
            <div className="h-3.5 w-3/4 bg-slate-100 rounded animate-pulse" />
            <div className="h-3.5 w-full bg-slate-100 rounded animate-pulse" />
          </div>
        ) : deepAnalysisError ? (
          <div
            className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 mb-4"
            role="alert"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {deepAnalysisError} In the meantime, you can review the core resume checks and
              suggestions below.
            </span>
          </div>
        ) : deepAnalysis ? (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-900">{deepAnalysis.cvQualityLabel}</p>
            <p className="text-sm text-slate-700 leading-relaxed">{deepAnalysis.overallSummary}</p>

            {deepAnalysis.strengths.length > 0 && (
              <div className="pt-1">
                <p className="text-xs font-medium text-slate-500 mb-1.5">What works well</p>
                <ul className="space-y-1">
                  {deepAnalysis.strengths.map((str, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs sm:text-sm text-slate-700"
                    >
                      <Check
                        className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-1"
                        aria-hidden="true"
                      />
                      <span>{str}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}

        {/* 4-variable structural checklist */}
        {cvVariables.length > 0 && (
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-200 mt-5 pt-5">
            {cvVariables.map((variable) => {
              const varMeta = {
                bien: { color: 'text-emerald-700', Icon: CheckCircle2 },
                mejorable: { color: 'text-amber-700', Icon: AlertTriangle },
                faltante: { color: 'text-red-700', Icon: XCircle },
              }[variable.status];
              const VarIcon = varMeta.Icon;

              return (
                <div key={variable.id}>
                  <dt className="text-xs text-slate-500">{variable.label}</dt>
                  <dd className={`mt-1 flex items-center gap-1 text-xs font-medium ${varMeta.color}`}>
                    <VarIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{variable.detail}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </section>

      {/* Missing keywords quick summary */}
      {missingKeywords.length > 0 && (
        <section className="px-6 py-4 sm:px-8 bg-slate-50/70">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-900">
                Missing keywords to add
              </h3>
              <p className="text-sm text-slate-700 mt-1 leading-relaxed">
                {missingKeywords.map((item, idx) => (
                  <span key={item.keyword}>
                    <span className="font-medium text-red-700">{item.keyword}</span>
                    {idx < missingKeywords.length - 1 ? (
                      <span className="text-slate-400 mx-1.5" aria-hidden="true">
                        ·
                      </span>
                    ) : null}
                  </span>
                ))}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyMissing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {copiedMissing ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Copy missing</span>
                </>
              )}
            </button>
          </div>
        </section>
      )}

      {/* Content Improvement Suggestions */}
      {displayedSuggestions.length > 0 && (
        <section className="p-6 sm:p-8" aria-labelledby="suggestions-heading">
          <div className="flex items-baseline justify-between gap-4 mb-4">
            <div className="flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              <h3
                id="suggestions-heading"
                className="text-sm font-semibold text-slate-900 tracking-tight"
              >
                Suggestions to improve your content
              </h3>
            </div>
            <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
              {displayedSuggestions.length}{' '}
              {displayedSuggestions.length === 1 ? 'tip' : 'tips'}
            </span>
          </div>

          <ul className="divide-y divide-slate-100">
            {displayedSuggestions.map((item) => {
              const priorityMeta = {
                alta: {
                  label: 'High priority',
                  color: 'text-red-700',
                  Icon: AlertTriangle,
                },
                media: {
                  label: 'Recommended',
                  color: 'text-amber-700',
                  Icon: ArrowUpRight,
                },
                positiva: {
                  label: 'Strength',
                  color: 'text-emerald-700',
                  Icon: CheckCircle2,
                },
              }[item.priority];

              const PriorityIcon = priorityMeta.Icon;

              return (
                <li key={item.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs mb-1">
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${priorityMeta.color}`}
                    >
                      <PriorityIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{priorityMeta.label}</span>
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-500">{item.category}</span>
                  </div>

                  <p className="text-sm font-medium text-slate-900">{item.title}</p>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                    {item.detail}
                  </p>
                  {item.example && (
                    <p className="text-xs text-slate-500 mt-1.5 italic leading-relaxed">
                      {item.example}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Detailed Tabs */}
      <section className="p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          {/* Primary View Switcher */}
          <div
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="tablist"
            aria-label="Result details view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'keywords'}
              onClick={() => setActiveTab('keywords')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'keywords'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Keyword breakdown
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'document'}
              onClick={() => setActiveTab('document')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'document'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Extracted text
            </button>
          </div>

          {/* Filter Buttons for Keywords Table */}
          {activeTab === 'keywords' && (
            <div className="inline-flex items-center gap-1 text-xs">
              {(
                [
                  { id: 'all', label: `All (${result.totalKeywords})` },
                  { id: 'found', label: `Matched (${result.matchedCount})` },
                  { id: 'missing', label: `Missing (${result.missingCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeTab === 'keywords' ? (
          filteredKeywords.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No keywords in this category.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="pb-2.5 pr-4 font-medium">Keyword</th>
                    <th className="pb-2.5 px-4 font-medium whitespace-nowrap">Status</th>
                    <th className="pb-2.5 pl-4 font-medium text-right whitespace-nowrap">
                      Mentions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredKeywords.map((item) => (
                    <tr
                      key={item.keyword}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="py-3 pr-4 align-top">
                        <p className="text-sm font-medium text-slate-900">{item.keyword}</p>
                        {item.found && item.snippets[0] && (
                          <p className="text-xs text-slate-500 mt-0.5 line-clamp-2 leading-relaxed">
                            “{item.snippets[0]}”
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        {item.found ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Matched</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                            <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Missing</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 pl-4 align-top text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {item.count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div>
            <p className="text-xs text-slate-500 mb-3">
              Keywords matched inside your resume are highlighted in green.
            </p>
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 max-h-[420px] overflow-y-auto text-sm text-slate-700 whitespace-pre-wrap leading-relaxed font-sans">
              {highlightedSegments.map((seg, i) =>
                seg.highlighted ? (
                  <mark
                    key={i}
                    className="bg-emerald-100 text-emerald-950 rounded-xs px-0.5 font-medium"
                  >
                    {seg.text}
                  </mark>
                ) : (
                  <span key={i}>{seg.text}</span>
                )
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
