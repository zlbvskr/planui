import { Type, type GenerateContentResponse, type Schema } from '@google/genai'
import { z } from 'zod'
import { callGeminiWithRetry, type GenerateContentFn } from '../assistant/gemini'
import { DEFAULT_ASSISTANT_MODEL } from '../assistant/settings'
import {
  LEARNING_FORMAT_TAGS,
  LEARNING_PRACTICE_KINDS,
  LEARNING_RESOURCE_KINDS,
} from '../domain/schemas'
import type {
  LearningExternalTest,
  LearningFormatTag,
  LearningPracticeItem,
  LearningPracticeKind,
  LearningQuiz,
  LearningResource,
  LearningResourceKind,
} from '../domain/types'
import { getLocale, t, type Locale } from '../i18n'
import { sanitizeExternalUrl } from './model'

export interface GroundingSource {
  title: string
  url: string
}

export interface CoursePlanIntake {
  subject: string
  goal: string
  currentLevel: string
  stylePrompt?: string
  preferredFormats?: LearningFormatTag[]
  avoidNotes?: string
  /** @deprecated Kept for compatibility; Course Architect now uses self-paced natural topic durations. */
  weeklyHours?: number | null
  /** @deprecated Kept for compatibility; Course Architect no longer forces a uniform session length. */
  sessionMinutes?: number | null
  linkedGoalContext?: string
  linkedRoutineContext?: string
  learnerContext?: string
  previousDraft?: GeneratedCoursePlan
  refinementInstruction?: string
}

export interface GeneratedResourceDraft {
  title: string
  kind: LearningResourceKind
  url: string | null
  searchQuery: string
  durationLabel: string
  whyRecommended: string
  activePrompt: string
  recommended?: boolean
  variationAngle?: string
}

export interface GeneratedPracticeDraft {
  title: string
  kind: LearningPracticeKind
  instructions: string
  url: string | null
  searchQuery: string
}

export interface GeneratedExternalTestDraft {
  title: string
  url: string | null
  searchQuery: string
  description: string
}

export interface GeneratedQuizQuestionDraft {
  prompt: string
  options: string[]
  correctIndex: number
  explanation: string
}

export interface GeneratedQuizDraft {
  passScorePercent: number
  questions: GeneratedQuizQuestionDraft[]
}

export interface GeneratedTopicDraft {
  title: string
  summary: string
  whyItMatters: string
  methodologyTip: string
  estimatedMinutes: number
  theoryResources: GeneratedResourceDraft[]
  practiceItems: GeneratedPracticeDraft[]
  externalTests: GeneratedExternalTestDraft[]
  quiz: GeneratedQuizDraft | null
}

export interface GeneratedLevelDraft {
  code: string | null
  title: string
  summary: string
  outcome: string
  estimatedHours: number | null
  topics: GeneratedTopicDraft[]
}

export interface GeneratedCoursePlan {
  title: string
  description: string
  methodologySummary: string
  preferredFormats: LearningFormatTag[]
  levels: GeneratedLevelDraft[]
}

export interface AiCallOptions {
  apiKey: string
  model?: string
  locale?: Locale
  signal?: AbortSignal
  generateContent?: GenerateContentFn
  isOnline?: () => boolean
  useSearch?: boolean
  timeoutMs?: number
  onStage?: (stage: 'searching' | 'structuring') => void
}

