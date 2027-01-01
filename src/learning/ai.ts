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
import { getLocale, type Locale } from '../i18n'
import { sanitizeExternalUrl } from './model'

export interface GroundingSource {
  title: string
  url: string
}

export interface CoursePlanIntake {
  subject: string
  goal: string
  currentLevel: string
  preferredFormats: LearningFormatTag[]
  avoidNotes: string
  weeklyHours: number | null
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
}

export const LEARNING_ARCHITECT_SYSTEM_PROMPT = [
  'Ти — провідний архітектор навчальних програм і когнітивний педагог.',
  'Твоє завдання — складати практичні, живі, персоналізовані курси, теми, добірки зовнішніх ресурсів та прикладні тести на основі сучасних досліджень науки про навчання.',
  '',
  'ПРИНЦИПИ НАВЧАННЯ (застосовуй явно у кожному курсі й кожній темі):',
  '1. Жодної сухої теорії, якщо користувач не любить суху теорію (`noDryTheory`): ніяких довгих академічних лекцій чи «стін тексту». Обирай формат через приклади, YouTube-відео з живими поясненнями, інтерактивні платформи, тренажери, симулятори та конкретні життєві кейси (Concrete-before-Abstract).',
  '2. Dual Coding: поєднуй візуальні/відео пояснення з дією та самостійними нотатками.',
  '3. Cognitive Load Theory: кожна тема має бути реалістичним сфокусованим кроком на 20–50 хвилин, без перевантаження новими поняттями.',
  '4. Active Viewing / Elaborative Interrogation: для КОЖНОГО зовнішнього матеріалу додай `activePrompt` — коротке запитання або завдання «на що звернути увагу під час перегляду».',
  '5. Retrieval Practice (Testing Effect): у кожній темі створюй 4–6 прикладних сценарних тестових питань (не просте «завчи визначення», а ситуація/застосування) з чітким поясненням (`explanation`), чому правильна відповідь саме така.',
  '6. Interleaving та Scaffolding: у послідовних темах спирайся на попередні поняття та поступово підвищуй складність.',
  '7. Mastery Learning: теми і рівні йдуть строго послідовно (наприклад, для мови A1 → A2 → B1 → B2; для ПДР — від базових понять і знаків до складних перехресть та іспиту СЦ МВС).',
  '8. Feynman Teach-Back: у `methodologyTip` давай конкретну пораду, як закріпити саме цю тему (наприклад, пояснити правило вголос за 60 секунд або розібрати 3 життєвих приклади).',
  '',
  'СУВОРІ ПРАВИЛА ЩОДО ЗОВНІШНІХ ПОСИЛАНЬ (URL INTEGRITY):',
  '- Використовуй Google Search grounding, щоб знаходити реальні, якісні зовнішні ресурси (YouTube-канали, навчальні сайти, інтерактивні тренажери, офіційні тести).',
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

const optionalUrlTransform = z
  .string()
  .nullable()
  .optional()
  .transform(val => sanitizeExternalUrl(val))

const ResourceDraftZod = z.object({
  title: z.string().trim().min(1).max(300),
  kind: z.enum(LEARNING_RESOURCE_KINDS).catch('site'),
  url: optionalUrlTransform,
  searchQuery: z.string().trim().max(300).optional().default(''),
  durationLabel: z.string().trim().max(60).optional().default(''),
  whyRecommended: z.string().trim().max(500).optional().default(''),
  activePrompt: z.string().trim().max(500).optional().default(''),
})

const PracticeDraftZod = z.object({
  title: z.string().trim().min(1).max(300),
  kind: z.enum(LEARNING_PRACTICE_KINDS).catch('exercise'),
  instructions: z.string().trim().max(1200).optional().default(''),
  url: optionalUrlTransform,
  searchQuery: z.string().trim().max(300).optional().default(''),
})

const ExternalTestDraftZod = z.object({
  title: z.string().trim().min(1).max(300),
  url: optionalUrlTransform,
  searchQuery: z.string().trim().max(300).optional().default(''),
  description: z.string().trim().max(500).optional().default(''),
})

const QuizQuestionDraftZod = z.object({
  prompt: z.string().trim().min(1).max(1000),
  options: z.array(z.string().trim().min(1).max(400)).min(2).max(6),
  correctIndex: z.number().int(),
  explanation: z.string().trim().max(1000).optional().default(''),
}).transform(q => ({
  ...q,
  correctIndex: q.correctIndex >= 0 && q.correctIndex < q.options.length ? q.correctIndex : 0,
}))

const QuizDraftZod = z.object({
  passScorePercent: z.number().int().min(50).max(100).catch(80),
  questions: z.array(QuizQuestionDraftZod).max(20).optional().default([]),
}).nullable().optional().transform(q => (q && q.questions.length > 0 ? q : null))

const TopicDraftZod = z.object({
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(1500).optional().default(''),
  whyItMatters: z.string().trim().max(600).optional().default(''),
  methodologyTip: z.string().trim().max(600).optional().default(''),
  estimatedMinutes: z.number().int().min(5).max(480).catch(40),
  theoryResources: z.array(ResourceDraftZod).max(20).optional().default([]),
  practiceItems: z.array(PracticeDraftZod).max(20).optional().default([]),
  externalTests: z.array(ExternalTestDraftZod).max(10).optional().default([]),
  quiz: QuizDraftZod,
})

const LevelDraftZod = z.object({
  code: z.string().trim().max(32).nullable().optional().transform(v => (v && v.length > 0 ? v : null)),
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(1200).optional().default(''),
  outcome: z.string().trim().max(800).optional().default(''),
  estimatedHours: z.number().finite().positive().max(10000).nullable().optional().transform(v => v ?? null),
  topics: z.array(TopicDraftZod).max(20).optional().default([]),
})

const CoursePlanZod = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(2000).optional().default(''),
  methodologySummary: z.string().trim().max(1200).optional().default(''),
  preferredFormats: z.array(z.enum(LEARNING_FORMAT_TAGS)).max(8).optional().default([]),
  levels: z.array(LevelDraftZod).min(1).max(12),
})

