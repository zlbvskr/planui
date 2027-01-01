import test from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateContentResponse } from '@google/genai'
import {
  callGroundedJson,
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

function mockResponse(text: string, groundingUrls: Array<{ title: string; uri: string }> = []): GenerateContentResponse {
  return {
    text,
    candidates: [
      {
        content: { role: 'model', parts: [{ text }] },
        groundingMetadata: groundingUrls.length
          ? { groundingChunks: groundingUrls.map(web => ({ web })) }
          : undefined,
      },
    ],
  } as unknown as GenerateContentResponse
}

test('callGroundedJson falls back to 2-step search + JSON when combined call returns 400', async () => {
  const calls: Array<{ hasSearch: boolean; hasSchema: boolean }> = []
  const transport = async (params: { config?: { tools?: unknown[]; responseJsonSchema?: unknown } }) => {
    const hasSearch = Boolean(params.config?.tools?.length)
    const hasSchema = Boolean(params.config?.responseJsonSchema)
    calls.push({ hasSearch, hasSchema })
    if (hasSearch && hasSchema) {
      const err = Object.assign(new Error('INVALID_ARGUMENT: tools cannot be combined with response_mime_type'), { status: 400 })
      throw err
    }
    if (hasSearch && !hasSchema) {
      return mockResponse('Found https://green-way.com.ua/uk/test-pdd', [
        { title: 'Green Way', uri: 'https://green-way.com.ua/uk/test-pdd' },
      ])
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
      generateContent: transport as never,
    },
  })

  assert.deepEqual(calls, [
    { hasSearch: true, hasSchema: true },
    { hasSearch: true, hasSchema: false },
    { hasSearch: false, hasSchema: true },
  ])
  assert.equal(res.data.url, 'https://green-way.com.ua/uk/test-pdd')
  assert.equal(res.groundingSources.length, 1)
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
      generateContent: (async (params: { contents: Array<{ parts: Array<{ text?: string }> }> }) => {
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
      generateContent: (async (params: { contents: Array<{ parts: Array<{ text?: string }> }> }) => {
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
