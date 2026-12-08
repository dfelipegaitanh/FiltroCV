import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedResume {
  fileName: string;
  fileType: 'PDF' | 'Word' | 'Text';
  fileSize: number;
  pageCount?: number;
  wordCount: number;
  text: string;
  isSample?: boolean;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

async function parsePdfFile(file: File): Promise<ParsedResume> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    let lastY: number | null = null;
    const lines: string[] = [];
    let currentLine = '';

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const textChunk = item.str;
      const transformY = Array.isArray(item.transform) ? item.transform[5] : null;

      if (lastY !== null && transformY !== null && Math.abs(transformY - lastY) > 4) {
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
        }
        currentLine = textChunk;
      } else {
        if (currentLine && textChunk && !currentLine.endsWith(' ') && !textChunk.startsWith(' ')) {
          currentLine += ' ';
        }
        currentLine += textChunk;
      }

      if (transformY !== null) {
        lastY = transformY;
      }
    }

    if (currentLine.trim()) {
      lines.push(currentLine.trim());
    }
    pageTexts.push(lines.join('\n'));
  }

  const fullText = pageTexts.join('\n\n').trim();
  if (!fullText) {
    throw new Error(
      'Could not extract text from this PDF. It may be a scanned image without selectable text.'
    );
  }

  return {
    fileName: file.name,
    fileType: 'PDF',
    fileSize: file.size,
    pageCount: pdf.numPages,
    wordCount: countWords(fullText),
    text: fullText,
  };
}

async function parseDocxFile(file: File): Promise<ParsedResume> {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  const fullText = result.value.trim();

  if (!fullText) {
    throw new Error('This Word document appears to be empty or contains no readable text.');
  }

  return {
    fileName: file.name,
    fileType: 'Word',
    fileSize: file.size,
    wordCount: countWords(fullText),
    text: fullText,
  };
}

async function parseTextFile(file: File): Promise<ParsedResume> {
  const raw = await file.text();
  const fullText = raw.trim();

  if (!fullText) {
    throw new Error('The text file is empty.');
  }

  return {
    fileName: file.name,
    fileType: 'Text',
    fileSize: file.size,
    wordCount: countWords(fullText),
    text: fullText,
  };
}

export async function parseResumeFile(file: File): Promise<ParsedResume> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') {
    return parsePdfFile(file);
  }

  if (
    lowerName.endsWith('.docx') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return parseDocxFile(file);
  }

  if (lowerName.endsWith('.doc') || file.type === 'application/msword') {
    throw new Error(
      'Legacy .doc files cannot be read directly in the browser. Please save it as .docx or .pdf and try again.'
    );
  }

  if (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || file.type.startsWith('text/')) {
    return parseTextFile(file);
  }

  throw new Error(
    'Unsupported file format. Please upload a PDF (.pdf), Word (.docx), or plain text (.txt) file.'
  );
}

const SAMPLE_TEXT = `CAMILA RESTREPO
Senior Frontend Developer · Austin, TX
camila.restrepo@example.com · linkedin.com/in/camilarestrepo

PROFESSIONAL SUMMARY
Software engineer with 5 years of experience designing and building scalable web applications using React, TypeScript, and Tailwind CSS. Focused on performance, accessibility, automated testing, and agile collaboration in Scrum teams.

WORK EXPERIENCE

Senior Frontend Developer — CloudPeak Tech (2023 – Present)
• Led the migration of the customer portal from JavaScript to TypeScript and React, reducing production defects by 38%.
• Integrated REST APIs and GraphQL endpoints with predictable state management and faster page load performance.
• Mentored 3 junior engineers and established continuous code review workflows with Git and GitHub Actions.

Frontend Developer — Digital Solutions Inc. (2021 – 2023)
• Built responsive administrative dashboards in React, HTML5, CSS3, and Tailwind CSS.
• Implemented unit and integration tests using Jest and React Testing Library.
• Partnered closely with UX/UI designers in Figma to maintain visual consistency across releases.

TECHNICAL SKILLS
React, TypeScript, JavaScript, HTML5, CSS3, Tailwind CSS, Git, GitHub, REST APIs, GraphQL, Jest, Figma, Scrum, SQL.

EDUCATION & LANGUAGES
B.S. in Computer Science — State University (2016 – 2021)
English: Fluent · Spanish: Native`;

export function createSampleResume(): ParsedResume {
  return {
    fileName: 'Camila_Restrepo_Sample_Resume.pdf',
    fileType: 'PDF',
    fileSize: 84200,
    pageCount: 1,
    wordCount: countWords(SAMPLE_TEXT),
    text: SAMPLE_TEXT,
    isSample: true,
  };
}

export const SAMPLE_KEYWORDS = [
  'React',
  'TypeScript',
  'Tailwind CSS',
  'Git',
  'REST APIs',
  'Scrum',
  'English',
  'Node.js',
  'Docker',
  'AWS',
];
