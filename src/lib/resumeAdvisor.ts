import { countWords } from './documentParser';
import { EvaluationResult } from './keywordMatcher';

export type SuggestionPriority = 'alta' | 'media' | 'positiva';

export interface ResumeSuggestion {
  id: string;
  priority: SuggestionPriority;
  category: string;
  title: string;
  detail: string;
  example?: string;
}

export interface CvVariableCheck {
  id: string;
  label: string;
  status: 'bien' | 'mejorable' | 'faltante';
  detail: string;
}

function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const PASSIVE_PHRASES = [
  'responsible for',
  'duties included',
  'in charge of',
  'helped with',
  'assisted with',
  'worked on',
  'tasked with',
  'responsable de',
  'encargado de',
  'encargada de',
];

const STRONG_ACTION_VERBS = [
  'led',
  'designed',
  'developed',
  'built',
  'implemented',
  'optimized',
  'managed',
  'increased',
  'reduced',
  'coordinated',
  'created',
  'automated',
  'achieved',
  'improved',
  'directed',
  'launched',
  'delivered',
  'mentored',
  'streamlined',
  'architected',
  'scaled',
  'spearheaded',
  'integrated',
];

export function evaluateCvVariables(resumeText: string): CvVariableCheck[] {
  const normalized = normalizeText(resumeText);
  const words = countWords(resumeText);

  // 1. Structure
  const sectionsFound = [
    /(summary|profile|about|objective|perfil|resumen)/i.test(normalized),
    /(experience|employment|work history|projects|experiencia)/i.test(normalized),
    /(education|university|degree|certifications|educacion|formacion)/i.test(normalized),
    /(skills|technologies|tools|competencies|habilidades)/i.test(normalized),
  ].filter(Boolean).length;

  const structureCheck: CvVariableCheck = {
    id: 'estructura',
    label: 'Structure',
    status: sectionsFound >= 4 ? 'bien' : sectionsFound >= 2 ? 'mejorable' : 'faltante',
    detail:
      sectionsFound >= 4
        ? 'All key sections present'
        : `${sectionsFound} of 4 key sections`,
  };

  // 2. Impact & Metrics
  const metricCount = (
    resumeText.match(
      /(\b\d+\s?%|\+\s?\d+|\$\s?\d+[\d.,]*|\b\d+\s?(years|months|projects|clients|users|engineers|developers|teams|million|k\b|x\b))/gi
    ) ?? []
  ).length;

  const impactCheck: CvVariableCheck = {
    id: 'impacto',
    label: 'Impact & metrics',
    status: metricCount >= 2 ? 'bien' : metricCount === 1 ? 'mejorable' : 'faltante',
    detail:
      metricCount >= 2
        ? `${metricCount} quantified results`
        : metricCount === 1
          ? 'Few measurable metrics'
          : 'No quantified results',
  };

  // 3. Writing & Action Verbs
  const passiveCount = PASSIVE_PHRASES.filter((p) => normalized.includes(p)).length;
  const actionCount = STRONG_ACTION_VERBS.filter((verb) =>
    new RegExp(`(^|[^a-z])${verb}([^a-z]|$)`, 'i').test(normalized)
  ).length;

  const writingCheck: CvVariableCheck = {
    id: 'redaccion',
    label: 'Writing',
    status:
      passiveCount === 0 && actionCount >= 2
        ? 'bien'
        : 'mejorable',
    detail:
      passiveCount > 0
        ? 'Contains passive phrases'
        : actionCount >= 2
          ? 'Strong action verbs'
          : 'Needs stronger action verbs',
  };

  // 4. Contact & Length
  const hasEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(resumeText);
  const goodLength = words >= 150 && words <= 900;

  const contactLengthCheck: CvVariableCheck = {
    id: 'contacto',
    label: 'Length & contact',
    status: hasEmail && goodLength ? 'bien' : !hasEmail && !goodLength ? 'faltante' : 'mejorable',
    detail: !hasEmail
      ? 'Missing contact email'
      : words < 150
        ? `Too short (${words} words)`
        : words > 900
          ? `Too long (${words} words)`
          : `${words} words · Contact ok`,
  };

  return [structureCheck, impactCheck, writingCheck, contactLengthCheck];
}

