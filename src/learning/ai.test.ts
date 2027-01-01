import test from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateContentResponse } from '@google/genai'
import {
  callGroundedJson,
  curateTopicMaterials,
  formatLearningAiError,
  generateCoursePlan,
  generateLevelTopics,
  generateTopicQuiz,
  hydrateExternalTests,
  hydratePractice,
  hydrateQuiz,
  hydrateResources,
} from './ai'
import { LearningProfileSchema, LearningTopicSchema } from '../domain/schemas'
import { z } from 'zod'
import { Type } from '@google/genai'

function mockResponse(
  text: string,
  groundingUrls: Array<{ title: string; uri: string }> = [],
  webSearchQueries: string[] = [],
): GenerateContentResponse {
  const hasGrounding = groundingUrls.length > 0 || webSearchQueries.length > 0
  return {
    text,
    candidates: [
      {
        content: { role: 'model', parts: [{ text }] },
        groundingMetadata: hasGrounding
          ? {
              ...(groundingUrls.length ? { groundingChunks: groundingUrls.map(web => ({ web })) } : {}),
              ...(webSearchQueries.length ? { webSearchQueries } : {}),
            }
          : undefined,
      },
    ],
  } as unknown as GenerateContentResponse
}

test('callGroundedJson uses Search-First 2-step pipeline and returns verified sources and searchQueries', async () => {
  const calls: Array<{ hasSearch: boolean; hasSchema: boolean }> = []
  const stages: string[] = []
  const transport = async (params: { config?: { tools?: unknown[]; responseJsonSchema?: unknown } }) => {
    const hasSearch = Boolean(params.config?.tools?.length)
    const hasSchema = Boolean(params.config?.responseJsonSchema)
    calls.push({ hasSearch, hasSchema })
    if (hasSearch && !hasSchema) {
      return mockResponse(
        'Found https://green-way.com.ua/uk/test-pdd',
        [{ title: 'Green Way', uri: 'https://green-way.com.ua/uk/test-pdd' }],
        ['ПДР України тести онлайн', 'Green Way ПДР'],
      )
    }
    return mockResponse(JSON.stringify({ url: 'https://green-way.com.ua/uk/test-pdd' }))
  }

  const res = await callGroundedJson({
    prompt: 'Find PDR tests',
    systemInstruction: 'sys',
    responseJsonSchema: { type: Type.OBJECT, properties: { url: { type: Type.STRING } } },
    zodSchema: z.object({ url: z.string() }),
    ai: {
      apiKey: 'test-key',
      isOnline: () => true,
      onStage: stage => stages.push(stage),
      generateContent: transport as never,
    },
  })

  assert.deepEqual(calls, [
    { hasSearch: true, hasSchema: false },
    { hasSearch: false, hasSchema: true },
  ])
  assert.deepEqual(stages, ['searching', 'structuring'])
  assert.equal(res.data.url, 'https://green-way.com.ua/uk/test-pdd')
  assert.equal(res.groundingSources.length, 1)
  assert.deepEqual(res.searchQueries, ['ПДР України тести онлайн', 'Green Way ПДР'])
})

test('callGroundedJson still completes Pass 2 structuring when Pass 1 Google Search returns 400', async () => {
  const calls: Array<{ hasSearch: boolean; hasSchema: boolean }> = []
  const transport = async (params: { config?: { tools?: unknown[]; responseJsonSchema?: unknown } }) => {
    const hasSearch = Boolean(params.config?.tools?.length)
    const hasSchema = Boolean(params.config?.responseJsonSchema)
    calls.push({ hasSearch, hasSchema })
    if (hasSearch) {
      throw Object.assign(new Error('INVALID_ARGUMENT: search unavailable'), { status: 400 })
    }
    return mockResponse(JSON.stringify({ url: 'https://test-english.com' }))
  }

  const res = await callGroundedJson({
    prompt: 'Find English resources',
    systemInstruction: 'sys',
    responseJsonSchema: { type: Type.OBJECT, properties: { url: { type: Type.STRING } } },
    zodSchema: z.object({ url: z.string() }),
    ai: {
      apiKey: 'test-key',
      isOnline: () => true,
      generateContent: transport as never,
    },
  })

  assert.deepEqual(calls, [
    { hasSearch: true, hasSchema: false },
    { hasSearch: false, hasSchema: true },
  ])
  assert.equal(res.data.url, 'https://test-english.com')
  assert.deepEqual(res.searchQueries, [])
})

