# FiltroCV — Resume Keyword Matcher & AI CV Evaluator

![FiltroCV — Resume Keyword Matcher & AI CV Evaluator](docs/assets/filtrocv-banner.svg)

A full-stack resume evaluation and optimization tool built with **React 19**, **TypeScript**, **Vite 8**, **Tailwind CSS v4**, **Express 4**, and **Google Gemini** (`@google/genai`). Compare any resume (PDF, DOCX, TXT, or pasted text) against target job requirements to compute an ATS keyword match score, surface missing keywords, get section-by-section AI feedback, and generate an improved version of your CV.

## Core Modules

- **Client-Side Resume Parsing (`src/components/ResumeUpload.tsx`, `src/lib/documentParser.ts`)**: Extracts text directly in the browser from `.pdf` (`pdfjs-dist`), `.docx` (`mammoth`), `.txt` / `.md`, or pasted text. Includes a built-in *Try sample* resume and keyword set for instant testing. Legacy `.doc` files and scanned image-only PDFs without selectable text are not supported.
- **Job Requirements & Keyword Extraction (`src/components/KeywordInput.tsx`, `src/lib/htmlJobParser.ts`)**: Three flexible input modes persisted locally across reloads (`localStorage`):
  - **Manual:** Enter comma-, semicolon-, or newline-separated keywords or pick built-in presets (*Web Development*, *Data & BI*, *Digital Marketing*).
  - **Job Text / HTML:** Paste a job description (plain text or raw HTML markup) and let Gemini extract the role title, company, summary, and 8–15 concrete technical keywords.
  - **Job URL:** Provide a public `http://` or `https://` job posting URL analyzed via Gemini URL Context with SSRF protection blocking private or local hosts.
- **Match Scoring & Highlighting (`src/lib/keywordMatcher.ts`)**: Normalizes case and diacritics, computes the match percentage against a configurable threshold (`60%`–`90%`), assigns a verdict (*Good fit*, *Partial fit*, *Not a match yet*), displays context snippets, and highlights matched keywords directly inside the extracted resume text.
- **Structural Checks & Deep AI Diagnosis (`src/components/EvaluationReport.tsx`, `src/lib/resumeAdvisor.ts`)**: Runs instant local checks (*Structure*, *Impact & metrics*, *Writing*, *Length & contact*) alongside a deep Gemini diagnosis organized by resume section (*Professional Summary*, *Work Experience*, *Technical Skills*, *Projects & Certifications*, *Education & Contact*) with copy-ready suggested wording.
- **Improved CV Generator (`POST /api/generate-improved-cv`)**: Generates a tailored, ATS-aligned rewrite of the resume incorporating missing keywords and structural fixes directly from the evaluation report.

## API Endpoints

- `POST /api/extract-job-keywords` — Extracts role metadata (`title`, `company`, `summary`) and 8–15 target technical keywords from pasted job text/HTML or a public job URL (Gemini URL Context with SSRF host validation).
- `POST /api/analyze-cv` — Runs a deep section-by-section Gemini evaluation comparing the resume against the target role and keywords, returning prioritized improvements and copy-ready suggested rewrites.
- `POST /api/generate-improved-cv` — Generates a full improved CV tailored to the target job description and missing keywords.
- `ALL /api/*` — Explicit `404` JSON fallback preventing unknown API paths from falling through to the SPA HTML route.

## How It Works

```mermaid
flowchart LR
    CV["Resume Input<br/>(PDF · DOCX · TXT · Paste)"] --> P["Client Parser<br/>(pdfjs-dist · mammoth)"]
    JOB["Job Source<br/>(Manual · Text/HTML · URL)"] --> E["Keyword Extractor<br/>(POST /api/extract-job-keywords)"]
    P --> M["ATS Keyword Matcher<br/>(60%–90% Threshold)"]
    E --> M
    M --> R["Evaluation Report<br/>(Local Checks + Highlights)"]
    M --> D["Deep AI Diagnosis<br/>(POST /api/analyze-cv)"]
    D --> G["Improved CV<br/>(POST /api/generate-improved-cv)"]
```

## Quick Start

### Prerequisites

- **Node.js** (v20+ recommended) and **npm** (or **Bun**, since `bun.lock` is included)
- A **Google Gemini API Key** (required for job extraction from text/URL, deep AI diagnosis, and improved CV generation)

### Installation

```bash
git clone https://github.com/dfelipegaitanh/FiltroCV.git
cd FiltroCV
npm install
cp .env.example .env
```

Set your API key inside `.env`:

```env
GEMINI_API_KEY="your_gemini_api_key"
# Optional: server port (defaults to 3000)
# PORT=3000
```

Run the development server (Express + Vite middleware on `http://localhost:3000`):

```bash
npm run dev
```

### Useful Scripts

```bash
npm run dev       # Start Express + Vite dev server on http://localhost:3000
npm run build     # Build production frontend bundle into dist/
npm run preview   # Preview the Vite production build
npm run lint      # Run TypeScript type-checking (tsc --noEmit)
npm run clean     # Remove dist/ and server.js build artifacts
```

To serve the production build after running `npm run build`:

```bash
NODE_ENV=production npx tsx server.ts
```

## Project Structure

```text
├── docs/assets/
│   └── filtrocv-banner.svg     # Vector README hero banner
├── public/
│   └── favicon.svg             # Vector monogram app icon & favicon
├── server.ts                   # Express server + Gemini API endpoints
├── index.html                  # HTML entry point & favicon link
├── vite.config.ts              # Vite 8 + Tailwind v4 configuration
└── src/
    ├── App.tsx                 # Main flow (upload, requirements, evaluation report, drafts)
    ├── index.css               # Tailwind v4 theme & typography tokens
    ├── components/
    │   ├── ResumeUpload.tsx    # PDF/DOCX/TXT upload or pasted text input
    │   ├── KeywordInput.tsx    # Manual keywords, job description/HTML, or job URL
    │   └── EvaluationReport.tsx# Score summary, keyword highlights, AI diagnosis & CV rewrite
    └── lib/
        ├── documentParser.ts   # Browser-side text extraction (pdfjs-dist, mammoth)
        ├── htmlJobParser.ts    # Client-side HTML job offer detection & cleanup
        ├── keywordMatcher.ts   # Keyword normalization, matching & highlight engine
        ├── resumeAdvisor.ts    # Local structural checks & fallback suggestions
        └── apiClient.ts        # Typed HTTP client for the Express backend
```
