import test from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateContentResponse } from '@google/genai'
import { callGroundedJson, generateCoursePlan, generateTopicQuiz } from './ai'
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
      weeklyHours: 4,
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