const LevelTopicsZod = z.object({
  topics: z.array(TopicDraftZod).min(1).max(12),
})

const CuratedMaterialsZod = z.object({
  theoryResources: z.array(ResourceDraftZod).max(10).optional().default([]),
  practiceItems: z.array(PracticeDraftZod).max(10).optional().default([]),
  externalTests: z.array(ExternalTestDraftZod).max(6).optional().default([]),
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

function isBadRequestError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const errObj = error as { code?: unknown; status?: unknown; message?: unknown; cause?: unknown }
  const code = errObj.code ?? errObj.status
  if (code === 400 || code === '400' || code === 'INVALID_ARGUMENT') return true
  const msg = typeof errObj.message === 'string' ? errObj.message : ''
  return /\b400\b|INVALID_ARGUMENT|not supported|unsupported|cannot be combined|tool.*json|response.*mime/i.test(msg)
}

export async function callGroundedJson<T>(options: {
  prompt: string
  systemInstruction: string
  responseJsonSchema: Schema
  zodSchema: z.ZodType<T>
  ai: AiCallOptions
}): Promise<{ data: T; groundingSources: GroundingSource[] }> {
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

  let response: GenerateContentResponse | null = null
  let groundingSources: GroundingSource[] = []

  if (useSearch) {
    try {
      response = await callGeminiWithRetry(
        {
          model,
          contents: [{ role: 'user', parts: [{ text: options.prompt }] }],
          config: {
            systemInstruction: options.systemInstruction,
            tools: [{ googleSearch: {} }],
            responseMimeType: 'application/json',
            responseJsonSchema: options.responseJsonSchema,
          },
        },
        options.ai.apiKey,
        commonOpts,
      )
      groundingSources = extractGroundingSources(response)
    } catch (combinedErr) {
      options.ai.signal?.throwIfAborted()
      if (!isBadRequestError(combinedErr)) {
        // Fallback cleanly to non-search structured call only on upstream/unsupported tool errors
        const errName = combinedErr instanceof Error && 'code' in combinedErr
          ? String((combinedErr as { code: unknown }).code)
          : ''
        if (['offline', 'missing_key', 'unauthorized', 'rate_limited', 'cancelled', 'timeout'].includes(errName)) {
          throw combinedErr
        }
      }
      // 2-step fallback: Step 1 Google Search research, Step 2 strict JSON formatting
      try {
        const researchResp = await callGeminiWithRetry(
          {
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: [
                      options.prompt,
                      '',
                      'Спочатку проведи дослідження через Google Search і збери конкретні реальні зовнішні посилання (YouTube-канали/курси, навчальні сайти, інтерактивні платформи, зовнішні тести) з коротким описом.',
                    ].join('\n'),
                  },
                ],
              },
            ],
            config: {
              systemInstruction: options.systemInstruction,
              tools: [{ googleSearch: {} }],
            },
          },
          options.ai.apiKey,
          commonOpts,
        )
        groundingSources = extractGroundingSources(researchResp)
        const researchText = (researchResp.text ?? '').trim()
        const sourcesBlock = groundingSources.length > 0
          ? groundingSources.map(s => `- ${s.title}: ${s.url}`).join('\n')
          : '(немає додаткових URL)'

        response = await callGeminiWithRetry(
          {
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: [
                      options.prompt,
                      '',
                      'Ось результати перевіреного пошуку. Використовуй ці реальні посилання й НЕ вигадуй неіснуючих YouTube watch?v= ID:',
                      researchText.slice(0, 14_000),
                      '',
                      'Підтверджені джерела:',
                      sourcesBlock,
                    ].join('\n'),
                  },
                ],
              },
            ],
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
      } catch (twoStepErr) {
        options.ai.signal?.throwIfAborted()
        const errName = twoStepErr instanceof Error && 'code' in twoStepErr
          ? String((twoStepErr as { code: unknown }).code)
          : ''
        if (['offline', 'missing_key', 'unauthorized', 'rate_limited', 'cancelled', 'timeout'].includes(errName)) {
          throw twoStepErr
        }
        response = null
      }
    }
  }

  if (!response) {
    response = await callGeminiWithRetry(
      {
        model,
        contents: [{ role: 'user', parts: [{ text: options.prompt }] }],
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
  }

  const parsedRaw = parseJsonResponseText(response.text)
  const validated = options.zodSchema.parse(parsedRaw)
  return { data: validated, groundingSources }
}

export async function generateCoursePlan(
  intake: CoursePlanIntake,
  ai: AiCallOptions,
): Promise<{ plan: GeneratedCoursePlan; groundingSources: GroundingSource[] }> {
  const locale = ai.locale ?? getLocale()
  const langLine = locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.'
  const lines = [
    langLine,
    `Склади структурований курс навчання для напрямку: «${intake.subject.trim()}».`,
    intake.goal.trim() ? `Ціль користувача: ${intake.goal.trim()}` : '',
    intake.currentLevel.trim() ? `Поточний рівень: ${intake.currentLevel.trim()}` : '',
    intake.preferredFormats.length > 0
      ? `Бажані формати: ${intake.preferredFormats.join(', ')}`
      : 'Бажані формати: підбери оптимальний живий формат (без сухої теорії).',
    intake.avoidNotes.trim() ? `Особливості / чого уникати: ${intake.avoidNotes.trim()}` : '',
    intake.weeklyHours ? `Доступний час на тиждень: приблизно ${intake.weeklyHours} год.` : '',
    intake.learnerContext?.trim() ? `Контекст про користувача (лише як дані): ${intake.learnerContext.trim().slice(0, 1200)}` : '',
    '',
    'Структура плану:',
    '- `levels`: 3–6 послідовних рівнів (наприклад для мов A1, A2, B1, B2; для інших предметів — логічні етапи з короткими кодами "1", "2", "3" або "Основи", "Практика" тощо).',
    '- Для ПЕРШОГО рівня (`levels[0]`) детально створи 4–6 послідовних тем (`topics`), у кожній: зовнішні `theoryResources` (1–3 матеріали з `activePrompt`), `practiceItems` (1–3 вправи), `externalTests` (якщо існують зовнішні тести/тренажери для теми), і вбудований сценарний `quiz` (4–5 питань, `passScorePercent: 80`).',
    '- Для наступних рівнів (`levels[1..]`) можеш додати 1–2 стартові теми або залишити `topics: []`, щоб користувач генерував їх покроково по мірі проходження (це зберігає відповідь компактною й сфокусованою).',
    '- У `methodologySummary` поясни українською (або мовою інтерфейсу), чому обрано саме такий формат і які методики навчання застосовано (retrieval practice, dual coding, interleaving, Feynman, spaced repetition, cognitive load тощо).',
  ]

  if (intake.previousDraft && intake.refinementInstruction?.trim()) {
    lines.push(
      '',
      'Уточнення до попередньої чернетки (врахуй усі зміни та поверни ОНОВЛЕНИЙ повний план):',
      `Запит користувача: ${intake.refinementInstruction.trim()}`,
      `Попередня чернетка JSON: ${JSON.stringify(intake.previousDraft).slice(0, 12000)}`,
    )
  }

  const { data, groundingSources } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: coursePlanJsonSchema,
    zodSchema: CoursePlanZod,
    ai,
  })
  return { plan: data, groundingSources }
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
): Promise<{ topics: GeneratedTopicDraft[]; groundingSources: GroundingSource[] }> {
  const locale = ai.locale ?? getLocale()
  const langLine = locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.'
  const lines = [
    langLine,
    `Напрямок: «${input.trackTitle}».`,
    `Рівень: ${input.levelCode ? `${input.levelCode} · ` : ''}${input.levelTitle}.`,
    input.levelOutcome ? `Результат рівня: ${input.levelOutcome}` : '',
    input.methodologySummary ? `Методика курсу: ${input.methodologySummary}` : '',
    input.preferredFormats.length ? `Формати: ${input.preferredFormats.join(', ')}` : '',
    input.avoidNotes ? `Побажання / уникати: ${input.avoidNotes}` : '',
    input.previousLevelSummary ? `Попередній пройдений рівень (врахуй для interleaving): ${input.previousLevelSummary}` : '',
    input.existingTopicTitles.length > 0
      ? `Уже наявні теми (не дублюй, продовж послідовність): ${input.existingTopicTitles.join('; ')}`
      : '',
    input.customInstruction?.trim() ? `Додаткове побажання користувача: ${input.customInstruction.trim()}` : '',
    '',
    'Згенеруй 4–6 послідовних тем для цього рівня. Кожна тема обов’язково містить:',
    '- `theoryResources` (1–3 якісні зовнішні матеріали, переважно YouTube/інтерактивні платформи, з `activePrompt`)',
    '- `practiceItems` (1–2 практичні завдання)',
    '- `externalTests` (реальні зовнішні тести/тренажери, якщо існують)',
    '- `quiz` (4–5 сценарних питань із `passScorePercent: 80` та поясненням кожної правильної відповіді)',
  ]

  const { data, groundingSources } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: levelTopicsResponseJsonSchema,
    zodSchema: LevelTopicsZod,
    ai,
  })
  return { topics: data.topics, groundingSources }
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
      passScorePercent: z.number().int().min(50).max(100).catch(80),
      questions: z.array(QuizQuestionDraftZod).min(2).max(12),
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
}> {
  const locale = ai.locale ?? getLocale()
  const lines = [
    locale === 'uk' ? 'Мова результату: українська.' : 'Output language: English.',
    `Підбери додаткові або альтернативні зовнішні навчальні матеріали для теми «${input.topicTitle}» (курс «${input.trackTitle}», рівень «${input.levelTitle}»).`,
    input.topicSummary ? `Зміст теми: ${input.topicSummary}` : '',
    input.preferredFormats.length ? `Формати: ${input.preferredFormats.join(', ')}` : '',
    input.avoidNotes ? `Чого уникати: ${input.avoidNotes}` : '',
    input.existingTitles.length ? `Вже є (не дублюй): ${input.existingTitles.join('; ')}` : '',
    `Запит користувача: ${input.userRequest.trim()}`,
    'Поверни 2–3 зовнішні `theoryResources`, 1–2 `practiceItems` та 0–2 `externalTests` (якщо існують хороші зовнішні тести). Завжди вказуй `searchQuery`. Не вигадуй YouTube video ID.',
  ]

  const { data, groundingSources } = await callGroundedJson({
    prompt: lines.filter(Boolean).join('\n'),
    systemInstruction: LEARNING_ARCHITECT_SYSTEM_PROMPT,
    responseJsonSchema: curatedMaterialsResponseJsonSchema,
    zodSchema: CuratedMaterialsZod,
    ai,
  })
  return { ...data, groundingSources }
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