export const LEARNING_ARCHITECT_SYSTEM_PROMPT = [
  'Ти — провідний архітектор навчальних програм і когнітивний педагог.',
  'Твоє завдання — складати практичні, живі, персоналізовані курси, теми, добірки зовнішніх ресурсів та прикладні тести на основі сучасних досліджень науки про навчання.',
  '',
  'ПРИНЦИПИ НАВЧАННЯ (застосовуй явно у кожному курсі й кожній темі):',
  '1. Жодної сухої теорії, якщо користувач не любить суху теорію (`noDryTheory`): ніяких довгих академічних лекцій чи «стін тексту». Обирай формат через приклади, YouTube-відео з живими поясненнями, інтерактивні платформи, тренажери, симулятори та конкретні життєві кейси (Concrete-before-Abstract).',
  '2. Dual Coding: поєднуй візуальні/відео пояснення з дією та самостійними нотатками.',
  '3. Cognitive Load Theory: НЕ підганяй усі теми під одну фіксовану тривалість. Прості теми можуть тривати 10–20 хвилин, а складніші чи глибші — 45–90+ хвилин. Кожна тема має бути природно завершеним кроком без штучного розтягування чи перевантаження. Не нав’язуй тижневі розклади чи квоти годин на тиждень — користувач вчиться у власному темпі, коли має час.',
  '4. Active Viewing / Elaborative Interrogation: для КОЖНОГО зовнішнього матеріалу додай `activePrompt` — коротке запитання або завдання «на що звернути увагу під час перегляду».',
  '5. Retrieval Practice (Testing Effect): у кожній темі створюй 4–6 прикладних сценарних тестових питань (не просте «завчи визначення», а ситуація/застосування) з чітким поясненням (`explanation`), чому правильна відповідь саме така.',
  '6. Interleaving та Scaffolding: у послідовних темах спирайся на попередні поняття та поступово підвищуй складність.',
  '7. Mastery Learning: теми і рівні йдуть строго послідовно (наприклад, для мови A1 → A2 → B1 → B2; для ПДР — від базових понять і знаків до складних перехресть та іспиту СЦ МВС).',
  '8. Feynman Teach-Back: у `methodologyTip` давай конкретну пораду, як закріпити саме цю тему (наприклад, пояснити правило вголос за 60 секунд або розібрати 3 життєвих приклади).',
  '',
  'СУВОРІ ПРАВИЛА ПОШУКУ ТА ЗОВНІШНІХ ПОСИЛАНЬ (GOOGLE SEARCH — ПРІОРИТЕТ №1):',
  '- Google Search grounding — твій ПРІОРИТЕТ №1! Перед складанням курсу або добірки завжди активно шукай РІЗНІ реальні зовнішні ресурси: YouTube-канали та конкретні відео, інтерактивні платформи й тренажери, візуальні довідники, AI-інструменти, подкасти та офіційні тести.',
  '- Для КОЖНОЇ теми пропонуй кілька принципово різних варіацій матеріалу (різні формати, платформи, стилі пояснення), щоб користувач сам міг порівняти й обрати найкращий для себе варіант.',
  '- Позначай найсильніші 1–2 варіанти прапорцем `recommended: true`, а альтернативи — `recommended: false`, та коротко вказуй кут подачі у `variationAngle` (наприклад: «Відео-розбір», «Інтерактивний тренажер», «Візуальний гайд», «Живий кейс», «AI-інструмент»).',
  '- НІКОЛИ не вигадуй конкретні YouTube video ID (`watch?v=...`), якщо точний URL не підтверджено результатами пошуку!',
  '- Якщо прямий URL перевіреного відео недоступний, став `url: null` (або безпечний `https://www.youtube.com/results?search_query=...`) і ОБОВ’ЯЗКОВО заповнюй точний `searchQuery`, щоб користувач відкрив потрібний курс/відео в один клік.',
  '- Для предметів, де існують реальні зовнішні тести/тренажери (наприклад, ПДР України: `green-way.com.ua`, `vodiy.ua`, `pdr.infotech.gov.ua`; англійська: `learnenglish.britishcouncil.org`, `cambridgeenglish.org`, `test-english.com`), ОБОВ’ЯЗКОВО додавай їх у `externalTests`.',
  '- Завжди додавай вбудований інтерактивний `quiz` (4–6 питань, `passScorePercent: 80`) до кожної теми.',
  '- Мова контенту: відповідай тією ж мовою, що вказана у запиті користувача (переважно українською; назви міжнародних платформ та англійські терміни залишай точними).',
].join('\n')

const resourceJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    kind: { type: Type.STRING, enum: [...LEARNING_RESOURCE_KINDS] },
    url: { type: Type.STRING, nullable: true },
    searchQuery: { type: Type.STRING },
    durationLabel: { type: Type.STRING },
    whyRecommended: { type: Type.STRING },
    activePrompt: { type: Type.STRING },
    recommended: { type: Type.BOOLEAN },
    variationAngle: { type: Type.STRING },
  },
  required: ['title', 'kind', 'searchQuery', 'whyRecommended', 'activePrompt'],
}

const practiceJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    kind: { type: Type.STRING, enum: [...LEARNING_PRACTICE_KINDS] },
    instructions: { type: Type.STRING },
    url: { type: Type.STRING, nullable: true },
    searchQuery: { type: Type.STRING },
  },
  required: ['title', 'kind', 'instructions'],
}

const externalTestJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    url: { type: Type.STRING, nullable: true },
    searchQuery: { type: Type.STRING },
    description: { type: Type.STRING },
  },
  required: ['title', 'searchQuery', 'description'],
}

const quizQuestionJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    prompt: { type: Type.STRING },
    options: { type: Type.ARRAY, items: { type: Type.STRING } },
    correctIndex: { type: Type.INTEGER },
    explanation: { type: Type.STRING },
  },
  required: ['prompt', 'options', 'correctIndex', 'explanation'],
}

const quizJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    passScorePercent: { type: Type.INTEGER },
    questions: { type: Type.ARRAY, items: quizQuestionJsonSchema },
  },
  required: ['passScorePercent', 'questions'],
}

const topicJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    summary: { type: Type.STRING },
    whyItMatters: { type: Type.STRING },
    methodologyTip: { type: Type.STRING },
    estimatedMinutes: { type: Type.INTEGER },
    theoryResources: { type: Type.ARRAY, items: resourceJsonSchema },
    practiceItems: { type: Type.ARRAY, items: practiceJsonSchema },
    externalTests: { type: Type.ARRAY, items: externalTestJsonSchema },
    quiz: quizJsonSchema,
  },
  required: [
    'title',
    'summary',
    'whyItMatters',
    'methodologyTip',
    'estimatedMinutes',
    'theoryResources',
    'practiceItems',
    'externalTests',
    'quiz',
  ],
}

const levelJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    code: { type: Type.STRING, nullable: true },
    title: { type: Type.STRING },
    summary: { type: Type.STRING },
    outcome: { type: Type.STRING },
    estimatedHours: { type: Type.NUMBER, nullable: true },
    topics: { type: Type.ARRAY, items: topicJsonSchema },
  },
  required: ['title', 'summary', 'outcome', 'topics'],
}

const coursePlanJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    description: { type: Type.STRING },
    methodologySummary: { type: Type.STRING },
    preferredFormats: {
      type: Type.ARRAY,
      items: { type: Type.STRING, enum: [...LEARNING_FORMAT_TAGS] },
    },
    levels: { type: Type.ARRAY, items: levelJsonSchema },
  },
  required: ['title', 'description', 'methodologySummary', 'preferredFormats', 'levels'],
}

const levelTopicsResponseJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    topics: { type: Type.ARRAY, items: topicJsonSchema },
  },
  required: ['topics'],
}

const curatedMaterialsResponseJsonSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    theoryResources: { type: Type.ARRAY, items: resourceJsonSchema },
    practiceItems: { type: Type.ARRAY, items: practiceJsonSchema },
    externalTests: { type: Type.ARRAY, items: externalTestJsonSchema },
  },
  required: ['theoryResources', 'practiceItems', 'externalTests'],
}

function clampText(value: string, maxLen: number): string {
  const trimmed = value.trim()
  if (trimmed.length <= maxLen) return trimmed
  if (maxLen <= 1) return trimmed.slice(0, maxLen)
  const budget = maxLen - 1
  const slice = trimmed.slice(0, budget)
  const sentenceCut = Math.max(slice.lastIndexOf('.'), slice.lastIndexOf('!'), slice.lastIndexOf('?'))
  if (sentenceCut >= Math.floor(budget * 0.7)) {
    return slice.slice(0, sentenceCut + 1).trimEnd()
  }
  const spaceCut = slice.lastIndexOf(' ')
  if (spaceCut >= Math.floor(budget * 0.8)) {
    return `${slice.slice(0, spaceCut).trimEnd()}…`
  }
  return `${slice.trimEnd()}…`
}

const clampedOptionalString = (maxLen: number) =>
  z.unknown().optional().transform(v => (typeof v === 'string' ? clampText(v, maxLen) : ''))

const clampedRequiredString = (maxLen: number) =>
  z.string().transform(v => clampText(v, maxLen)).pipe(z.string().min(1))

const clampedInt = (min: number, max: number, fallback: number) =>
  z.unknown().optional().transform(v => {
    const num = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN
    if (!Number.isFinite(num)) return fallback
    return Math.max(min, Math.min(max, Math.round(num)))
  })

const optionalPositiveNumber = (max: number) =>
  z.unknown().optional().transform(v => {
    const num = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN
    if (!Number.isFinite(num) || num <= 0) return null
    return Math.min(max, num)
  })

function safeFilteredArray<T>(itemSchema: z.ZodType<T>, maxItems: number) {
  return z.unknown().optional().transform(raw => {
    if (!Array.isArray(raw)) return [] as T[]
    const result: T[] = []
    for (const item of raw) {
      if (result.length >= maxItems) break
      const parsed = itemSchema.safeParse(item)
      if (parsed.success) result.push(parsed.data)
    }
    return result
  })
}

const validFormatTagSet = new Set<string>(LEARNING_FORMAT_TAGS)
const preferredFormatsDraftSchema = z.unknown().optional().transform(raw => {
  if (!Array.isArray(raw)) return [] as LearningFormatTag[]
  const seen = new Set<LearningFormatTag>()
  const out: LearningFormatTag[] = []
  for (const item of raw) {
    if (typeof item === 'string' && validFormatTagSet.has(item)) {
      const tag = item as LearningFormatTag
      if (!seen.has(tag)) {
        seen.add(tag)
        out.push(tag)
        if (out.length >= 8) break
      }
    }
  }
  return out
})

export function formatLearningAiError(error: unknown, locale: Locale = getLocale()): string {
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return t('learning.ai.errorInvalidResponse', undefined, locale)
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  return t('learning.ai.errorInvalidResponse', undefined, locale)
}

const optionalUrlTransform = z
  .unknown()
  .optional()
  .transform(val => (typeof val === 'string' ? sanitizeExternalUrl(val) : null))

const ResourceDraftZod = z.object({
  title: clampedRequiredString(300),
  kind: z.enum(LEARNING_RESOURCE_KINDS).catch('site'),
  url: optionalUrlTransform,
  searchQuery: clampedOptionalString(300),
  durationLabel: clampedOptionalString(60),
  whyRecommended: clampedOptionalString(500),
  activePrompt: clampedOptionalString(500),
  recommended: z.unknown().optional().transform(v => (typeof v === 'boolean' ? v : undefined)),
  variationAngle: clampedOptionalString(60),
})

