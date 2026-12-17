import { GoogleGenAI } from '@google/genai';
import {
  CATEGORY_LABELS,
  ISSUE_CATEGORIES,
  SAFETY_RISKS,
  SEVERITIES,
} from '../src/shared/types.ts';
import type { IssueCategory, SafetyRisk, Severity } from '../src/shared/types.ts';
import { getGeminiApiKey } from './config.ts';

export const VISION_MODEL = 'gemini-4-hydrogen';
export const EMBEDDING_MODEL = 'gemini-embedding-2';

export class AiServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code: string) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | null = null;

function getClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new AiServiceError(
      503,
      'Automated AI analysis is not configured yet. Set GEMINI_API_KEY in Settings > Secrets, or continue by selecting category and severity manually.',
      'AI_KEY_MISSING',
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

export function isAiConfigured(): boolean {
  return getGeminiApiKey() !== null;
}

function mapUpstreamError(err: unknown): AiServiceError {
  if (err instanceof AiServiceError) return err;
  const raw = err instanceof Error ? err.message : String(err);
  const statusMatch = (err as { status?: number })?.status;
  const status = typeof statusMatch === 'number' ? statusMatch : 502;

  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(raw)) {
    return new AiServiceError(
      502,
      'The configured Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets, or submit manually.',
      'API_KEY_INVALID',
    );
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(raw)) {
    return new AiServiceError(
      502,
      'Gemini API permission denied for the current key. Verify GEMINI_API_KEY in Settings > Secrets, or submit manually.',
      'PERMISSION_DENIED',
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(raw)) {
    return new AiServiceError(
      429,
      'AI analysis quota was temporarily reached. Please wait briefly or submit manually.',
      'RESOURCE_EXHAUSTED',
    );
  }
  if (status === 404 || /NOT_FOUND/i.test(raw)) {
    return new AiServiceError(
      502,
      'The requested Gemini model endpoint was not found. You can still submit your report manually.',
      'MODEL_NOT_FOUND',
    );
  }
  return new AiServiceError(
    502,
    'AI analysis service could not be reached right now. You can retry or complete the form manually.',
    'AI_UPSTREAM_ERROR',
  );
}

const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    predictedCategory: {
      type: 'string',
      enum: [...ISSUE_CATEGORIES],
      description: 'Best matching civic issue category.',
    },
    confidenceScore: {
      type: 'number',
      description: 'Confidence score between 0 and 1.',
    },
    alternativeCategories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...ISSUE_CATEGORIES] },
          score: { type: 'number' },
        },
        required: ['category', 'score'],
      },
      description: 'Up to 2 plausible alternative categories with scores between 0 and 1.',
    },
    visualEvidence: {
      type: 'string',
      description:
        'Objective description of what is visible in the photograph (or state clearly that no image was provided or the image does not show a civic defect).',
    },
    detectedLanguage: {
      type: 'string',
      description: 'Language name detected in the citizen text, e.g., English, Hindi, Marathi, Tamil, Telugu, Kannada, Bengali, Hinglish.',
    },
    suggestedTitle: {
      type: 'string',
      description: 'Concise, clear English title under 100 characters summarizing the issue and setting.',
    },
    structuredDescription: {
      type: 'string',
      description: 'Clean, structured English description suitable for maintenance teams (translated accurately if citizen wrote in an Indian language, preserving all facts without inventing details).',
    },
    adminSummary: {
      type: 'string',
      description: 'One-to-two sentence neutral triage summary for an administrator.',
    },
    missingInformation: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 4 short, practical details that would help dispatch teams act faster (empty if complete).',
    },
    safetyHazards: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific observable public safety hazards (e.g., tripping, electrical shock, two-wheeler skid). Empty if minimal.',
    },
    suggestedSeverity: {
      type: 'string',
      enum: [...SEVERITIES],
      description: 'Suggested engineering severity for triage review only.',
    },
    publicSafetyRisk: {
      type: 'string',
      enum: [...SAFETY_RISKS],
      description: 'Suggested public safety risk level.',
    },
    reasoning: {
      type: 'string',
      description: 'Brief transparent explanation of why this category, severity, and safety risk were suggested.',
    },
  },
  required: [
    'predictedCategory',
    'confidenceScore',
    'alternativeCategories',
    'visualEvidence',
    'detectedLanguage',
    'suggestedTitle',
    'structuredDescription',
    'adminSummary',
    'missingInformation',
    'safetyHazards',
    'suggestedSeverity',
    'publicSafetyRisk',
    'reasoning',
  ],
};

export interface RawAiAnalysis {
  predictedCategory: IssueCategory;
  confidenceScore: number;
  alternativeCategories: Array<{ category: IssueCategory; score: number }>;
  visualEvidence: string;
  detectedLanguage: string;
  suggestedTitle: string;
  structuredDescription: string;
  adminSummary: string;
  missingInformation: string[];
  safetyHazards: string[];
  suggestedSeverity: Severity;
  publicSafetyRisk: SafetyRisk;
  reasoning: string;
  modelUsed: string;
  hasImage: boolean;
}