export function generateResumeSuggestions(
  resumeText: string,
  evaluation: EvaluationResult
): ResumeSuggestion[] {
  const suggestions: ResumeSuggestion[] = [];
  const normalized = normalizeText(resumeText);
  const words = countWords(resumeText);

  // 1. Missing keywords guidance
  const missing = evaluation.keywords.filter((k) => !k.found).map((k) => k.keyword);
  if (missing.length > 0) {
    const sampleMissing = missing.slice(0, 3).join(', ');
    const moreCount = missing.length > 3 ? ` and ${missing.length - 3} more` : '';
    suggestions.push({
      id: 'missing-keywords',
      priority: 'alta',
      category: 'Keywords',
      title:
        missing.length === 1
          ? `Include the missing keyword: "${missing[0]}"`
          : `Add the ${missing.length} missing keywords`,
      detail: `Your resume does not mention ${sampleMissing}${moreCount}. If you have real experience with these requirements, include them both in your Skills section and inside concrete achievements.`,
      example: `Example: "Built and deployed workflows using ${missing[0]}, cutting release turnaround time by 25%."`,
    });
  }

  // 2. Single-mention keywords that could be reinforced
  const singleMention = evaluation.keywords.filter((k) => k.found && k.count === 1);
  if (singleMention.length >= 2 && evaluation.matchedCount >= 2) {
    const sampleTerms = singleMention
      .slice(0, 3)
      .map((k) => k.keyword)
      .join(', ');
    suggestions.push({
      id: 'reinforce-keywords',
      priority: 'media',
      category: 'Relevance',
      title: 'Reinforce keywords mentioned only once',
      detail: `Terms like ${sampleTerms} appear just once. Referencing them inside a concrete project or role outcome proves hands-on experience beyond a skills list.`,
    });
  }

  // 3. Quantifiable metrics / impact check
  const metricMatches =
    resumeText.match(
      /(\b\d+\s?%|\+\s?\d+|\$\s?\d+[\d.,]*|\b\d+\s?(years|months|projects|clients|users|engineers|developers|teams|million|k\b|x\b))/gi
    ) ?? [];

  if (metricMatches.length < 2) {
    suggestions.push({
      id: 'quantify-impact',
      priority: 'alta',
      category: 'Impact & metrics',
      title: 'Add measurable achievements with numbers or percentages',
      detail:
        metricMatches.length === 0
          ? 'No measurable impact metrics were detected. Recruiters prioritize concrete outcomes over generic task lists.'
          : 'Only one metric was detected. Add more quantitative proof such as efficiency gains, revenue impact, team size, or scale handled.',
      example:
        'Example: Instead of "Improved system performance", write "Optimized core queries, reducing average response time by 35%".',
    });
  }

  // 4. Passive phrasing vs. strong action verbs
  const foundPassive = PASSIVE_PHRASES.filter((phrase) => normalized.includes(phrase));
  const foundActionVerbs = STRONG_ACTION_VERBS.filter((verb) =>
    new RegExp(`(^|[^a-z])${verb}([^a-z]|$)`, 'i').test(normalized)
  );

  if (foundPassive.length > 0) {
    const cited = foundPassive
      .slice(0, 2)
      .map((p) => `"${p}"`)
      .join(' and ');
    suggestions.push({
      id: 'active-verbs',
      priority: 'media',
      category: 'Writing',
      title: 'Replace passive phrasing with direct action verbs',
      detail: `Generic phrases like ${cited} were found. Starting bullets with strong verbs (Led, Built, Optimized, Delivered) makes your ownership immediately clear.`,
    });
  } else if (foundActionVerbs.length < 2 && words >= 60) {
    suggestions.push({
      id: 'add-action-verbs',
      priority: 'media',
      category: 'Writing',
      title: 'Lead experience bullets with strong action verbs',
      detail:
        'Start each accomplishment with direct impact verbs such as "Developed", "Led", "Reduced", "Automated", or "Launched" to improve scannability.',
    });
  }

  // 5. Essential sections check
  const missingSections: string[] = [];
  if (!/(summary|profile|about|objective|perfil|resumen)/i.test(normalized)) {
    missingSections.push('Professional Summary');
  }
  if (!/(experience|employment|work history|projects|experiencia)/i.test(normalized)) {
    missingSections.push('Work Experience');
  }
  if (!/(education|university|degree|certifications|educacion|formacion)/i.test(normalized)) {
    missingSections.push('Education or Certifications');
  }
  if (!/(skills|technologies|tools|competencies|habilidades)/i.test(normalized)) {
    missingSections.push('Technical Skills');
  }

  if (missingSections.length > 0) {
    suggestions.push({
      id: 'missing-sections',
      priority: missingSections.includes('Work Experience') ? 'alta' : 'media',
      category: 'Structure',
      title: `Add clear headings for: ${missingSections.join(', ')}`,
      detail:
        'Standard section headings help both automated ATS parsers and hiring managers locate your background in seconds.',
    });
  }

  // 6. Contact details check
  const hasEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(resumeText);
  const hasLinkedInOrPortfolio = /(linkedin\.com|github\.com|behance\.net|portfolio|https?:\/\/)/i.test(
    resumeText
  );
  if (!hasEmail || !hasLinkedInOrPortfolio) {
    const missingContact = [
      !hasEmail ? 'an email address' : null,
      !hasLinkedInOrPortfolio ? 'a LinkedIn or portfolio link' : null,
    ]
      .filter(Boolean)
      .join(' and ');

    suggestions.push({
      id: 'contact-info',
      priority: !hasEmail ? 'alta' : 'media',
      category: 'Contact',
      title: `Include ${missingContact}`,
      detail:
        'Make sure up-to-date contact information sits clearly at the top of your resume so recruiters can reach you effortlessly.',
    });
  }

  // 7. Length and readability check
  if (words < 140) {
    suggestions.push({
      id: 'too-short',
      priority: 'alta',
      category: 'Length',
      title: `Content is very brief (${words} words)`,
      detail:
        'A very short resume often leaves out valuable context. Expand on your core responsibilities, tools used, and measurable results (aim for 250–650 words).',
    });
  } else if (words > 900) {
    suggestions.push({
      id: 'too-long',
      priority: 'media',
      category: 'Length',
      title: `Content is lengthy (${words} words)`,
      detail:
        'Trim older roles and keep 3 to 5 focused bullet points per recent position. Keeping your resume to 1–2 pages improves readability.',
    });
  }

  // Check for dense walls of text
  const lines = resumeText
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const hasLongParagraph = lines.some((line) => line.length > 360);
  if (hasLongParagraph) {
    suggestions.push({
      id: 'readability-bullets',
      priority: 'media',
      category: 'Readability',
      title: 'Break long paragraphs into concise bullet points',
      detail:
        'Dense blocks of text were detected. Converting them into 1–2 line bullets makes scanning easier and highlights your key skills.',
    });
  }

  // Positive reinforcement when strong
  if (missing.length === 0 && evaluation.totalKeywords > 0) {
    suggestions.push({
      id: 'all-keywords-present',
      priority: 'positiva',
      category: 'Keywords',
      title: 'Complete keyword coverage',
      detail:
        'Your resume includes 100% of the evaluated keywords. Make sure the highest-priority skills appear near the top third of the document.',
    });
  } else if (metricMatches.length >= 2 && foundActionVerbs.length >= 2 && suggestions.length <= 2) {
    suggestions.push({
      id: 'strong-impact',
      priority: 'positiva',
      category: 'Writing & impact',
      title: 'Strong use of action verbs and measurable results',
      detail:
        'Your writing combines concrete numbers with direct action verbs, communicating clear ownership and professional impact.',
    });
  }

  const order: Record<SuggestionPriority, number> = {
    alta: 0,
    media: 1,
    positiva: 2,
  };

  return suggestions.sort((a, b) => order[a.priority] - order[b.priority]);
}
