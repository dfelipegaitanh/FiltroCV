import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileSearch,
  Lightbulb,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { CvDeepAnalysis, ExtractedJobContext, ImprovedCvResult } from '../lib/apiClient';
import {
  buildHighlightedSegments,
  evaluateResume,
  EvaluationResult,
  EvaluationVerdict,
} from '../lib/keywordMatcher';
import {
  CvVariableCheck,
  RESUME_SECTION_ORDER,
  ResumeSection,
  ResumeSuggestion,
} from '../lib/resumeAdvisor';

interface EvaluationReportProps {
  result: EvaluationResult | null;
  jobContext: ExtractedJobContext | null;
  cvVariables: CvVariableCheck[];
  fallbackSuggestions: ResumeSuggestion[];
  deepAnalysis: CvDeepAnalysis | null;
  isAnalyzingDeep: boolean;
  deepAnalysisError: string | null;
  onRetryDeepAnalysis?: () => void;
  improvedCv: ImprovedCvResult | null;
  isGeneratingImprovedCv: boolean;
  improvedCvError: string | null;
  onGenerateImprovedCv?: (options?: { forceRefresh?: boolean }) => void;
  resumeText: string | null;
  resumeFileName: string | null;
  hasPendingChanges: boolean;
}

type ActiveTab = 'keywords' | 'document' | 'suggested';
type KeywordFilter = 'all' | 'found' | 'missing';

