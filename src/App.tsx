import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Loader2, RotateCcw } from 'lucide-react';
import {
  createSampleResume,
  ParsedResume,
  parseResumeFile,
  SAMPLE_KEYWORDS,
} from './lib/documentParser';
import {
  analyzeResumeContent,
  CvDeepAnalysis,
  ExtractedJobContext,
  extractJobKeywords,
  generateImprovedCv,
  ImprovedCvResult,
} from './lib/apiClient';
import {
  evaluateResume,
  EvaluationResult,
  parseKeywordInput,
} from './lib/keywordMatcher';
import {
  evaluateCvVariables,
  generateResumeSuggestions,
} from './lib/resumeAdvisor';
import { looksLikeHtml, parseJobHtmlInput } from './lib/htmlJobParser';
import { ResumeInputMode, ResumeUpload } from './components/ResumeUpload';
import { JobSourceMode, KeywordInput } from './components/KeywordInput';
import { EvaluationReport } from './components/EvaluationReport';

const DRAFT_STORAGE_KEY = 'filtrocv_draft_inputs_v1';

interface SavedDraftInputs {
  inputMode?: ResumeInputMode;
  pastedText?: string;
  jobSourceMode?: JobSourceMode;
  jobUrl?: string;
  jobOfferText?: string;
}