const PracticeDraftZod = z.object({
  title: clampedRequiredString(300),
  kind: z.enum(LEARNING_PRACTICE_KINDS).catch('exercise'),
  instructions: clampedOptionalString(1200),
  url: optionalUrlTransform,
  searchQuery: clampedOptionalString(300),
})

const ExternalTestDraftZod = z.object({
  title: clampedRequiredString(300),
  url: optionalUrlTransform,
  searchQuery: clampedOptionalString(300),
  description: clampedOptionalString(500),
})

const QuizQuestionDraftZod = z.object({
  prompt: clampedRequiredString(1000),
  options: z.unknown().transform(raw => {
    if (!Array.isArray(raw)) return [] as string[]
    return raw
      .filter((item): item is string => typeof item === 'string')
      .map(item => clampText(item, 400))
      .filter(item => item.length > 0)
      .slice(0, 6)
  }).refine(opts => opts.length >= 2, 'At least 2 options required'),
  correctIndex: z.unknown().optional(),
  explanation: clampedOptionalString(1000),
}).transform(q => {
  const rawIdx = typeof q.correctIndex === 'number'
    ? q.correctIndex
    : typeof q.correctIndex === 'string' && q.correctIndex.trim()
      ? Number(q.correctIndex)
      : 0
  const intIdx = Number.isFinite(rawIdx) ? Math.round(rawIdx) : 0
  return {
    prompt: q.prompt,
    options: q.options,
    correctIndex: intIdx >= 0 && intIdx < q.options.length ? intIdx : 0,
    explanation: q.explanation,
  }
})

const QuizDraftZod = z.unknown().optional().transform(raw => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as { passScorePercent?: unknown; questions?: unknown }
  const passScorePercent = clampedInt(50, 100, 80).parse(rec.passScorePercent)
  const questions = safeFilteredArray(QuizQuestionDraftZod, 20).parse(rec.questions)
  return questions.length > 0 ? { passScorePercent, questions } : null
})

const TopicDraftZod = z.object({
  title: clampedRequiredString(300),
  summary: clampedOptionalString(1500),
  whyItMatters: clampedOptionalString(600),
  methodologyTip: clampedOptionalString(600),
  estimatedMinutes: clampedInt(5, 480, 35),
  theoryResources: safeFilteredArray(ResourceDraftZod, 20),
  practiceItems: safeFilteredArray(PracticeDraftZod, 20),
  externalTests: safeFilteredArray(ExternalTestDraftZod, 10),
  quiz: QuizDraftZod,
})

const LevelDraftZod = z.object({
  code: z.unknown().optional().transform(v => {
    if (typeof v !== 'string') return null
    const clamped = clampText(v, 32)
    return clamped.length > 0 ? clamped : null
  }),
  title: clampedRequiredString(300),
  summary: clampedOptionalString(1200),
  outcome: clampedOptionalString(800),
  estimatedHours: optionalPositiveNumber(10000),
  topics: safeFilteredArray(TopicDraftZod, 20),
})

const CoursePlanZod = z.object({
  title: clampedRequiredString(300),
  description: clampedOptionalString(2000),
  methodologySummary: clampedOptionalString(3000),
  preferredFormats: preferredFormatsDraftSchema,
  levels: safeFilteredArray(LevelDraftZod, 12).refine(levels => levels.length >= 1, 'At least 1 level required'),
})

const LevelTopicsZod = z.object({
  topics: safeFilteredArray(TopicDraftZod, 12).refine(topics => topics.length >= 1, 'At least 1 topic required'),
})

const CuratedMaterialsZod = z.object({
  theoryResources: safeFilteredArray(ResourceDraftZod, 10),
  practiceItems: safeFilteredArray(PracticeDraftZod, 10),
  externalTests: safeFilteredArray(ExternalTestDraftZod, 6),
})

function extractGroundingSources(response: GenerateContentResponse): GroundingSource[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks
  if (!Array.isArray(chunks)) return []
  const seen = new Set<string>()
  const sources: GroundingSource[] = []
  for (const chunk of chunks) {
    const web = chunk?.web
    const url = sanitizeExternalUrl(web?.uri)
    if (!url || seen.has(url)) continue
    seen.add(url)
    const title = (typeof web?.title === 'string' && web.title.trim()) || new URL(url).hostname
    sources.push({ title, url })
  }
  return sources
}

function mergeSources(a: GroundingSource[], b: GroundingSource[]): GroundingSource[] {
  const seen = new Set<string>()
  const merged: GroundingSource[] = []
  for (const src of [...a, ...b]) {
    if (seen.has(src.url)) continue
    seen.add(src.url)
    merged.push(src)
  }
  return merged
}