test('generateCoursePlan sanitizes invalid URLs while preserving searchQuery and clamps quiz answer index', async () => {
  const payload = {
    title: 'Англійська без сухої теорії',
    description: 'Практичний план',
    methodologySummary: 'Dual Coding + Retrieval Practice',
    preferredFormats: ['noDryTheory', 'video'],
    levels: [
      {
        code: 'A1',
        title: 'Стартовий A1',
        summary: 'База',
        outcome: 'Говорити у подорожах',
        estimatedHours: 20,
        topics: [
          {
            title: 'Кафе та числа',
            summary: 'Ввічливі замовлення',
            whyItMatters: 'Реальні подорожі',
            methodologyTip: 'Озвуч вголос',
            estimatedMinutes: 30,
            theoryResources: [
              {
                title: 'Cafe dialogue video',
                kind: 'youtube',
                url: 'javascript:alert(1)',
                searchQuery: 'ordering coffee English A1',
                durationLabel: '10 хв',
                whyRecommended: 'Жива мова',
                activePrompt: 'Запиши 3 фрази',
              },
            ],
            practiceItems: [
              {
                title: 'Рольова гра',
                kind: 'exercise',
                instructions: 'Озвуч замовлення',
                url: null,
                searchQuery: '',
              },
            ],
            externalTests: [
              {
                title: 'British Council',
                url: 'https://learnenglish.britishcouncil.org',
                searchQuery: 'british council a1',
                description: 'Тест',
              },
            ],
            quiz: {
              passScorePercent: 80,
              questions: [
                {
                  prompt: 'Як замовити каву?',
                  options: ['I would like coffee', 'Give coffee'],
                  correctIndex: 9,
                  explanation: 'Ввічливо',
                },
              ],
            },
          },
        ],
      },
    ],
  }

  const { plan } = await generateCoursePlan(
    {
      subject: 'Англійська',
      goal: 'Подорожі',
      currentLevel: 'A1',
      preferredFormats: ['noDryTheory', 'video'],
      avoidNotes: 'Без сухої теорії',
      sessionMinutes: 35,
    },
    {
      apiKey: 'test-key',
      isOnline: () => true,
      generateContent: (async () => mockResponse(JSON.stringify(payload))) as never,
    },
  )

  assert.equal(plan.levels[0]!.topics[0]!.theoryResources[0]!.url, null)
  assert.equal(plan.levels[0]!.topics[0]!.theoryResources[0]!.searchQuery, 'ordering coffee English A1')
  assert.equal(plan.levels[0]!.topics[0]!.quiz!.questions[0]!.correctIndex, 0)
  assert.equal(plan.levels[0]!.topics[0]!.externalTests[0]!.url, 'https://learnenglish.britishcouncil.org/')
})

test('generateTopicQuiz passes missed prompts into prompt context', async () => {
  let capturedPrompt = ''
  const { quiz } = await generateTopicQuiz(
    {
      trackTitle: 'ПДР',
      levelTitle: 'Знаки',
      topicTitle: 'Пріоритет',
      topicSummary: 'Головна дорога',
      missedPrompts: ['Хто їде першим на рівнозначному?'],
      previousScorePercent: 50,
    },
    {
      apiKey: 'test-key',
      isOnline: () => true,
      generateContent: (async (params: { contents: Array<{ parts: Array<{ text?: string }> }> }) => {
        capturedPrompt = params.contents[0]?.parts[0]?.text ?? ''
        return mockResponse(JSON.stringify({
          passScorePercent: 80,
          questions: [
            { prompt: 'Q1', options: ['A', 'B'], correctIndex: 0, explanation: 'Exp 1' },
            { prompt: 'Q2', options: ['A', 'B'], correctIndex: 1, explanation: 'Exp 2' },
          ],
        }))
      }) as never,
    },
  )

  assert.match(capturedPrompt, /Хто їде першим на рівнозначному\?/)
  assert.equal(quiz.questions.length, 2)
})