export async function analyzeCivicReport(params: {
  title?: string;
  description: string;
  selectedCategory?: string;
  locationContext?: string;
  imageBuffer?: Buffer | null;
  imageMimeType?: 'image/jpeg' | 'image/png' | 'image/webp' | null;
}): Promise<RawAiAnalysis> {
  const ai = getClient();
  const categoryList = ISSUE_CATEGORIES.map((c) => `- ${c}: ${CATEGORY_LABELS[c]}`).join('\n');

  const systemInstruction = [
    'You are an objective civic infrastructure triage assistant for CivicPulse AI.',
    'Analyze the citizen report text (which may be in English, Hindi, Marathi, Tamil, Telugu, Kannada, Bengali, or mixed script) and optional uploaded photograph.',
    'Classify strictly into one of the 7 allowed categories:',
    categoryList,
    'Rules:',
    '1. Never fabricate measurements, injuries, or facts not present in the text or photograph.',
    '2. If a photograph is unclear or does not depict a civic issue, state that plainly in visualEvidence and lower confidenceScore accordingly.',
    '3. Keep suggestedSeverity and publicSafetyRisk conservative and evidence-based; your output is a triage suggestion only, never an official emergency classification.',
    '4. Translate non-English citizen descriptions faithfully into concise, clear English for suggestedTitle, structuredDescription, and adminSummary.',
    '5. Keep suggestedTitle under 100 characters and return clean JSON matching the schema.',
  ].join('\n');

  const promptText = [
    `Citizen title (may be blank): ${params.title?.trim() || '(none provided)'}`,
    `Citizen description: ${params.description.trim()}`,
    `Citizen selected category (optional): ${params.selectedCategory || '(none)'}`,
    `Location context: ${params.locationContext || 'residential'}`,
    params.imageBuffer
      ? 'An evidence photograph is attached. Inspect it carefully and combine visual evidence with the text.'
      : 'No photograph was attached. Base classification on the text alone and note this in visualEvidence.',
  ].join('\n');

  const inputBlocks: Array<
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'text'; text: string }
  > = [];

  if (params.imageBuffer && params.imageMimeType) {
    inputBlocks.push({
      type: 'image',
      mime_type: params.imageMimeType,
      data: params.imageBuffer.toString('base64'),
    });
  }
  inputBlocks.push({ type: 'text', text: promptText });

  try {
    const interaction = await ai.interactions.create({
      model: VISION_MODEL,
      input: inputBlocks,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: ANALYSIS_SCHEMA,
      },
      store: false,
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw new AiServiceError(
        502,
        'AI analysis returned an empty response. Please retry or submit manually.',
        'EMPTY_RESPONSE',
      );
    }

    const parsed = JSON.parse(rawText) as Partial<RawAiAnalysis>;
    const predictedCategory = ISSUE_CATEGORIES.includes(parsed.predictedCategory as IssueCategory)
      ? (parsed.predictedCategory as IssueCategory)
      : 'damaged_infrastructure';

    const confidenceScore = clamp01(Number(parsed.confidenceScore ?? 0.5));
    const suggestedSeverity = SEVERITIES.includes(parsed.suggestedSeverity as Severity)
      ? (parsed.suggestedSeverity as Severity)
      : 'medium';
    const publicSafetyRisk = SAFETY_RISKS.includes(parsed.publicSafetyRisk as SafetyRisk)
      ? (parsed.publicSafetyRisk as SafetyRisk)
      : 'medium';

    const alternatives = Array.isArray(parsed.alternativeCategories)
      ? parsed.alternativeCategories
          .filter(
            (item) =>
              item &&
              ISSUE_CATEGORIES.includes(item.category as IssueCategory) &&
              item.category !== predictedCategory,
          )
          .slice(0, 2)
          .map((item) => ({
            category: item.category as IssueCategory,
            score: clamp01(Number(item.score ?? 0)),
          }))
      : [];

    return {
      predictedCategory,
      confidenceScore,
      alternativeCategories: alternatives,
      visualEvidence: String(parsed.visualEvidence || (params.imageBuffer ? 'Image inspected.' : 'No image provided.')).slice(0, 580),
      detectedLanguage: String(parsed.detectedLanguage || 'English').slice(0, 40),
      suggestedTitle: String(parsed.suggestedTitle || params.title || CATEGORY_LABELS[predictedCategory]).slice(0, 120),
      structuredDescription: String(parsed.structuredDescription || params.description).slice(0, 2800),
      adminSummary: String(parsed.adminSummary || '').slice(0, 580),
      missingInformation: Array.isArray(parsed.missingInformation)
        ? parsed.missingInformation.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
        : [],
      safetyHazards: Array.isArray(parsed.safetyHazards)
        ? parsed.safetyHazards.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
        : [],
      suggestedSeverity,
      publicSafetyRisk,
      reasoning: String(parsed.reasoning || '').slice(0, 580),
      modelUsed: VISION_MODEL,
      hasImage: Boolean(params.imageBuffer),
    };
  } catch (err) {
    throw mapUpstreamError(err);
  }
}

export async function embedCivicReport(params: {
  text: string;
  imageBuffer?: Buffer | null;
  imageMimeType?: 'image/jpeg' | 'image/png' | 'image/webp' | null;
}): Promise<number[]> {
  const ai = getClient();
  const contents: Array<string | { inlineData: { data: string; mimeType: string } }> = [
    params.text.trim().slice(0, 2000),
  ];
  if (params.imageBuffer && params.imageMimeType) {
    contents.push({
      inlineData: {
        data: params.imageBuffer.toString('base64'),
        mimeType: params.imageMimeType,
      },
    });
  }

  try {
    const result = await ai.models.embedContent({
      model: EMBEDDING_MODEL,
      contents,
    });
    const values = result.embeddings?.[0]?.values;
    if (!Array.isArray(values) || values.length === 0) {
      throw new AiServiceError(
        502,
        'Embedding model returned no vector data.',
        'EMPTY_EMBEDDING',
      );
    }
    return values.map((v) => Math.round(v * 1e6) / 1e6);
  } catch (err) {
    throw mapUpstreamError(err);
  }
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0.5;
  return Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
}