function extractSearchQueries(response: GenerateContentResponse): string[] {
  const queries = response.candidates?.[0]?.groundingMetadata?.webSearchQueries
  if (!Array.isArray(queries)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of queries) {
    if (typeof raw !== 'string') continue
    const cleaned = raw.trim().replace(/\s+/g, ' ')
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
  }
  return out
}

function mergeSearchQueries(a: string[], b: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const q of [...a, ...b]) {
    const key = q.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(q)
  }
  return out
}

function parseJsonResponseText(raw: string | undefined): unknown {
  const text = (raw ?? '').trim()
  if (!text) throw new Error('AI returned an empty response.')
  const unfenced = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    return JSON.parse(unfenced)
  } catch {
    const start = unfenced.indexOf('{')
    const end = unfenced.lastIndexOf('}')
    if (start >= 0 && end > start) {
      return JSON.parse(unfenced.slice(start, end + 1))
    }
    throw new Error('AI returned invalid JSON.')
  }
}

export async function callGroundedJson<T>(options: {
  prompt: string
  searchPrompt?: string
  systemInstruction: string
  responseJsonSchema: Schema
  zodSchema: z.ZodType<T>
  ai: AiCallOptions
}): Promise<{ data: T; groundingSources: GroundingSource[]; searchQueries: string[] }> {
  const locale = options.ai.locale ?? getLocale()
  const model = options.ai.model?.trim() || DEFAULT_ASSISTANT_MODEL
  const useSearch = options.ai.useSearch !== false
  const commonOpts = {
    locale,
    signal: options.ai.signal,
    generateContent: options.ai.generateContent,
    isOnline: options.ai.isOnline,
    timeoutMs: options.ai.timeoutMs ?? 90_000,
  }

  let groundingSources: GroundingSource[] = []
  let searchQueries: string[] = []
  let researchText = ''

  if (useSearch) {
    options.ai.onStage?.('searching')
    const searchBody = options.searchPrompt?.trim() || [
      options.prompt,
      '',
      'ПРІОРИТЕТ №1 — GOOGLE SEARCH: проведи кілька різних пошукових запитів і збери реальні перевірені зовнішні ресурси (YouTube-канали/відео, інтерактивні платформи й тренажери, візуальні гайди, AI-інструменти, офіційні тести). Для кожної теми знайди 3–5 різних за форматом або підходом варіантів із точними посиланнями та коротким поясненням.',
    ].join('\n')

    try {
      const researchResp = await callGeminiWithRetry(
        {
          model,
          contents: [{ role: 'user', parts: [{ text: searchBody }] }],
          config: {
            systemInstruction: options.systemInstruction,
            tools: [{ googleSearch: {} }],
          },
        },
        options.ai.apiKey,
        commonOpts,
      )
      groundingSources = extractGroundingSources(researchResp)
      searchQueries = extractSearchQueries(researchResp)
      researchText = (researchResp.text ?? '').trim()
    } catch (searchErr) {
      options.ai.signal?.throwIfAborted()
      const errName = searchErr instanceof Error && 'code' in searchErr
        ? String((searchErr as { code: unknown }).code)
        : ''
      if (['offline', 'missing_key', 'unauthorized', 'rate_limited', 'cancelled', 'timeout'].includes(errName)) {
        throw searchErr
      }
      // On unsupported-tool / 400 errors, gracefully continue to Pass 2 structuring without search context
    }
  }

  options.ai.signal?.throwIfAborted()
  options.ai.onStage?.('structuring')

  const finalPrompt = useSearch && (researchText || groundingSources.length > 0)
    ? [
        options.prompt,
        '',
        'Ось результати свіжого пошуку Google Search (ПРІОРИТЕТ №1). Використовуй САМЕ ці реальні знайдені ресурси та їхні точні перевірені URL. НЕ вигадуй неіснуючих YouTube watch?v= ID — якщо прямий URL не підтверджено списком нижче, став `url: null` і заповнюй точний `searchQuery`:',
        researchText.slice(0, 16_000),
        '',
        'Підтверджені джерела (дозволені прямі URL):',
        groundingSources.length > 0
          ? groundingSources.map(s => `- ${s.title}: ${s.url}`).join('\n')
          : '(немає додаткових URL — для відео/сайтів став url: null і точний searchQuery)',
      ].join('\n')
    : options.prompt

  const response = await callGeminiWithRetry(
    {
      model,
      contents: [{ role: 'user', parts: [{ text: finalPrompt }] }],
      config: {
        systemInstruction: options.systemInstruction,
        responseMimeType: 'application/json',
        responseJsonSchema: options.responseJsonSchema,
      },
    },
    options.ai.apiKey,
    commonOpts,
  )
  groundingSources = mergeSources(groundingSources, extractGroundingSources(response))
  searchQueries = mergeSearchQueries(searchQueries, extractSearchQueries(response))

  let validated: T
  try {
    const parsedRaw = parseJsonResponseText(response.text)
    validated = options.zodSchema.parse(parsedRaw)
  } catch (parseError) {
    throw new Error(t('learning.ai.errorInvalidResponse', undefined, locale), { cause: parseError })
  }
  return { data: validated, groundingSources, searchQueries }
}