test('generateCoursePlan clamps oversized strings, null optionals, unknown formats, and out-of-range minutes', async () => {
  const longMethodology = `Методика навчання. ${'Це детальне пояснення вибору підходу. '.repeat(140)}`
  const longDescription = 'Опис курсу без зайвої води. '.repeat(100)
  const longWhy = 'Чому це важливо на практиці. '.repeat(40)
  const longActivePrompt = 'Зверни увагу на ключові деталі прикладу. '.repeat(30)
  assert.ok(longMethodology.length > 4000)

  const payload = {
    title: 'ПДР без зубріння',
    description: longDescription,
    methodologySummary: longMethodology,
    preferredFormats: ['video', 'unknownFormat', 'video', 'interactive'],
    levels: [
      {
        code: '1',
        title: 'Дорожні знаки',
        summary: null,
        outcome: 'Читаю знаки автоматично',
        estimatedHours: -5,
        topics: [
          {
            title: 'Пріоритети',
            summary: null,
            whyItMatters: longWhy,
            methodologyTip: null,
            estimatedMinutes: 9999,
            theoryResources: [
              {
                title: 'Огляд знаків',
                kind: 'youtube',
                url: null,
                searchQuery: 'знаки пріоритету',
                durationLabel: null,
                whyRecommended: null,
                activePrompt: longActivePrompt,
              },
            ],
            practiceItems: [
              {
                title: 'Розбір перехрестя',
                kind: 'exercise',
                instructions: null,
                url: null,
                searchQuery: null,
              },
            ],
            externalTests: [
              {
                title: 'Green Way',
                url: 'https://green-way.com.ua/uk/test-pdd',
                searchQuery: null,
                description: null,
              },
            ],
            quiz: {
              passScorePercent: 10,
              questions: [
                {
                  prompt: 'Хто має перевагу?',
                  options: ['Водій на головній', 'Водій праворуч'],
                  correctIndex: 0,
                  explanation: null,
                },
              ],
            },
          },
        ],
      },
    ],
  }

  const { plan } = await generateCoursePlan(
    {
      subject: 'ПДР України',
      goal: '',
      currentLevel: 'З нуля',
      preferredFormats: ['video', 'interactive'],
      avoidNotes: '',
      sessionMinutes: 20,
    },
    {
      apiKey: 'test-key',
      locale: 'uk',
      isOnline: () => true,
      generateContent: (async () => mockResponse(JSON.stringify(payload))) as never,
    },
  )

  assert.ok(plan.description.length <= 2000)
  assert.ok(plan.methodologySummary.length > 0 && plan.methodologySummary.length <= 3000)
  assert.deepEqual(plan.preferredFormats, ['video', 'interactive'])
  assert.equal(plan.levels[0]!.estimatedHours, null)

  const profileParsed = LearningProfileSchema.parse({
    goal: '',
    currentLevel: 'З нуля',
    preferredFormats: plan.preferredFormats,
    avoidNotes: '',
    weeklyHours: null,
    sessionMinutes: 20,
    methodologySummary: plan.methodologySummary,
  })
  assert.equal(profileParsed.sessionMinutes, 20)

  const topicDraft = plan.levels[0]!.topics[0]!
  assert.equal(topicDraft.summary, '')
  assert.equal(topicDraft.methodologyTip, '')
  assert.ok(topicDraft.whyItMatters.length <= 600)
  assert.equal(topicDraft.estimatedMinutes, 480)
  assert.ok(topicDraft.theoryResources[0]!.activePrompt.length <= 500)
  assert.equal(topicDraft.practiceItems[0]!.instructions, '')
  assert.equal(topicDraft.externalTests[0]!.description, '')
  assert.equal(topicDraft.quiz!.passScorePercent, 50)
  assert.equal(topicDraft.quiz!.questions[0]!.explanation, '')

  const nowIso = '2026-12-01T10:00:00.000000000Z'
  const topicParsed = LearningTopicSchema.parse({
    id: crypto.randomUUID(),
    createdAt: nowIso,
    updatedAt: nowIso,
    schemaVersion: 1,
    trackId: crypto.randomUUID(),
    levelId: crypto.randomUUID(),
    order: 0,
    title: topicDraft.title,
    summary: topicDraft.summary,
    whyItMatters: topicDraft.whyItMatters,
    methodologyTip: topicDraft.methodologyTip,
    estimatedMinutes: topicDraft.estimatedMinutes,
    theoryResources: hydrateResources(topicDraft.theoryResources),
    practiceItems: hydratePractice(topicDraft.practiceItems),
    externalTests: hydrateExternalTests(topicDraft.externalTests),
    quiz: topicDraft.quiz ? hydrateQuiz(topicDraft.quiz) : null,
    notes: '',
    completedAt: null,
    reviewStage: 0,
    nextReviewAt: null,
    lastReviewedAt: null,
  })
  assert.equal(topicParsed.title, 'Пріоритети')
})

