import React, { useRef, useState } from 'react';
import { AlertCircle, FileText, Loader2, Upload, X } from 'lucide-react';
import { countWords, formatFileSize, ParsedResume } from '../lib/documentParser';

export type ResumeInputMode = 'file' | 'text';

interface ResumeUploadProps {
  inputMode: ResumeInputMode;
  onInputModeChange: (mode: ResumeInputMode) => void;
  resume: ParsedResume | null;
  pastedText: string;
  onPastedTextChange: (value: string) => void;
  isParsing: boolean;
  error: string | null;
  onFileSelected: (file: File) => void;
  onRemoveResume: () => void;
  onLoadSample: () => void;
}

export function ResumeUpload({
  inputMode,
  onInputModeChange,
  resume,
  pastedText,
  onPastedTextChange,
  isParsing,
  error,
  onFileSelected,
  onRemoveResume,
  onLoadSample,
}: ResumeUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onFileSelected(files[0]);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const triggerFilePicker = () => {
    inputRef.current?.click();
  };

  const pastedWordCount = countWords(pastedText);
  const showSampleButton =
    (inputMode === 'file' && !resume && !isParsing) ||
    (inputMode === 'text' && !pastedText.trim());

  return (
    <section className="p-6" aria-labelledby="step-upload-heading">
      <div className="flex items-baseline justify-between gap-4 mb-3">
        <div>
          <h2
            id="step-upload-heading"
            className="text-base font-semibold text-slate-900 tracking-tight"
          >
            01. Resume
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Upload a PDF or Word file, or paste your resume text directly.
          </p>
        </div>
        {showSampleButton && (
          <button
            type="button"
            onClick={onLoadSample}
            className="text-xs font-medium text-blue-700 hover:text-blue-800 underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-xs"
          >
            Use sample
          </button>
        )}
      </div>

      {/* Mode Switcher: File vs Direct Text */}
      <div
        className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-4"
        role="tablist"
        aria-label="Resume input mode"
      >
        <button
          type="button"
          role="tab"
          aria-selected={inputMode === 'file'}
          onClick={() => onInputModeChange('file')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            inputMode === 'file'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Upload file
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inputMode === 'text'}
          onClick={() => onInputModeChange('text')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            inputMode === 'text'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Paste text
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,.doc,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        className="sr-only"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
        aria-label="Select resume file"
      />

      {inputMode === 'text' ? (
        <div>
          <label htmlFor="resume-textarea" className="sr-only">
            Resume text
          </label>
          <textarea
            id="resume-textarea"
            value={pastedText}
            onChange={(e) => onPastedTextChange(e.target.value)}
            rows={7}
            placeholder="Paste or type your resume content here (summary, work experience, skills, education)..."
            className="w-full p-3.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg resize-y min-h-[168px] leading-relaxed focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
          />
          <div className="flex items-center justify-between gap-4 mt-2 text-xs text-slate-500">
            <span className="font-mono tabular-nums">
              {pastedWordCount} {pastedWordCount === 1 ? 'word' : 'words'}
            </span>
            {pastedText.trim().length > 0 && (
              <button
                type="button"
                onClick={() => onPastedTextChange('')}
                className="font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded-xs"
              >
                Clear text
              </button>
            )}
          </div>
        </div>
      ) : isParsing ? (
        <div
          className="flex items-center gap-3 px-4 py-6 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-600"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="w-5 h-5 text-blue-700 animate-spin shrink-0" />
          <span>Reading document content…</span>
        </div>
      ) : resume ? (
        <div className="flex items-start justify-between gap-4 p-4 rounded-lg border border-slate-200 bg-slate-50/70">
          <div className="flex items-start gap-3 min-w-0">
            <FileText className="w-5 h-5 text-blue-700 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 truncate" title={resume.fileName}>
                {resume.fileName}
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1 font-mono tabular-nums">
                <span>{resume.fileType}</span>
                <span aria-hidden="true">·</span>
                <span>{formatFileSize(resume.fileSize)}</span>
                {resume.pageCount ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {resume.pageCount} {resume.pageCount === 1 ? 'page' : 'pages'}
                    </span>
                  </>
                ) : null}
                <span aria-hidden="true">·</span>
                <span>{resume.wordCount} words</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={triggerFilePicker}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              Change
            </button>
            <button
              type="button"
              onClick={onRemoveResume}
              className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              aria-label="Remove file"
              title="Remove file"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={triggerFilePicker}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              triggerFilePicker();
            }
          }}
          role="button"
          tabIndex={0}
          className={`flex flex-col items-center justify-center text-center px-6 py-8 rounded-lg border border-dashed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
            isDragging
              ? 'border-blue-600 bg-blue-50/60'
              : 'border-slate-300 bg-slate-50/50 hover:border-slate-400 hover:bg-slate-50'
          }`}
        >
          <Upload
            className={`w-6 h-6 mb-3 ${isDragging ? 'text-blue-700' : 'text-slate-400'}`}
            aria-hidden="true"
          />
          <p className="text-sm font-medium text-slate-800">
            Drag and drop your resume here, or click to browse
          </p>
          <p className="text-xs text-slate-500 mt-1">
            PDF, Word (.docx), or plain text · Parsed locally in your browser
          </p>
        </div>
      )}

      {inputMode === 'file' && error && (
        <div
          className="flex items-start gap-2.5 mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
          role="alert"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
    </section>
  );
}