export async function generateCoursePlan(
  intake: CoursePlanIntake,
  ai: AiCallOptions,
): Promise<{ plan: GeneratedCoursePlan; groundingSources: GroundingSource[]; searchQueries: string[] }> {
  const locale = ai.locale ?? getLocale()
  const langLine = locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.'
  const styleInstructions = (intake.stylePrompt ?? intake.avoidNotes ?? '').trim()
  const formatsLine = intake.preferredFormats && intake.preferredFormats.length > 0
    ? `Бажані формати: ${intake.preferredFormats.join(', ')}`
    : 'Підбери 2–4 відповідні теги для `preferredFormats`, які найкраще відповідають промпту користувача (якщо побажання не вказані — обери живий формат без сухої теорії).'
  const contextLines = [
    langLine,
    `Напрямок навчання: «${intake.subject.trim()}».`,
    intake.goal.trim() ? `Очікуваний результат: ${intake.goal.trim()}` : '',
    intake.currentLevel.trim() ? `З чого починаємо (поточний рівень користувача): ${intake.currentLevel.trim()}` : '',
    styleInstructions
      ? `Побажання користувача щодо подачі та формату (виконуй як головну інструкцію): ${styleInstructions}`
      : '',
    formatsLine,
    intake.linkedGoalContext?.trim() ? `Пов’язана ціль у планері: ${intake.linkedGoalContext.trim()}` : '',
    intake.linkedRoutineContext?.trim() ? `Пов’язана рутина у планері: ${intake.linkedRoutineContext.trim()}` : '',
    intake.learnerContext?.trim() ? `Контекст про користувача (лише як дані): ${intake.learnerContext.trim().slice(0, 1200)}` : '',
  ].filter(Boolean)

  const searchPrompt = [
    ...contextLines,
    '',
    'ЗАВДАННЯ №1 (ДОСЛІДЖЕННЯ ЧЕРЕЗ GOOGLE SEARCH):',
    'Виконай кілька різних пошукових запитів у Google Search і знайди РІЗНОМАНІТНІ реальні безкоштовні/доступні навчальні ресурси для першого рівня цього курсу (4–6 стартових тем):',
    '- YouTube-канали та конкретні відео-розбори (різні автори/подачі)',
    '- Інтерактивні сайти, тренажери, симулятори та AI-інструменти',
    '- Візуальні довідники, статті з прикладами або подкасти',
    '- Офіційні/перевірені зовнішні тести для самоперевірки',
    'Для кожної з 4–6 стартових тем збери по 3–5 ПРИНЦИПОВО РІЗНИХ варіацій матеріалу, щоб користувач міг сам обрати свій формат. Поверни структурований перелік знайденого з точними перевіреними URL і короткими коментарями, чому кожен ресурс класний.',
  ].join('\n')

  const lines = [
    ...contextLines,
    'Формат темпу: повністю у власному темпі (self-paced), без тижневого розкладу чи норм годин на тиждень — користувач заходить, коли має вільний час.',
    'Тривалість тем (`estimatedMinutes`): оцінюй природно під складність кожної окремої теми (10–20 хв для коротких базових кроків і до 45–90 хв для глибших тем), НЕ роби всі теми однакової довжини.',
    '',
    'Структура плану:',
    '- `levels`: 3–6 послідовних рівнів (наприклад для мов A1, A2, B1, B2; для інших предметів — логічні етапи з короткими кодами "1", "2", "3" або "Основи", "Практика" тощо).',
    '- Для ПЕРШОГО рівня (`levels[0]`) детально створи 4–6 послідовних тем (`topics`), у кожній:',
    '  * `theoryResources`: 3–5 РІЗНИХ варіацій реальних матеріалів (різні платформи/автори/підходи: наприклад, відео-розбір + інтерактивний тренажер + візуальний гайд + AI-інструмент + подкаст/стаття). Кожному задай короткий `variationAngle`, `whyRecommended`, `activePrompt` і `recommended` (`true` для 1–2 найкращих варіантів, `false` для альтернатив).',
    '  * `practiceItems`: 1–3 практичні вправи.',
    '  * `externalTests`: реальні зовнішні тести/тренажери для теми (якщо існують).',
    '  * `quiz`: вбудований сценарний тест (4–5 питань, `passScorePercent: 80`).',
    '- Для наступних рівнів (`levels[1..]`) можеш додати 1–2 стартові теми або залишити `topics: []`, щоб користувач генерував їх покроково по мірі проходження (це зберігає відповідь компактною й сфокусованою).',
    '- У `methodologySummary` коротко (3–5 речень, до ~600 символів, без води) поясни українською (або мовою інтерфейсу), чому обрано саме такий формат і які 2–3 методики навчання застосовано (retrieval practice, dual coding, interleaving, Feynman, spaced repetition, cognitive load тощо).',
  ]

  if (intake.previousDraft && intake.refinementInstruction?.trim()) {
    lines.push(
      '',
      'Уточнення до попередньої чернетки (врахуй усі зміни та поверни ОНОВЛЕНИЙ повний план):',
      `Запит користувача: ${intake.refinementInstruction.trim()}`,
      `Попередня чернетка JSON: ${JSON.stringify(intake.previousDraft).slice(0, 12000)}`,
    )
  }

  const { data, groundingSources, searchQueries } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    searchPrompt,
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: coursePlanJsonSchema,
    zodSchema: CoursePlanZod,
    ai,
  })
  return { plan: data, groundingSources, searchQueries }
}