test('callGroundedJson and formatLearningAiError return friendly localized messages instead of raw Zod JSON', async () => {
  await assert.rejects(
    () => callGroundedJson({
      prompt: 'Build plan',
      systemInstruction: 'sys',
      responseJsonSchema: { type: Type.OBJECT, properties: { levels: { type: Type.ARRAY } } },
      zodSchema: z.object({ levels: z.array(z.string()).min(1) }),
      ai: {
        apiKey: 'test-key',
        locale: 'uk',
        useSearch: false,
        isOnline: () => true,
        generateContent: (async () => mockResponse(JSON.stringify({ levels: [] }))) as never,
      },
    }),
    (err: unknown) => {
      assert.ok(err instanceof Error)
      assert.ok(!err.message.startsWith('['))
      assert.match(err.message, /ШІ повернув неповну або некоректну відповідь/)
      return true
    },
  )

  const zodFailure = z.object({ methodologySummary: z.string().max(10) }).safeParse({ methodologySummary: '0123456789abcdef' })
  assert.equal(zodFailure.success, false)
  const formatted = formatLearningAiError(zodFailure.error, 'uk')
  assert.ok(!formatted.startsWith('['))
  assert.match(formatted, /ШІ повернув неповну або некоректну відповідь/)
})

test('generateCoursePlan and generateLevelTopics prompts are prompt-first with natural variable topic lengths', async () => {
  let coursePrompt = ''
  let levelPrompt = ''

  await generateCoursePlan(
    {
      subject: 'TypeScript',
      goal: 'Впевнено типізувати React',
      currentLevel: 'Пишу на JS 2 роки, TS знаю поверхнево',
      stylePrompt: 'Без води, більше практичних прикладів з React hooks та YouTube-розборів',
      linkedGoalContext: 'Стати Senior Frontend (дедлайн: 2027-06-01)',
      linkedRoutineContext: 'Навчання TypeScript (щодня)',
    },
    {
      apiKey: 'test-key',
      locale: 'uk',
      isOnline: () => true,
      generateContent: (async (params: { config?: { responseJsonSchema?: unknown }; contents: Array<{ parts: Array<{ text?: string }> }> }) => {
        if (!params.config?.responseJsonSchema) {
          return mockResponse('Research results', [{ title: 'TS Handbook', uri: 'https://www.typescriptlang.org/docs/' }], ['TypeScript React hooks tutorial'])
        }
        coursePrompt = params.contents[0]?.parts[0]?.text ?? ''
        return mockResponse(JSON.stringify({
          title: 'TypeScript для React',
          description: 'Короткий практичний план',
          methodologySummary: 'Practice First',
          preferredFormats: ['practiceFirst'],
          levels: [{ code: '1', title: 'Основи типів', summary: '', outcome: '', estimatedHours: null, topics: [] }],
        }))
      }) as never,
    },
  )

  assert.match(coursePrompt, /self-paced/)
  assert.match(coursePrompt, /Пишу на JS 2 роки, TS знаю поверхнево/)
  assert.match(coursePrompt, /Без води, більше практичних прикладів з React hooks/)
  assert.match(coursePrompt, /Стати Senior Frontend/)
  assert.match(coursePrompt, /Навчання TypeScript/)
  assert.match(coursePrompt, /НЕ роби всі теми однакової довжини/)
  assert.match(coursePrompt, /3–5 РІЗНИХ варіацій/)
  assert.doesNotMatch(coursePrompt, /Доступний час на тиждень/)

  await generateLevelTopics(
    {
      trackTitle: 'TypeScript',
      levelCode: '1',
      levelTitle: 'Основи типів',
      levelOutcome: 'Писати суворі інтерфейси',
      methodologySummary: 'Practice First',
      preferredFormats: ['practiceFirst'],
      avoidNotes: 'Більше прикладів коду',
      existingTopicTitles: [],
    },
    {
      apiKey: 'test-key',
      locale: 'uk',
      isOnline: () => true,
      generateContent: (async (params: { config?: { responseJsonSchema?: unknown }; contents: Array<{ parts: Array<{ text?: string }> }> }) => {
        if (!params.config?.responseJsonSchema) {
          return mockResponse('Level research', [], ['TypeScript generics interactive'])
        }
        levelPrompt = params.contents[0]?.parts[0]?.text ?? ''
        return mockResponse(JSON.stringify({
          topics: [{ title: 'Generics', summary: '', whyItMatters: '', methodologyTip: '', estimatedMinutes: 60 }],
        }))
      }) as never,
    },
  )

  assert.match(levelPrompt, /без фіксованої однакової тривалості/)
  assert.doesNotMatch(levelPrompt, /Доступний час на тиждень/)
})

