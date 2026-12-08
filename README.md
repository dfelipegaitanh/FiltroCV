# FiltroCV

A resume evaluator that compares your CV (PDF, Word, or plain text) against target job requirements to calculate an ATS keyword match score, surface missing keywords, and generate actionable section-by-section improvement suggestions using Google Gemini.

## What It Does

1. **Client-Side Resume Parsing (`src/lib/documentParser.ts`)**
   - Supports `.pdf` (via `pdfjs-dist`), `.docx` (via `mammoth`), `.txt` / `.md` files, or text pasted directly in the browser.
   - Includes a built-in sample resume and keyword set (*Try sample*) so you can test the workflow right away.
   - *Note:* Legacy `.doc` files and scanned image-only PDFs without selectable text are not supported.

2. **Job Requirements & Keyword Extraction (`src/components/KeywordInput.tsx`, `POST /api/extract-job-keywords`)**
   - **Manual:** Enter keywords separated by commas, semicolons, or newlines, or pick from built-in presets (*Web Development*, *Data & BI*, *Digital Marketing*).
   - **Job Text:** Paste a job description (minimum 20 characters) and Gemini extracts the role title, company, summary, and 8–15 concrete technical keywords.
   - **Job URL:** Provide a public `http://` or `https://` job posting URL to analyze it with Gemini URL Context (with SSRF protection blocking private or local hosts).

3. **Match Scoring & AI Diagnosis (`src/lib/keywordMatcher.ts`, `src/lib/resumeAdvisor.ts`, `POST /api/analyze-cv`)**
   - Normalizes case and diacritics, computes the match percentage against a configurable threshold (`60%` to `90%`), and assigns a verdict (*Good fit*, *Partial fit*, *Not a match yet*).
   - Displays context snippets and highlights matched keywords directly inside the extracted resume text.
   - Runs local structural checks (*Structure*, *Impact & metrics*, *Writing*, *Length & contact*) and generates a deep Gemini diagnosis organized by resume section (*Professional Summary*, *Work Experience*, *Technical Skills*, *Projects & Certifications*, *Education & Contact*) with copy-ready suggested wording.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `pdfjs-dist`, `mammoth`
- **Backend:** Express 4, `@google/genai`, `dotenv`, `tsx`

## Prerequisites

- **Node.js** (v20+ recommended) and **npm** (or **Bun**, since `bun.lock` is included)
- A **Google Gemini API Key** (required for job extraction from text/URL and AI-powered resume analysis)

## Installation & Local Setup

1. **Clone the repository**

   ```bash
   git clone https://github.com/dfelipegaitanh/FiltroCV.git
   cd FiltroCV
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```
   *(Or with Bun: `bun install`)*

3. **Configure environment variables**

   Create a `.env` file from `.env.example`:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and set your Gemini API key:

   ```env
   GEMINI_API_KEY="your_gemini_api_key"
   # Optional: server port (defaults to 3000)
   # PORT=3000
   ```

4. **Run in development mode**

   ```bash
   npm run dev
   ```

   This starts the Express server on `http://localhost:3000` with Vite running in middleware mode for the frontend.

## Available Scripts

| Script | Command | Description |
| --- | --- | --- |
| `npm run dev` | `tsx server.ts` | Starts the development server (Express + Vite) on port `3000` (or `PORT`). |
| `npm run build` | `vite build` | Builds the production frontend bundle into `dist/`. |
| `npm run preview` | `vite preview` | Previews the Vite production build. |
| `npm run lint` | `tsc --noEmit` | Runs TypeScript type-checking without emitting files. |
| `npm run clean` | `rm -rf dist server.js` | Removes generated build artifacts. |

To serve the production build after running `npm run build`:

```bash
NODE_ENV=production npx tsx server.ts
```

## Project Structure

```text
├── server.ts                  # Express server + /api/extract-job-keywords and /api/analyze-cv endpoints
├── index.html                 # HTML entry point
├── .env.example               # Environment variables template
├── package.json               # Dependencies and scripts
└── src/
    ├── App.tsx                # Main application flow (upload, requirements, evaluation report)
    ├── components/
    │   ├── ResumeUpload.tsx   # File upload (PDF/DOCX/TXT) or pasted resume text
    │   ├── KeywordInput.tsx   # Manual keywords, job description text, or job URL
    │   └── EvaluationReport.tsx # Score summary, keyword matches, and section-by-section suggestions
    └── lib/
        ├── documentParser.ts  # Browser-side text extraction (pdfjs-dist, mammoth)
        ├── keywordMatcher.ts  # Keyword matching and text highlighting engine
        ├── resumeAdvisor.ts   # Local structural checks and fallback suggestions
        └── apiClient.ts       # HTTP client for the Express backend
```