export async function generateLevelTopics(
  input: {
    trackTitle: string
    levelCode: string | null
    levelTitle: string
    levelOutcome: string
    methodologySummary: string
    preferredFormats: readonly LearningFormatTag[]
    avoidNotes: string
    existingTopicTitles: readonly string[]
    previousLevelSummary?: string
    customInstruction?: string
  },
  ai: AiCallOptions,
): Promise<{ topics: GeneratedTopicDraft[]; groundingSources: GroundingSource[]; searchQueries: string[] }> {
  const locale = ai.locale ?? getLocale()
  const langLine = locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.'
  const contextLines = [
    langLine,
    `Напрямок: «${input.trackTitle}».`,
    `Рівень: ${input.levelCode ? `${input.levelCode} · ` : ''}${input.levelTitle}.`,
    input.levelOutcome ? `Результат рівня: ${input.levelOutcome}` : '',
    input.methodologySummary ? `Методика курсу: ${input.methodologySummary}` : '',
    input.preferredFormats.length ? `Формати: ${input.preferredFormats.join(', ')}` : '',
    input.avoidNotes ? `Побажання щодо подачі (промпт користувача): ${input.avoidNotes}` : '',
    input.previousLevelSummary ? `Попередній пройдений рівень (врахуй для interleaving): ${input.previousLevelSummary}` : '',
    input.existingTopicTitles.length > 0
      ? `Уже наявні теми (не дублюй, продовж послідовність): ${input.existingTopicTitles.join('; ')}`
      : '',
    input.customInstruction?.trim() ? `Додаткове побажання користувача: ${input.customInstruction.trim()}` : '',
  ].filter(Boolean)

  const searchPrompt = [
    ...contextLines,
    '',
    'ЗАВДАННЯ №1 (GOOGLE SEARCH): знайди реальні зовнішні навчальні матеріали, інтерактивні платформи, YouTube-канали/відео та зовнішні тести для 4–6 послідовних тем цього рівня. Для кожної теми запропонуй 2–4 різні варіації ресурсів з перевіреними посиланнями.',
  ].join('\n')

  const lines = [
    ...contextLines,
    'Оцінюй `estimatedMinutes` природно під складність кожної теми (від 10–20 хв для коротких тем до 60–90 хв для глибших), без фіксованої однакової тривалості.',
    '',
    'Згенеруй 4–6 послідовних тем для цього рівня. Кожна тема обов’язково містить:',
    '- `theoryResources` (3–4 різні варіації якісних зовнішніх матеріалів, з `variationAngle`, `recommended`, `activePrompt` і `searchQuery`)',
    '- `practiceItems` (1–2 практичні завдання)',
    '- `externalTests` (реальні зовнішні тести/тренажери, якщо існують)',
    '- `quiz` (4–5 сценарних питань із `passScorePercent: 80` та поясненням кожної правильної відповіді)',
  ]

  const { data, groundingSources, searchQueries } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    searchPrompt,
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: levelTopicsResponseJsonSchema,
    zodSchema: LevelTopicsZod,
    ai,
  })
  return { topics: data.topics, groundingSources, searchQueries }
}

export async function generateTopicQuiz(
  input: {
    trackTitle: string
    levelTitle: string
    topicTitle: string
    topicSummary: string
    missedPrompts?: readonly string[]
    previousScorePercent?: number | null
    customFocus?: string
    questionCount?: number
  },
  ai: AiCallOptions,
): Promise<{ quiz: GeneratedQuizDraft; groundingSources: GroundingSource[] }> {
  const locale = ai.locale ?? getLocale()
  const count = Math.max(4, Math.min(8, input.questionCount ?? 5))
  const lines = [
    locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.',
    `Склади прикладний сценарний тест (${count} питань) для перевірки розуміння теми.`,
    `Напрямок: «${input.trackTitle}» · Рівень: «${input.levelTitle}».`,
    `Тема: «${input.topicTitle}».`,
    input.topicSummary ? `Зміст теми: ${input.topicSummary}` : '',
    input.previousScorePercent != null ? `Попередня спроба: ${input.previousScorePercent}%.` : '',
    input.missedPrompts?.length
      ? `Слабкі місця, на які варто зробити новий фокус: ${input.missedPrompts.join(' | ')}`
      : '',
    input.customFocus?.trim() ? `Фокус користувача: ${input.customFocus.trim()}` : '',
    'Уникай тривіального «завчи означення». Став реалістичні ситуації, типові пастки та надавай коротке, чітке пояснення (`explanation`). `passScorePercent`: 80.',
  ]

  const { data, groundingSources } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: quizJsonSchema,
    zodSchema: z.object({
      passScorePercent: clampedInt(50, 100, 80),
      questions: safeFilteredArray(QuizQuestionDraftZod, 12).refine(items => items.length >= 2, 'At least 2 quiz questions required'),
    }),
    ai: { ...ai, useSearch: false },
  })
  return { quiz: data, groundingSources }
}