function normalizeKey(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getVerdictForScore(score: number, threshold: number): EvaluationVerdict {
  if (score >= threshold) return 'aplica';
  if (score >= Math.max(40, threshold - 20)) return 'parcial';
  return 'no_aplica';
}

const VERDICT_META: Record<
  EvaluationVerdict,
  {
    label: string;
    textColor: string;
    barColor: string;
    Icon: typeof CheckCircle2;
  }
> = {
  aplica: {
    label: 'Good fit',
    textColor: 'text-emerald-700',
    barColor: 'bg-emerald-600',
    Icon: CheckCircle2,
  },
  parcial: {
    label: 'Partial fit',
    textColor: 'text-amber-700',
    barColor: 'bg-amber-500',
    Icon: AlertTriangle,
  },
  no_aplica: {
    label: 'Not a match yet',
    textColor: 'text-red-700',
    barColor: 'bg-red-600',
    Icon: XCircle,
  },
};

export function EvaluationReport({
  result,
  jobContext,
  cvVariables,
  fallbackSuggestions,
  deepAnalysis,
  isAnalyzingDeep,
  deepAnalysisError,
  onRetryDeepAnalysis,
  improvedCv,
  isGeneratingImprovedCv,
  improvedCvError,
  onGenerateImprovedCv,
  resumeText,
  resumeFileName,
  hasPendingChanges,
}: EvaluationReportProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('keywords');
  const [filter, setFilter] = useState<KeywordFilter>('all');
  const [copiedMissing, setCopiedMissing] = useState(false);
  const [copiedSuggestionId, setCopiedSuggestionId] = useState<string | null>(null);
  const [copiedImprovedCv, setCopiedImprovedCv] = useState(false);
  const [highlightImprovedKeywords, setHighlightImprovedKeywords] = useState(true);
  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState<string[]>([]);

  const missingKeywords = useMemo(
    () => (result ? result.keywords.filter((k) => !k.found) : []),
    [result]
  );

  const missingKeySet = useMemo(
    () => new Set(missingKeywords.map((k) => normalizeKey(k.keyword))),
    [missingKeywords]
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

  const improvedCvEvaluation = useMemo(() => {
    if (!result || !improvedCv?.improvedResumeText) return null;
    const allKeywords = result.keywords.map((k) => k.keyword);
    return evaluateResume(improvedCv.improvedResumeText, allKeywords, result.threshold);
  }, [result, improvedCv]);

  const improvedHighlightedSegments = useMemo(() => {
    if (!improvedCv?.improvedResumeText || !improvedCvEvaluation) return [];
    return buildHighlightedSegments(improvedCv.improvedResumeText, improvedCvEvaluation.allRanges);
  }, [improvedCv, improvedCvEvaluation]);

  const displayedSuggestions = useMemo(() => {
    const rawList =
      deepAnalysis && deepAnalysis.suggestions.length > 0
        ? deepAnalysis.suggestions
        : fallbackSuggestions;

    // Filter each suggestion's keywordsCovered against the current evaluation's actual missing keywords
    return rawList.map((item) => ({
      ...item,
      keywordsCovered: item.keywordsCovered.filter((kw) => missingKeySet.has(normalizeKey(kw))),
    }));
  }, [deepAnalysis, fallbackSuggestions, missingKeySet]);

  const resumeAlreadyStrong = Boolean(result && result.score > 90);

  // Reset selected toggles whenever a new evaluation or deep analysis arrives
  useEffect(() => {
    setSelectedSuggestionIds([]);
    setCopiedSuggestionId(null);
    setCopiedImprovedCv(false);
  }, [result, deepAnalysis]);

  // Auto-generate the Suggested CV when the user opens the tab and recommendations are ready
  useEffect(() => {
    if (
      !resumeAlreadyStrong &&
      activeTab === 'suggested' &&
      result &&
      !improvedCv &&
      !isGeneratingImprovedCv &&
      !improvedCvError &&
      !isAnalyzingDeep &&
      onGenerateImprovedCv
    ) {
      onGenerateImprovedCv();
    }
  }, [
    resumeAlreadyStrong,
    activeTab,
    result,
    improvedCv,
    isGeneratingImprovedCv,
    improvedCvError,
    isAnalyzingDeep,
    onGenerateImprovedCv,
  ]);

  const groupedSuggestions = useMemo(() => {
    const groups = new Map<ResumeSection, ResumeSuggestion[]>();
    for (const section of RESUME_SECTION_ORDER) {
      groups.set(section, []);
    }
    for (const suggestion of displayedSuggestions) {
      const bucket = groups.get(suggestion.section);
      if (bucket) {
        bucket.push(suggestion);
      } else {
        groups.get('Work Experience')?.push(suggestion);
      }
    }
    return RESUME_SECTION_ORDER.map((section) => ({
      section,
      items: groups.get(section) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [displayedSuggestions]);

  const selectedSet = useMemo(() => new Set(selectedSuggestionIds), [selectedSuggestionIds]);

  const simulation = useMemo(() => {
    if (!result) {
      return {
        simulatedScore: 0,
        scoreDelta: 0,
        newlyCoveredCount: 0,
        simulatedMatchedCount: 0,
        simulatedVerdict: 'no_aplica' as EvaluationVerdict,
        newlyCoveredKeywords: [] as string[],
      };
    }

    const newlyCoveredMap = new Map<string, string>();
    for (const suggestion of displayedSuggestions) {
      if (!selectedSet.has(suggestion.id)) continue;
      for (const kw of suggestion.keywordsCovered) {
        const norm = normalizeKey(kw);
        if (missingKeySet.has(norm) && !newlyCoveredMap.has(norm)) {
          newlyCoveredMap.set(norm, kw);
        }
      }
    }

    const newlyCoveredCount = newlyCoveredMap.size;
    const simulatedMatchedCount = Math.min(
      result.totalKeywords,
      result.matchedCount + newlyCoveredCount
    );
    const simulatedScore =
      result.totalKeywords === 0
        ? 0
        : Math.round((simulatedMatchedCount / result.totalKeywords) * 100);

    return {
      simulatedScore,
      scoreDelta: simulatedScore - result.score,
      newlyCoveredCount,
      simulatedMatchedCount,
      simulatedVerdict: getVerdictForScore(simulatedScore, result.threshold),
      newlyCoveredKeywords: Array.from(newlyCoveredMap.values()),
    };
  }, [result, displayedSuggestions, selectedSet, missingKeySet]);

  const selectableKeywordSuggestionIds = useMemo(
    () => displayedSuggestions.filter((s) => s.keywordsCovered.length > 0).map((s) => s.id),
    [displayedSuggestions]
  );

  const toggleSuggestion = (id: string) => {
    setSelectedSuggestionIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllBoosters = () => {
    const ids =
      selectableKeywordSuggestionIds.length > 0
        ? selectableKeywordSuggestionIds
        : displayedSuggestions.map((s) => s.id);
    setSelectedSuggestionIds(ids);
  };

  const handleResetSimulation = () => {
    setSelectedSuggestionIds([]);
  };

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

  const handleCopySuggestedText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSuggestionId(id);
      window.setTimeout(() => {
        setCopiedSuggestionId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleCopyImprovedCv = async () => {
    if (!improvedCv?.improvedResumeText) return;
    try {
      await navigator.clipboard.writeText(improvedCv.improvedResumeText);
      setCopiedImprovedCv(true);
      window.setTimeout(() => setCopiedImprovedCv(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const handleDownloadImprovedCv = () => {
    if (!improvedCv?.improvedResumeText) return;
    const baseName = (resumeFileName ?? 'resume')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 48);
    const blob = new Blob([improvedCv.improvedResumeText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${baseName || 'resume'}_suggested.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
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
          percentage, resume diagnosis, and section-by-section rewrite suggestions.
        </p>

        <div className="mt-8 w-full max-w-md border-t border-slate-200 pt-6 grid grid-cols-3 gap-4 text-left">
          <div>
            <p className="text-xs font-medium text-slate-900">Exact match</p>
            <p className="text-xs text-slate-500 mt-1">
              Score against manual or job-extracted keywords.
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-900">Section edits</p>
            <p className="text-xs text-slate-500 mt-1">
              Copy-ready wording grouped by resume section.
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-900">Score simulator</p>
            <p className="text-xs text-slate-500 mt-1">
              Preview your projected match before editing.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const verdictMeta = VERDICT_META[result.verdict];
  const VerdictIcon = verdictMeta.Icon;

  const verdictDescription =
    result.verdict === 'aplica'
      ? result.missingCount === 0
        ? `Your resume includes all ${result.totalKeywords} required keywords.`
        : `Matches ${result.matchedCount} of ${result.totalKeywords} keywords and meets the ${result.threshold}% threshold.`
      : result.verdict === 'parcial'
        ? `Matches ${result.matchedCount} of ${result.totalKeywords} keywords. Close to the ${result.threshold}% threshold, but consider adding the ${result.missingCount} missing terms.`
        : `Only matches ${result.matchedCount} of ${result.totalKeywords} keywords. ${result.missingCount} key terms are missing to reach the ${result.threshold}% threshold.`;

  const simulatedVerdictMeta = VERDICT_META[simulation.simulatedVerdict];
  const SimulatedVerdictIcon = simulatedVerdictMeta.Icon;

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

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 mt-3">
              <span className="font-mono tabular-nums text-5xl font-semibold tracking-tight text-slate-900">
                {result.score}%
              </span>

              {simulation.scoreDelta > 0 ? (
                <div className="inline-flex items-baseline gap-2 font-mono tabular-nums text-blue-700">
                  <ArrowRight className="w-4 h-4 self-center shrink-0" aria-hidden="true" />
                  <span className="text-2xl font-semibold">{simulation.simulatedScore}%</span>
                  <span className="text-xs font-medium">
                    (+{simulation.scoreDelta}% simulated)
                  </span>
                </div>
              ) : (
                <div
                  className={`inline-flex items-center gap-1.5 text-base font-semibold ${verdictMeta.textColor}`}
                >
                  <VerdictIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{verdictMeta.label}</span>
                </div>
              )}
            </div>
          </div>

          {hasPendingChanges && (
            <p className="text-xs font-medium text-amber-700">
              Unsaved changes — click Evaluate to refresh
            </p>
          )}
        </div>

        {/* Dual-Layer Progress Bar (Current + Simulated Gain) with Threshold Marker */}
        <div className="mt-5">
          <div className="relative h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
            {simulation.scoreDelta > 0 && (
              <div
                className="absolute top-0 bottom-0 left-0 bg-blue-400/75 rounded-full transition-all duration-200"
                style={{ width: `${simulation.simulatedScore}%` }}
                aria-hidden="true"
              />
            )}
            <div
              className={`relative h-full rounded-full transition-all duration-200 ${verdictMeta.barColor}`}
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

        <p className="text-sm text-slate-700 mt-4 leading-relaxed">{verdictDescription}</p>

        {/* Flat 3-column metric strip */}
        <dl className="grid grid-cols-3 divide-x divide-slate-200 border-t border-slate-200 mt-6 pt-5">
          <div className="pr-4">
            <dt className="text-xs text-slate-500">Matched</dt>
            <dd className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-0.5">
              {result.matchedCount}
              {simulation.newlyCoveredCount > 0 && (
                <span className="text-xs font-medium text-blue-700 ml-1.5">
                  → {simulation.simulatedMatchedCount}
                </span>
              )}
            </dd>
          </div>
          <div className="px-4">
            <dt className="text-xs text-slate-500">Missing</dt>
            <dd className="text-xl font-semibold font-mono tabular-nums text-red-700 mt-0.5">
              {result.missingCount}
              {simulation.newlyCoveredCount > 0 && (
                <span className="text-xs font-medium text-blue-700 ml-1.5">
                  → {result.missingCount - simulation.newlyCoveredCount}
                </span>
              )}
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
              <span>Reviewing structure, writing, measurable impact, and building section edits…</span>
            </div>
            <div className="h-3.5 w-3/4 bg-slate-100 rounded animate-pulse" />
            <div className="h-3.5 w-full bg-slate-100 rounded animate-pulse" />
          </div>
        ) : deepAnalysisError ? (
          <div
            className="flex items-start justify-between gap-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 mb-4"
            role="alert"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {deepAnalysisError} In the meantime, you can review the core resume checks and
                section-by-section edits below.
              </span>
            </div>
            {onRetryDeepAnalysis && (
              <button
                type="button"
                onClick={onRetryDeepAnalysis}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100/60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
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
                Missing keywords to cover
              </h3>
              <p className="text-sm text-slate-700 mt-1 leading-relaxed">
                {missingKeywords.map((item, idx) => {
                  const isCoveredInSim = simulation.newlyCoveredKeywords.some(
                    (k) => normalizeKey(k) === normalizeKey(item.keyword)
                  );
                  return (
                    <span key={item.keyword}>
                      <span
                        className={
                          isCoveredInSim
                            ? 'font-medium text-blue-700 line-through decoration-blue-400'
                            : 'font-medium text-red-700'
                        }
                        title={isCoveredInSim ? 'Covered by selected edits' : undefined}
                      >
                        {item.keyword}
                      </span>
                      {idx < missingKeywords.length - 1 ? (
                        <span className="text-slate-400 mx-1.5" aria-hidden="true">
                          ·
                        </span>
                      ) : null}
                    </span>
                  );
                })}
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

      {/* Section-Grouped Changes & Match Score Simulator */}
      {groupedSuggestions.length > 0 && (
        <section className="p-6 sm:p-8" aria-labelledby="suggestions-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              <h3
                id="suggestions-heading"
                className="text-sm font-semibold text-slate-900 tracking-tight"
              >
                Changes by resume section
              </h3>
            </div>

            <div className="flex items-center gap-2">
              {selectedSuggestionIds.length <
              (selectableKeywordSuggestionIds.length || displayedSuggestions.length) ? (
                <button
                  type="button"
                  onClick={handleSelectAllBoosters}
                  className="px-2.5 py-1 text-xs font-medium text-blue-700 hover:text-blue-800 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  Simulate all
                </button>
              ) : null}
              {selectedSuggestionIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleResetSimulation}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Match Simulator Readout Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-5 border-b border-slate-200 text-xs">
            {selectedSuggestionIds.length === 0 ? (
              <p className="text-slate-500">
                Check the changes you plan to apply to simulate your new match score, or copy the
                suggested wording directly into your resume.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="text-slate-500">Simulated match:</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {result.score}%
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  <span className="font-mono tabular-nums font-semibold text-blue-700">
                    {simulation.simulatedScore}%
                  </span>
                  {simulation.scoreDelta > 0 && (
                    <span className="font-mono tabular-nums font-medium text-emerald-700">
                      (+{simulation.scoreDelta}%)
                    </span>
                  )}
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${simulatedVerdictMeta.textColor}`}
                  >
                    <SimulatedVerdictIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{simulatedVerdictMeta.label}</span>
                  </span>
                </div>
                <span className="text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
                  {selectedSuggestionIds.length} selected
                </span>
              </>
            )}
          </div>

          {/* Section Groups */}
          <div className="divide-y divide-slate-200">
            {groupedSuggestions.map(({ section, items }) => (
              <div key={section} className="py-5 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-3 mb-3">
                  <h4 className="text-xs font-semibold text-slate-900 tracking-tight">
                    {section}
                  </h4>
                  <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0">
                    {items.length} {items.length === 1 ? 'change' : 'changes'}
                  </span>
                </div>

                <ul className="divide-y divide-slate-100">
                  {items.map((item) => {
                    const isSelected = selectedSet.has(item.id);
                    const isCopied = copiedSuggestionId === item.id;
                    const itemLift =
                      result.totalKeywords > 0 && item.keywordsCovered.length > 0
                        ? Math.round((item.keywordsCovered.length / result.totalKeywords) * 100)
                        : 0;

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
                      <li key={item.id} className="py-4 first:pt-0 last:pb-0">
                        <div className="flex items-start gap-3">
                          <input
                            id={`sim-${item.id}`}
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSuggestion(item.id)}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                            aria-label={`Include "${item.title}" in match simulation`}
                          />

                          <div className="min-w-0 flex-1">
                            {/* Unboxed metadata line */}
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
                              {itemLift > 0 && (
                                <>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="font-mono tabular-nums font-medium text-blue-700">
                                    +{itemLift}% match
                                  </span>
                                </>
                              )}
                            </div>

                            <label
                              htmlFor={`sim-${item.id}`}
                              className="block text-sm font-medium text-slate-900 cursor-pointer"
                            >
                              {item.title}
                            </label>

                            <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                              {item.detail}
                            </p>

                            {item.keywordsCovered.length > 0 && (
                              <p className="text-xs text-slate-500 mt-1.5">
                                <span>Covers missing: </span>
                                <span className="font-medium text-slate-800">
                                  {item.keywordsCovered.join(' · ')}
                                </span>
                              </p>
                            )}

                            {item.suggestedText && (
                              <div className="mt-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-slate-500 mb-1">
                                    Suggested wording
                                  </p>
                                  <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                                    {item.suggestedText}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopySuggestedText(item.id, item.suggestedText!)
                                  }
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check
                                        className="w-3.5 h-3.5 text-emerald-600"
                                        aria-hidden="true"
                                      />
                                      <span>Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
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
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'suggested'}
              onClick={() => setActiveTab('suggested')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'suggested'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Suggested CV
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
        ) : activeTab === 'document' ? (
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
        ) : (
          <div>
            {resumeAlreadyStrong ? (
              <div className="p-5 rounded-lg bg-emerald-50/70 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2
                  className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-emerald-950">
                    Your submitted resume already works well
                  </p>
                  <p className="text-xs sm:text-sm text-emerald-900/90 leading-relaxed">
                    With a{' '}
                    <span className="font-mono tabular-nums font-semibold">{result.score}%</span>{' '}
                    keyword match (
                    <span className="font-mono tabular-nums">
                      {result.matchedCount}/{result.totalKeywords}
                    </span>{' '}
                    keywords matched), your current CV is already strongly aligned with this role
                    and does not need a rewritten version.
                  </p>
                </div>
              </div>
            ) : isGeneratingImprovedCv ? (
              <div className="space-y-3 py-4" role="status" aria-live="polite">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin" aria-hidden="true" />
                  <span>
                    Drafting an improved CV in your original style with all recommendations applied…
                  </span>
                </div>
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="h-4 w-1/3 bg-slate-200/80 rounded animate-pulse" />
                  <div className="h-3 w-2/3 bg-slate-200/60 rounded animate-pulse" />
                  <div className="pt-2 space-y-2">
                    <div className="h-3 w-full bg-slate-200/60 rounded animate-pulse" />
                    <div className="h-3 w-11/12 bg-slate-200/60 rounded animate-pulse" />
                    <div className="h-3 w-5/6 bg-slate-200/60 rounded animate-pulse" />
                  </div>
                  <div className="pt-2 space-y-2">
                    <div className="h-3 w-1/4 bg-slate-200/80 rounded animate-pulse" />
                    <div className="h-3 w-full bg-slate-200/60 rounded animate-pulse" />
                    <div className="h-3 w-4/5 bg-slate-200/60 rounded animate-pulse" />
                  </div>
                </div>
              </div>
            ) : isAnalyzingDeep && !improvedCv ? (
              <div className="py-6 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin" aria-hidden="true" />
                  <span>
                    Finishing your resume recommendations so the suggested CV includes every edit…
                  </span>
                </div>
                {onGenerateImprovedCv && (
                  <button
                    type="button"
                    onClick={() => onGenerateImprovedCv()}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Generate now
                  </button>
                )}
              </div>
            ) : improvedCvError ? (
              <div
                className="flex items-start justify-between gap-3 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800"
                role="alert"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{improvedCvError}</span>
                </div>
                {onGenerateImprovedCv && (
                  <button
                    type="button"
                    onClick={() => onGenerateImprovedCv()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100/60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            ) : improvedCv ? (
              <div className="space-y-4">
                {/* Verified score delta + utility actions */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    {improvedCvEvaluation && (
                      <>
                        <span className="text-slate-500">Verified match:</span>
                        <span className="font-mono tabular-nums font-medium text-slate-700">
                          {result.score}%
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                        <span className="font-mono tabular-nums font-semibold text-emerald-700">
                          {improvedCvEvaluation.score}%
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {improvedCvEvaluation.matchedCount}/{improvedCvEvaluation.totalKeywords}{' '}
                          keywords matched
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setHighlightImprovedKeywords((prev) => !prev)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        highlightImprovedKeywords
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {highlightImprovedKeywords ? 'Highlights on' : 'Highlights off'}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyImprovedCv}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                    >
                      {copiedImprovedCv ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy CV</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadImprovedCv}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download .txt</span>
                    </button>

                    {onGenerateImprovedCv && (
                      <button
                        type="button"
                        onClick={() => onGenerateImprovedCv({ forceRefresh: true })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Regenerate</span>
                      </button>
                    )}
                  </div>
                </div>

                {improvedCv.preservedStyleNotes && (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {improvedCv.preservedStyleNotes}
                  </p>
                )}

                {/* Suggested CV document preview */}
                <div className="p-4 sm:p-5 rounded-lg bg-slate-50 border border-slate-200 max-h-[520px] overflow-y-auto text-sm text-slate-800 whitespace-pre-wrap leading-relaxed font-sans">
                  {highlightImprovedKeywords && improvedHighlightedSegments.length > 0
                    ? improvedHighlightedSegments.map((seg, i) =>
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
                      )
                    : improvedCv.improvedResumeText}
                </div>

                {/* Unboxed summary of applied edits */}
                {improvedCv.appliedChanges.length > 0 && (
                  <div className="pt-2 border-t border-slate-200">
                    <p className="text-xs font-semibold text-slate-900 mb-2">
                      Recommendations applied in this example
                    </p>
                    <ul className="space-y-1.5">
                      {improvedCv.appliedChanges.map((change, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-xs text-slate-600 leading-relaxed"
                        >
                          <Check
                            className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{change}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-8 text-center space-y-3">
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Generate a complete example CV that keeps your original style and structure while
                  weaving in every recommendation and missing keyword.
                </p>
                {onGenerateImprovedCv && (
                  <button
                    type="button"
                    onClick={() => onGenerateImprovedCv()}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  >
                    Generate suggested CV
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