function loadSavedDraft(): SavedDraftInputs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedDraftInputs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export default function App() {
  const initialDraft = useMemo(() => loadSavedDraft(), []);

  // Step 1: Resume state
  const [inputMode, setInputMode] = useState<ResumeInputMode>(
    initialDraft.inputMode === 'text' ? 'text' : 'file'
  );
  const [resume, setResume] = useState<ParsedResume | null>(null);
  const [pastedText, setPastedText] = useState(
    typeof initialDraft.pastedText === 'string' ? initialDraft.pastedText : ''
  );
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  // Step 2: Job / Keywords state
  const [jobSourceMode, setJobSourceMode] = useState<JobSourceMode>(
    initialDraft.jobSourceMode === 'text' || initialDraft.jobSourceMode === 'url'
      ? initialDraft.jobSourceMode
      : 'manual'
  );
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [jobUrl, setJobUrl] = useState(
    typeof initialDraft.jobUrl === 'string' ? initialDraft.jobUrl : ''
  );
  const [jobOfferText, setJobOfferText] = useState(
    typeof initialDraft.jobOfferText === 'string' ? initialDraft.jobOfferText : ''
  );
  const [jobContext, setJobContext] = useState<ExtractedJobContext | null>(null);
  const [lastExtractedSource, setLastExtractedSource] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Evaluation state
  const [threshold, setThreshold] = useState<number>(70);
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const [evaluatedSnapshot, setEvaluatedSnapshot] = useState<{
    text: string;
    label: string;
  } | null>(null);
  const [deepAnalysis, setDeepAnalysis] = useState<CvDeepAnalysis | null>(null);
  const [isAnalyzingDeep, setIsAnalyzingDeep] = useState(false);
  const [deepAnalysisError, setDeepAnalysisError] = useState<string | null>(null);
  const [improvedCv, setImprovedCv] = useState<ImprovedCvResult | null>(null);
  const [isGeneratingImprovedCv, setIsGeneratingImprovedCv] = useState(false);
  const [improvedCvError, setImprovedCvError] = useState<string | null>(null);
  const [hasPendingChanges, setHasPendingChanges] = useState(false);

  const analysisSeqRef = useRef(0);
  const improvedCvSeqRef = useRef(0);

  // Persist pasted resume text and job offer inputs across reloads
  useEffect(() => {
    try {
      const payload: SavedDraftInputs = {
        inputMode,
        pastedText: pastedText.slice(0, 30000),
        jobSourceMode,
        jobUrl: jobUrl.slice(0, 2048),
        jobOfferText: jobOfferText.slice(0, 30000),
      };
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }, [inputMode, pastedText, jobSourceMode, jobUrl, jobOfferText]);

  const activeResumeText = inputMode === 'file' ? (resume?.text ?? '') : pastedText.trim();
  const activeResumeLabel =
    inputMode === 'file' ? (resume?.fileName ?? null) : 'Pasted resume text';

  const cvVariables = useMemo(() => {
    if (!evaluatedSnapshot) return [];
    return evaluateCvVariables(evaluatedSnapshot.text);
  }, [evaluatedSnapshot]);

  const fallbackSuggestions = useMemo(() => {
    if (!result || !evaluatedSnapshot) return [];
    return generateResumeSuggestions(evaluatedSnapshot.text, result);
  }, [result, evaluatedSnapshot]);

  const markDirtyIfEvaluated = () => {
    if (result) {
      setHasPendingChanges(true);
    }
  };

  const handleInputModeChange = (mode: ResumeInputMode) => {
    if (mode === inputMode) return;
    setInputMode(mode);
    markDirtyIfEvaluated();
  };

  const handleFileSelected = async (file: File) => {
    setIsParsing(true);
    setParseError(null);
    try {
      const parsed = await parseResumeFile(file);
      setResume(parsed);
      markDirtyIfEvaluated();
    } catch (err) {
      setResume(null);
      setParseError(
        err instanceof Error
          ? err.message
          : 'An error occurred while reading the file. Please try again.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const clearImprovedCvState = () => {
    improvedCvSeqRef.current++;
    setImprovedCv(null);
    setImprovedCvError(null);
    setIsGeneratingImprovedCv(false);
  };

  const handleRemoveResume = () => {
    setResume(null);
    setParseError(null);
    if (inputMode === 'file') {
      setResult(null);
      setEvaluatedSnapshot(null);
      setDeepAnalysis(null);
      setDeepAnalysisError(null);
      clearImprovedCvState();
      setHasPendingChanges(false);
    }
  };

  const handlePastedTextChange = (value: string) => {
    setPastedText(value);
    if (!value.trim() && inputMode === 'text') {
      setResult(null);
      setEvaluatedSnapshot(null);
      setDeepAnalysis(null);
      setDeepAnalysisError(null);
      clearImprovedCvState();
      setHasPendingChanges(false);
    } else {
      markDirtyIfEvaluated();
    }
  };

  const runDeepAnalysis = async (
    textToAnalyze: string,
    evaluation: EvaluationResult,
    activeJobContext: ExtractedJobContext | null
  ) => {
    const seq = ++analysisSeqRef.current;
    setIsAnalyzingDeep(true);
    setDeepAnalysisError(null);
    setDeepAnalysis(null);

    try {
      const analysis = await analyzeResumeContent({
        resumeText: textToAnalyze,
        matchedKeywords: evaluation.keywords.filter((k) => k.found).map((k) => k.keyword),
        missingKeywords: evaluation.keywords.filter((k) => !k.found).map((k) => k.keyword),
        score: evaluation.score,
        threshold: evaluation.threshold,
        jobContext: activeJobContext
          ? {
              jobTitle: activeJobContext.jobTitle,
              company: activeJobContext.company,
              summary: activeJobContext.summary,
            }
          : null,
      });

      if (seq === analysisSeqRef.current) {
        setDeepAnalysis(analysis);
      }
    } catch (err) {
      if (seq === analysisSeqRef.current) {
        setDeepAnalysisError(
          err instanceof Error
            ? err.message
            : 'Could not retrieve the detailed diagnosis right now.'
        );
      }
    } finally {
      if (seq === analysisSeqRef.current) {
        setIsAnalyzingDeep(false);
      }
    }
  };

  const handleGenerateImprovedCv = async (options?: { forceRefresh?: boolean }) => {
    if (!result || !evaluatedSnapshot) return;
    const seq = ++improvedCvSeqRef.current;
    setIsGeneratingImprovedCv(true);
    setImprovedCvError(null);

    const activeSuggestions =
      deepAnalysis && deepAnalysis.suggestions.length > 0
        ? deepAnalysis.suggestions
        : fallbackSuggestions;

    try {
      const generated = await generateImprovedCv({
        resumeText: evaluatedSnapshot.text,
        targetKeywords: result.keywords.map((k) => k.keyword),
        missingKeywords: result.keywords.filter((k) => !k.found).map((k) => k.keyword),
        suggestions: activeSuggestions,
        jobContext: jobContext
          ? {
              jobTitle: jobContext.jobTitle,
              company: jobContext.company,
              summary: jobContext.summary,
            }
          : null,
        forceRefresh: options?.forceRefresh,
      });

      if (seq === improvedCvSeqRef.current) {
        setImprovedCv(generated);
      }
    } catch (err) {
      if (seq === improvedCvSeqRef.current) {
        setImprovedCvError(
          err instanceof Error
            ? err.message
            : 'Could not generate the suggested resume right now.'
        );
      }
    } finally {
      if (seq === improvedCvSeqRef.current) {
        setIsGeneratingImprovedCv(false);
      }
    }
  };

  const handleLoadSample = () => {
    const sample = createSampleResume();
    setParseError(null);
    setExtractError(null);
    setJobSourceMode('manual');
    setJobContext(null);
    setLastExtractedSource(null);

    if (inputMode === 'text') {
      setPastedText(sample.text);
    } else {
      setResume(sample);
    }

    setKeywords(SAMPLE_KEYWORDS);
    setKeywordDraft('');

    const sampleEvaluation = evaluateResume(sample.text, SAMPLE_KEYWORDS, threshold);
    setResult(sampleEvaluation);
    setEvaluatedSnapshot({
      text: sample.text,
      label: inputMode === 'text' ? 'Pasted resume text (sample)' : sample.fileName,
    });
    setHasPendingChanges(false);
    clearImprovedCvState();
    void runDeepAnalysis(sample.text, sampleEvaluation, null);
  };

  const handleAddKeywords = (newItems: string[]) => {
    setKeywords((prev) => {
      const seen = new Set(
        prev.map((k) =>
          k
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
        )
      );
      const merged = [...prev];
      for (const item of newItems) {
        const key = item
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(item);
        }
      }
      return merged;
    });
    markDirtyIfEvaluated();
  };

  const handleRemoveKeyword = (target: string) => {
    setKeywords((prev) => prev.filter((k) => k !== target));
    markDirtyIfEvaluated();
  };

  const handleClearKeywords = () => {
    setKeywords([]);
    setKeywordDraft('');
    setJobContext(null);
    setLastExtractedSource(null);
    setExtractError(null);
    markDirtyIfEvaluated();
  };

  const performJobExtraction = async (): Promise<ExtractedJobContext | null> => {
    if (jobSourceMode === 'manual') return jobContext;

    let normalizedJobText = jobOfferText.trim();
    if (jobSourceMode === 'text' && looksLikeHtml(normalizedJobText)) {
      const parsedHtml = parseJobHtmlInput(normalizedJobText);
      if (parsedHtml.isHtml && parsedHtml.text.length >= 20) {
        normalizedJobText = parsedHtml.text;
        setJobOfferText(parsedHtml.text);
      }
    }

    const currentSignature =
      jobSourceMode === 'url' ? `url:${jobUrl.trim()}` : `text:${normalizedJobText}`;

    setIsExtracting(true);
    setExtractError(null);

    try {
      const extracted =
        jobSourceMode === 'url'
          ? await extractJobKeywords({ mode: 'url', url: jobUrl.trim() })
          : await extractJobKeywords({ mode: 'text', jobText: normalizedJobText });

      const safeKeywords = Array.isArray(extracted.keywords) ? extracted.keywords : [];
      if (safeKeywords.length === 0) {
        throw new Error('No keywords were detected in that job posting. Please try again.');
      }

      const normalizedContext: ExtractedJobContext = {
        ...extracted,
        keywords: safeKeywords,
      };
      setJobContext(normalizedContext);
      setKeywords(safeKeywords);
      setLastExtractedSource(currentSignature);
      markDirtyIfEvaluated();
      return normalizedContext;
    } catch (err) {
      setExtractError(
        err instanceof Error
          ? err.message
          : 'Could not extract keywords from the job posting.'
      );
      return null;
    } finally {
      setIsExtracting(false);
    }
  };

  const handleExtractFromOffer = async () => {
    await performJobExtraction();
  };

  const handleResetAll = () => {
    analysisSeqRef.current++;
    setResume(null);
    setPastedText('');
    setParseError(null);
    setKeywords([]);
    setKeywordDraft('');
    setJobUrl('');
    setJobOfferText('');
    setJobContext(null);
    setLastExtractedSource(null);
    setExtractError(null);
    setResult(null);
    setEvaluatedSnapshot(null);
    setDeepAnalysis(null);
    setDeepAnalysisError(null);
    setIsAnalyzingDeep(false);
    clearImprovedCvState();
    setHasPendingChanges(false);
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeResumeText || isParsing || isExtracting) return;

    let finalKeywords = keywords;
    let activeJobContext = jobContext;

    // If user is on URL or Job Offer Text tab and hasn't extracted for this input yet, extract first
    const currentSignature =
      jobSourceMode === 'url'
        ? `url:${jobUrl.trim()}`
        : jobSourceMode === 'text'
          ? `text:${jobOfferText.trim()}`
          : null;

    const hasOfferInput =
      (jobSourceMode === 'url' && jobUrl.trim().length > 0) ||
      (jobSourceMode === 'text' && jobOfferText.trim().length >= 20);

    if (
      jobSourceMode !== 'manual' &&
      hasOfferInput &&
      (keywords.length === 0 || currentSignature !== lastExtractedSource)
    ) {
      const extracted = await performJobExtraction();
      if (!extracted) return;
      finalKeywords = extracted.keywords;
      activeJobContext = extracted;
    } else if (keywordDraft.trim()) {
      // Automatically include any typed text left in the manual keyword input box
      const extra = parseKeywordInput(keywordDraft);
      const seen = new Set(
        keywords.map((k) =>
          k
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
        )
      );
      finalKeywords = [...keywords];
      for (const item of extra) {
        const key = item
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          finalKeywords.push(item);
        }
      }
      setKeywords(finalKeywords);
      setKeywordDraft('');
    }

    if (finalKeywords.length === 0) return;

    const evaluation = evaluateResume(activeResumeText, finalKeywords, threshold);
    setResult(evaluation);
    setEvaluatedSnapshot({
      text: activeResumeText,
      label: activeResumeLabel ?? 'Resume',
    });
    setHasPendingChanges(false);
    clearImprovedCvState();
    void runDeepAnalysis(activeResumeText, evaluation, activeJobContext);
  };

  const totalPendingKeywords =
    keywords.length + (keywordDraft.trim() ? parseKeywordInput(keywordDraft).length : 0);
  const hasReadyJobOffer =
    (jobSourceMode === 'url' && jobUrl.trim().length > 0) ||
    (jobSourceMode === 'text' && jobOfferText.trim().length >= 20);

  const canSubmit =
    Boolean(activeResumeText) &&
    !isParsing &&
    !isExtracting &&
    (totalPendingKeywords > 0 || hasReadyJobOffer);

  const hasAnyContent =
    Boolean(resume) ||
    Boolean(pastedText.trim()) ||
    keywords.length > 0 ||
    Boolean(jobUrl.trim()) ||
    Boolean(jobOfferText.trim()) ||
    Boolean(result);

  const getDisabledHint = () => {
    if (!activeResumeText) {
      return inputMode === 'file'
        ? 'Upload a PDF or Word resume to enable evaluation.'
        : 'Paste or type your resume text to continue.';
    }
    if (jobSourceMode === 'url') {
      return 'Enter a job posting URL to extract keywords and evaluate.';
    }
    if (jobSourceMode === 'text') {
      return 'Paste a job description (at least 20 characters) to extract keywords and evaluate.';
    }
    return 'Add at least one keyword to evaluate.';
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            FiltroCV
          </a>

          <div className="flex items-center gap-3 shrink-0">
            {hasAnyContent ? (
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>New evaluation</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLoadSample}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                Try sample
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 sm:py-10">
        <div className="max-w-2xl mb-8">
          <h1
            className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900"
            style={{ textWrap: 'balance' }}
          >
            Check how well your resume matches any role
          </h1>
          <p className="text-sm sm:text-base text-slate-600 mt-2 leading-relaxed">
            Upload your PDF, Word, or text resume and match it against manual keywords, a pasted
            job description, or a job URL to get your match score and actionable content feedback.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left Column: Input Form */}
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200"
          >
            <ResumeUpload
              inputMode={inputMode}
              onInputModeChange={handleInputModeChange}
              resume={resume}
              pastedText={pastedText}
              onPastedTextChange={handlePastedTextChange}
              isParsing={isParsing}
              error={parseError}
              onFileSelected={handleFileSelected}
              onRemoveResume={handleRemoveResume}
              onLoadSample={handleLoadSample}
            />

            <KeywordInput
              sourceMode={jobSourceMode}
              onSourceModeChange={(mode) => {
                setJobSourceMode(mode);
                setExtractError(null);
              }}
              keywords={keywords}
              draft={keywordDraft}
              onDraftChange={(val) => {
                setKeywordDraft(val);
                if (val.trim()) markDirtyIfEvaluated();
              }}
              onAddKeywords={handleAddKeywords}
              onRemoveKeyword={handleRemoveKeyword}
              onClearAll={handleClearKeywords}
              jobUrl={jobUrl}
              onJobUrlChange={(val) => {
                setJobUrl(val);
                setExtractError(null);
                markDirtyIfEvaluated();
              }}
              jobOfferText={jobOfferText}
              onJobOfferTextChange={(val) => {
                setJobOfferText(val);
                setExtractError(null);
                markDirtyIfEvaluated();
              }}
              jobContext={jobContext}
              onClearJobContext={() => {
                setJobContext(null);
                setLastExtractedSource(null);
                markDirtyIfEvaluated();
              }}
              onExtractFromOffer={handleExtractFromOffer}
              isExtracting={isExtracting}
              extractError={extractError}
            />

            {/* Submit Bar */}
            <div className="p-6 bg-slate-50/50 rounded-b-xl space-y-4">
              <div className="flex items-center justify-between gap-4">
                <label
                  htmlFor="threshold-select"
                  className="text-xs font-medium text-slate-600"
                >
                  Minimum score to apply
                </label>
                <select
                  id="threshold-select"
                  value={threshold}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setThreshold(next);
                    if (result && evaluatedSnapshot && keywords.length > 0 && !hasPendingChanges) {
                      setResult(evaluateResume(evaluatedSnapshot.text, keywords, next));
                    } else {
                      markDirtyIfEvaluated();
                    }
                  }}
                  className="h-9 px-2.5 text-xs font-mono tabular-nums font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  <option value={60}>60%</option>
                  <option value={70}>70%</option>
                  <option value={75}>75%</option>
                  <option value={80}>80%</option>
                  <option value={90}>90%</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                {isExtracting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Extracting job and evaluating…</span>
                  </>
                ) : (
                  <>
                    <span>Evaluate resume</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>

              {!canSubmit && !isExtracting && (
                <p className="text-xs text-slate-500 text-center">{getDisabledHint()}</p>
              )}
            </div>
          </form>

          {/* Right Column: Evaluation Report */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl">
            <EvaluationReport
              result={result}
              jobContext={jobContext}
              cvVariables={cvVariables}
              fallbackSuggestions={fallbackSuggestions}
              deepAnalysis={deepAnalysis}
              isAnalyzingDeep={isAnalyzingDeep}
              deepAnalysisError={deepAnalysisError}
              onRetryDeepAnalysis={() => {
                if (result && evaluatedSnapshot) {
                  void runDeepAnalysis(evaluatedSnapshot.text, result, jobContext);
                }
              }}
              improvedCv={improvedCv}
              isGeneratingImprovedCv={isGeneratingImprovedCv}
              improvedCvError={improvedCvError}
              onGenerateImprovedCv={(options) => {
                void handleGenerateImprovedCv(options);
              }}
              resumeText={evaluatedSnapshot?.text ?? null}
              resumeFileName={evaluatedSnapshot?.label ?? null}
              hasPendingChanges={hasPendingChanges}
            />
          </div>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-6xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>FiltroCV</span>
          <span>Local PDF/Word parsing with server-side job analysis and resume feedback.</span>
        </div>
      </footer>
    </div>
  );
}