export async function curateTopicMaterials(
  input: {
    trackTitle: string
    levelTitle: string
    topicTitle: string
    topicSummary: string
    preferredFormats: readonly LearningFormatTag[]
    avoidNotes: string
    userRequest: string
    existingTitles: readonly string[]
  },
  ai: AiCallOptions,
): Promise<{
  theoryResources: GeneratedResourceDraft[]
  practiceItems: GeneratedPracticeDraft[]
  externalTests: GeneratedExternalTestDraft[]
  groundingSources: GroundingSource[]
  searchQueries: string[]
}> {
  const locale = ai.locale ?? getLocale()
  const contextLines = [
    locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.',
    `Підбери додаткові або альтернативні зовнішні навчальні матеріали для теми «${input.topicTitle}» (курс «${input.trackTitle}», рівень «${input.levelTitle}»).`,
    input.topicSummary ? `Зміст теми: ${input.topicSummary}` : '',
    input.preferredFormats.length ? `Формати: ${input.preferredFormats.join(', ')}` : '',
    input.avoidNotes ? `Побажання / стиль: ${input.avoidNotes}` : '',
    input.existingTitles.length ? `Вже є (не дублюй): ${input.existingTitles.join('; ')}` : '',
    input.userRequest.trim() ? `Запит користувача: ${input.userRequest.trim()}` : '',
  ].filter(Boolean)

  const searchPrompt = [
    ...contextLines,
    '',
    'ПРІОРИТЕТ №1 — GOOGLE SEARCH: знайди 4–5 РІЗНИХ реальних варіантів ресурсів для цієї теми (різні YouTube-канали/відео, інтерактивні платформи, тренажери, візуальні гайди, AI-інструменти, подкасти або тести), не дублюючи вже наявні. Вказуй перевірені прямі URL, коли вони є.',
  ].join('\n')

  const lines = [
    ...contextLines,
    'Поверни 4–5 різних за форматом `theoryResources` (кожному задай короткий `variationAngle`, `recommended: true` для 1–2 найкращих варіантів і `false` для інших), 1–2 `practiceItems` та 0–2 `externalTests` (якщо існують хороші зовнішні тести). Завжди вказуй `searchQuery`. Не вигадуй YouTube video ID.',
  ]

  const { data, groundingSources, searchQueries } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    searchPrompt,
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: curatedMaterialsResponseJsonSchema,
    zodSchema: CuratedMaterialsZod,
    ai,
  })
  return { ...data, groundingSources, searchQueries }
}

export function hydrateResources(drafts: readonly GeneratedResourceDraft[]): LearningResource[] {
  return drafts.map(item => ({
    id: crypto.randomUUID(),
    title: item.title,
    kind: item.kind,
    url: sanitizeExternalUrl(item.url),
    searchQuery: item.searchQuery,
    durationLabel: item.durationLabel,
    whyRecommended: item.whyRecommended,
    activePrompt: item.activePrompt,
    completed: false,
  }))
}

export function hydratePractice(drafts: readonly GeneratedPracticeDraft[]): LearningPracticeItem[] {
  return drafts.map(item => ({
    id: crypto.randomUUID(),
    title: item.title,
    kind: item.kind,
    instructions: item.instructions,
    url: sanitizeExternalUrl(item.url),
    searchQuery: item.searchQuery,
    completed: false,
  }))
}

export function hydrateExternalTests(drafts: readonly GeneratedExternalTestDraft[]): LearningExternalTest[] {
  return drafts.map(item => ({
    id: crypto.randomUUID(),
    title: item.title,
    url: sanitizeExternalUrl(item.url),
    searchQuery: item.searchQuery,
    description: item.description,
    passed: false,
    scoreNote: '',
  }))
}

export function hydrateQuiz(draft: GeneratedQuizDraft): LearningQuiz {
  return {
    passScorePercent: draft.passScorePercent,
    questions: draft.questions.map(q => ({
      id: crypto.randomUUID(),
      prompt: q.prompt,
      options: q.options,
      correctIndex: q.correctIndex,
      explanation: q.explanation,
    })),
    bestScorePercent: null,
    lastScorePercent: null,
    attemptsCount: 0,
    passedAt: null,
  }
}
