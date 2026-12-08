import { countWords } from './documentParser';
import { EvaluationResult } from './keywordMatcher';

export type SuggestionPriority = 'alta' | 'media' | 'positiva';

export type ResumeSection =
  | 'Professional Summary'
  | 'Work Experience'
  | 'Technical Skills'
  | 'Projects & Certifications'
  | 'Education & Contact';

export const RESUME_SECTION_ORDER: ResumeSection[] = [
  'Professional Summary',
  'Work Experience',
  'Technical Skills',
  'Projects & Certifications',
  'Education & Contact',
];

export interface ResumeSuggestion {
  id: string;
  section: ResumeSection;
  priority: SuggestionPriority;
  category: string;
  title: string;
  detail: string;
  suggestedText?: string;
  keywordsCovered: string[];
}

export interface CvVariableCheck {
  id: string;
  label: string;
  status: 'bien' | 'mejorable' | 'faltante';
  detail: string;
}

export function normalizeResumeSection(raw: unknown): ResumeSection {
  if (typeof raw !== 'string') return 'Work Experience';
  const lower = raw.trim().toLowerCase();

  if (lower.includes('summary') || lower.includes('profile') || lower.includes('objective')) {
    return 'Professional Summary';
  }
  if (lower.includes('skill') || lower.includes('tech') || lower.includes('tool')) {
    return 'Technical Skills';
  }
  if (lower.includes('project') || lower.includes('certif')) {
    return 'Projects & Certifications';
  }
  if (lower.includes('education') || lower.includes('contact') || lower.includes('header')) {
    return 'Education & Contact';
  }
  return 'Work Experience';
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

  const passiveCount = PASSIVE_PHRASES.filter((p) => normalized.includes(p)).length;
  const actionCount = STRONG_ACTION_VERBS.filter((verb) =>
    new RegExp(`(^|[^a-z])${verb}([^a-z]|$)`, 'i').test(normalized)
  ).length;

  const writingCheck: CvVariableCheck = {
    id: 'redaccion',
    label: 'Writing',
    status: passiveCount === 0 && actionCount >= 2 ? 'bien' : 'mejorable',
    detail:
      passiveCount > 0
        ? 'Contains passive phrases'
        : actionCount >= 2
          ? 'Strong action verbs'
          : 'Needs stronger action verbs',
  };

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

  const missing = evaluation.keywords.filter((k) => !k.found).map((k) => k.keyword);

  // 1. Technical Skills section for missing keywords
  if (missing.length > 0) {
    suggestions.push({
      id: 'fallback-skills-missing',
      section: 'Technical Skills',
      priority: 'alta',
      category: 'Missing keywords',
      title:
        missing.length === 1
          ? `Add "${missing[0]}" to your Technical Skills list`
          : `Add the ${missing.length} missing keywords to Technical Skills`,
      detail:
        'Listing these target requirements explicitly in your skills section ensures ATS parsers immediately detect your fit.',
      suggestedText: `Core Skills & Tools: ${missing.join(', ')}`,
      keywordsCovered: missing,
    });

    // 2. Work Experience contextual bullet for top missing keywords
    const experienceTargets = missing.slice(0, 3);
    suggestions.push({
      id: 'fallback-experience-missing',
      section: 'Work Experience',
      priority: 'alta',
      category: 'Experience proof',
      title: `Demonstrate ${experienceTargets.join(', ')} inside a concrete achievement`,
      detail:
        'Pairing missing keywords with a real deliverable and measurable outcome proves hands-on experience beyond a skills list.',
      suggestedText: `• Implemented and maintained production workflows using ${experienceTargets.join(', ')}, improving delivery reliability and cutting turnaround time by 25%.`,
      keywordsCovered: experienceTargets,
    });
  }

  // 3. Professional Summary check
  if (!/(summary|profile|about|objective|perfil|resumen)/i.test(normalized)) {
    const topTerms = (missing.length > 0 ? missing : evaluation.keywords.map((k) => k.keyword))
      .slice(0, 3)
      .join(', ');
    suggestions.push({
      id: 'fallback-summary',
      section: 'Professional Summary',
      priority: 'media',
      category: 'Structure',
      title: 'Add a focused 2-sentence Professional Summary at the top',
      detail:
        'A sharp summary aligns your experience with the target role in the first 5 seconds of recruiter review.',
      suggestedText: topTerms
        ? `Results-driven specialist with proven experience delivering high-impact initiatives across ${topTerms}, focused on measurable quality and cross-functional execution.`
        : 'Results-driven professional with proven experience delivering scalable projects, optimizing workflows, and partnering with cross-functional teams.',
      keywordsCovered: missing.slice(0, 3),
    });
  }

  // 4. Quantifiable metrics / impact check
  const metricMatches =
    resumeText.match(
      /(\b\d+\s?%|\+\s?\d+|\$\s?\d+[\d.,]*|\b\d+\s?(years|months|projects|clients|users|engineers|developers|teams|million|k\b|x\b))/gi
    ) ?? [];

  if (metricMatches.length < 2) {
    suggestions.push({
      id: 'fallback-metrics',
      section: 'Work Experience',
      priority: 'alta',
      category: 'Impact & metrics',
      title: 'Quantify your achievements with concrete numbers or percentages',
      detail:
        'Replace task descriptions with measurable outcomes (speedups, cost/time savings, adoption metrics, or team scope).',
      suggestedText:
        '• Optimized core delivery pipeline, reducing processing time by 35% and supporting 10,000+ monthly active users.',
      keywordsCovered: [],
    });
  }

  // 5. Passive phrasing check
  const foundPassive = PASSIVE_PHRASES.filter((phrase) => normalized.includes(phrase));
  if (foundPassive.length > 0) {
    suggestions.push({
      id: 'fallback-passive',
      section: 'Work Experience',
      priority: 'media',
      category: 'Writing',
      title: `Replace passive phrases (${foundPassive.slice(0, 2).map((p) => `"${p}"`).join(', ')}) with action verbs`,
      detail:
        'Start bullets with direct ownership verbs (Led, Built, Delivered, Automated, Reduced) instead of passive task phrasing.',
      suggestedText:
        '• Led end-to-end delivery of key quarterly milestones, coordinating across engineering and product teams to ship ahead of schedule.',
      keywordsCovered: [],
    });
  }

  // 6. Contact & Education check
  const hasEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(resumeText);
  const hasLinkedInOrPortfolio = /(linkedin\.com|github\.com|behance\.net|portfolio|https?:\/\/)/i.test(
    resumeText
  );
  if (!hasEmail || !hasLinkedInOrPortfolio) {
    suggestions.push({
      id: 'fallback-contact',
      section: 'Education & Contact',
      priority: !hasEmail ? 'alta' : 'media',
      category: 'Contact',
      title: 'Complete your top contact header with email and profile links',
      detail:
        'Include an active email address and LinkedIn or portfolio link at the top of your resume for frictionless outreach.',
      suggestedText: 'your.name@email.com · linkedin.com/in/yourprofile · City, Country',
      keywordsCovered: [],
    });
  }

  // 7. Length check
  if (words < 140) {
    suggestions.push({
      id: 'fallback-length',
      section: 'Projects & Certifications',
      priority: 'alta',
      category: 'Depth',
      title: `Expand brief content (${words} words) with relevant projects or certifications`,
      detail:
        'Aim for 250–650 words by adding 1–2 relevant projects or certifications that reinforce your target skills.',
      suggestedText:
        missing.length > 0
          ? `Selected Project — Built an end-to-end solution incorporating ${missing.slice(0, 2).join(' and ')}, documented with automated tests and measurable outcomes.`
          : undefined,
      keywordsCovered: missing.slice(0, 2),
    });
  }

  const order: Record<SuggestionPriority, number> = {
    alta: 0,
    media: 1,
    positiva: 2,
  };

  return suggestions.sort((a, b) => order[a.priority] - order[b.priority]);
}