test('generateCoursePlan and curateTopicMaterials report stages and preserve recommended and variationAngle', async () => {
  const stages: string[] = []
  const courseRes = await generateCoursePlan(
    {
      subject: 'English',
      goal: 'Speak fluently',
      currentLevel: 'A1',
      stylePrompt: 'Videos and interactive tools',
    },
    {
      apiKey: 'test-key',
      locale: 'uk',
      isOnline: () => true,
      onStage: stage => stages.push(stage),
      generateContent: (async (params: { config?: { tools?: unknown[]; responseJsonSchema?: unknown } }) => {
        if (params.config?.tools?.length) {
          return mockResponse(
            'Found Test-English and BBC Learning English',
            [{ title: 'Test-English', uri: 'https://test-english.com' }],
            ['present simple interactive A1'],
          )
        }
        return mockResponse(JSON.stringify({
          title: 'English A1–B2',
          description: 'Live English',
          methodologySummary: 'Dual Coding',
          preferredFormats: ['video', 'interactive'],
          levels: [{
            code: 'A1',
            title: 'Foundation',
            summary: '',
            outcome: 'Simple conversations',
            estimatedHours: 12,
            topics: [{
              title: 'Present Simple vs Continuous',
              summary: 'Core sentence frame',
              whyItMatters: 'Daily speech',
              methodologyTip: 'Say 3 examples aloud',
              estimatedMinutes: 25,
              theoryResources: [
                {
                  title: 'Test-English A1',
                  kind: 'interactive',
                  url: 'https://test-english.com',
                  searchQuery: 'test-english present simple vs continuous',
                  durationLabel: '12 хв',
                  whyRecommended: 'Visual charts + drills',
                  activePrompt: 'Note stative verbs',
                  recommended: true,
                  variationAngle: 'Інтерактивний тренажер',
                },
                {
                  title: 'BBC 6 Minute Grammar',
                  kind: 'podcast',
                  url: null,
                  searchQuery: 'BBC 6 minute grammar present simple',
                  durationLabel: '6 хв',
                  whyRecommended: 'Audio examples',
                  activePrompt: 'Listen for contractions',
                  recommended: false,
                  variationAngle: 'Аудіо-розбір',
                },
              ],
              practiceItems: [],
              externalTests: [],
              quiz: null,
            }],
          }],
        }))
      }) as never,
    },
  )

  assert.deepEqual(stages, ['searching', 'structuring'])
  assert.deepEqual(courseRes.searchQueries, ['present simple interactive A1'])
  const resources = courseRes.plan.levels[0]!.topics[0]!.theoryResources
  assert.equal(resources[0]!.recommended, true)
  assert.equal(resources[0]!.variationAngle, 'Інтерактивний тренажер')
  assert.equal(resources[1]!.recommended, false)
  assert.equal(resources[1]!.variationAngle, 'Аудіо-розбір')

  const curated = await curateTopicMaterials(
    {
      trackTitle: 'English',
      levelTitle: 'Foundation',
      topicTitle: 'Present Simple',
      topicSummary: 'Core tense',
      preferredFormats: ['video'],
      avoidNotes: '',
      userRequest: 'Більше альтернатив',
      existingTitles: ['Test-English A1'],
    },
    {
      apiKey: 'test-key',
      locale: 'uk',
      isOnline: () => true,
      generateContent: (async (params: { config?: { tools?: unknown[] } }) => {
        if (params.config?.tools?.length) {
          return mockResponse('Found YouTube channels', [], ['english with lucy present simple'])
        }
        return mockResponse(JSON.stringify({
          theoryResources: [{
            title: 'English with Lucy',
            kind: 'youtube',
            url: null,
            searchQuery: 'English with Lucy present simple',
            durationLabel: '14 хв',
            whyRecommended: 'Clear British speaker',
            activePrompt: 'Repeat 3 phrases',
            recommended: true,
            variationAngle: 'Відео-розбір',
          }],
          practiceItems: [],
          externalTests: [],
        }))
      }) as never,
    },
  )

  assert.deepEqual(curated.searchQueries, ['english with lucy present simple'])
  assert.equal(curated.theoryResources[0]!.variationAngle, 'Відео-розбір')
  assert.equal(curated.theoryResources[0]!.recommended, true)
})
