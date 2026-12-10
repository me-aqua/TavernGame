/**
 * 真 provider 的调用（CONTRACT §4.5）：浏览器直连，走 Vercel AI SDK。
 *
 * 一个节点一次请求（阶段 1 不做多步工具循环），`POST ${baseUrl}/chat/completions`、
 * `stream: true`、`Authorization: Bearer <key>`。Key 从 preset 里来，只住本机 localStorage，
 * 不进卡、不进日志、不进错误正文（错误正文只有中文，上游原文进 `detail.upstream`）。
 *
 * ⚠️ 这个模块是**按需加载**的（引擎里 `await import('./provider')`）：用不到真 provider 的玩家
 * 不必为 AI SDK 付首屏体积。240 秒 deadline 因此**不在这里起** —— 它在 `core/deadline.ts` 里，
 * 由引擎在 import 之前就起好再传进来（详见那个文件的注释）。
 */
import { createOpenAI } from '@ai-sdk/openai'
import { extractReasoningMiddleware, generateText, jsonSchema, streamText, tool, wrapLanguageModel } from 'ai'
import { t } from '../i18n'
import { PROVIDER_TIMEOUT_MS, type Deadline } from './deadline'
import { AppError } from './errors'
import { toolDefinitionsOf } from './tool-definitions'
import type { Preset, ProviderReply, ProviderToolCall, Reasoning, TimeMode, TokenUsage } from './types'

/**
 * 工具的参数形状交给模型看；名字与键名一律 ASCII（中文只在 locales/ 里）。
 * `advance_time.unit` 的枚举按这张卡的时间模式收窄（`toolDefinitionsOf(mode)`），
 * 模型不会看到这个模式不认的单位。
 */
function toolSetOf(names: string[], timeMode: TimeMode) {
  const definitions = toolDefinitionsOf(timeMode)
  const entries = names.map((name) => {
    const definition = definitions[name as keyof typeof definitions]
    return [
      name,
      tool({ description: definition.description, inputSchema: jsonSchema(definition.inputSchema) }),
    ] as const
  })
  return Object.fromEntries(entries)
}

/** 上游报文的可读文本（进 `detail`，给调试面板看；绝不当正文） */
function upstreamTextOf(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}

function usageOf(
  raw: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined,
): TokenUsage | null {
  if (!raw) return null
  const input = raw.inputTokens ?? 0
  const output = raw.outputTokens ?? 0
  const total = raw.totalTokens ?? input + output
  if (input === 0 && output === 0 && total === 0) return null
  return { inputTokens: input, outputTokens: output, totalTokens: total }
}

/** DeepSeek 的思考开关（`thinking`）是它家的私有字段：只能按 baseUrl 的主机名认 */
const DEEPSEEK_HOST = 'api.deepseek.com'

function isDeepSeek(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === DEEPSEEK_HOST
  } catch {
    // 空 / 写坏的 baseUrl 不按 DeepSeek 处理：请求本身会在下面报成 provider 错
    return false
  }
}

/** Gemini 3 / 4 的模型名（`gemini-4-argon`、`google/gemini-3-pro`、`Gemini-4-Argon` 都算） */
const GEMINI_MODEL = /gemini-(3|4)(\.|-|$)/i
/** 只有 gemini-4 走 OpenRouter 的 `reasoning: { effort }`；gemini-2.5 的中转照旧只认顶层 effort */
const GEMINI4_MODEL = /gemini-4/i
/** 直连 Google 的两条主机名：只有它们决定请求走 Google 自己的思考档位字段 */
const GOOGLE_HOSTS = ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com']

/**
 * 请求形状只看**端点是谁**（CONTRACT §4.5）：主机名精确等于 Google 那两条 ⇒ 发 Google 的
 * `thinking_config`。中转站（`llm.modelhub.online` 这类 OpenAI-compatible）即使跑的是 gemini 模型
 * 也不是 Google 直连 —— 顶层 `reasoning_effort` 才是它认的档位字段。
 */
function isGoogleHost(baseUrl: string): boolean {
  try {
    return GOOGLE_HOSTS.includes(new URL(baseUrl).hostname)
  } catch {
    // 空 / 写坏的 baseUrl 不按 Google 处理：请求本身会在下面报成 provider 错（与 isDeepSeek 同一条口径）
    return false
  }
}

/** 模型名像 Gemini 3 / 4：只决定回包里的 `<thought>…</thought>` 要不要拆出来（中转站也会这样回） */
function isGeminiModel(model: string): boolean {
  return GEMINI_MODEL.test(model)
}

/**
 * DeepSeek 的 `reasoning_effort` 只认三档（官方文档 low / high / max）。
 * 本机的四档映射过去：low → low、medium → high、high → max（随档位单调）。
 */
const DEEPSEEK_EFFORTS: Record<Exclude<Reasoning, 'off'>, string> = {
  low: 'low',
  medium: 'high',
  high: 'max',
}

/**
 * 非流式回包里的思考落点：`fetch` 那一层把整段 JSON 读出来填它，`generateText` 回来后读 ——
 * AI SDK 7 的 chat 路径只认正文，`message.reasoning_content` 得自己取。
 */
interface ReasoningCapture {
  reasoning: string
}

/** 思考字段可能是字符串、字符串数组，或 `{ text }` 数组（不同中转站三种都见过） */
function reasoningTextOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === 'string') return part
        return typeof (part as { text?: unknown } | null)?.text === 'string'
          ? ((part as { text: string }).text ?? '')
          : ''
      })
      .join('')
  }
  return typeof (value as { text?: unknown } | null)?.text === 'string'
    ? ((value as { text: string }).text ?? '')
    : ''
}

/** 非流式回包里与思考 / 正文有关的那几格（AI SDK 的 chat schema 只认 `content` 是字符串） */
interface ChatMessagePayload {
  content?: unknown
  reasoning?: unknown
  reasoning_content?: unknown
  reasoning_details?: unknown
}

interface ChatPayload {
  choices?: Array<{ message?: ChatMessagePayload }>
}

/** OpenRouter 的 `reasoning_details`：只取带非空 `text` 的项（`reasoning.encrypted` 这类没有正文，跳过） */
function reasoningDetailsOf(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value
    .map((part) => {
      const text = (part as { text?: unknown } | null)?.text
      return typeof text === 'string' && text !== '' ? text : ''
    })
    .join('')
}

/** `message.content` 分片里属于思考的类型名（OpenRouter / 中转的几种写法） */
const REASONING_PART_TYPES = ['reasoning', 'thinking', 'reasoning_text']

/**
 * `message.content` 是分片数组时按类型拆开：字符串与 `{type:'text'}` 是正文，
 * `reasoning|thinking|reasoning_text` 是思考；其余类型（工具 / 图片分片等）两种都不进。
 */
function splitContentParts(parts: unknown[]): { text: string; reasoning: string } {
  let text = ''
  let reasoning = ''
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part
      continue
    }
    const { type, text: partText } = (part ?? {}) as { type?: unknown; text?: unknown }
    if (typeof partText !== 'string') continue
    if (type === 'text') text += partText
    else if (typeof type === 'string' && REASONING_PART_TYPES.includes(type)) reasoning += partText
  }
  return { text, reasoning }
}

/**
 * 非流式回包的思考：`message.reasoning_details` 里带 text 的项优先，
 * 其次 `choices[0].message.reasoning_content`（有的服务商叫 `reasoning`）。
 */
function reasoningOfMessage(raw: unknown): string {
  const message = (raw as ChatPayload | null)?.choices?.[0]?.message
  return (
    reasoningDetailsOf(message?.reasoning_details) ||
    reasoningTextOf(message?.reasoning_content ?? message?.reasoning)
  )
}

/**
 * 中转按 `thought_tag_marker` 把整段思考包在 `<thought>…</thought>` 里回（大小写都可能）：
 * 标签本身不是思考，剥掉，标签内的字一个不动。标签可能跨分片 ⇒ 只在**拼完之后**剥这一次。
 * 只用于思考：正文（`content`）本来就是最终回答，里面出现同名字样是模型自己的字。
 */
function stripThoughtTags(text: string): string {
  return text.replace(/<\/?thought>/gi, '')
}

/**
 * 把改写过的非流式回包交回 AI SDK：状态 / 头照抄，与正文长度、压缩相关的三个头删掉
 * （正文已经重新序列化，留着会让 SDK 按旧长度 / 旧编码去解）。
 */
function rewrittenJson(response: Response, payload: ChatPayload): Response {
  const headers = new Headers(response.headers)
  for (const name of ['content-length', 'content-encoding', 'transfer-encoding']) headers.delete(name)
  return new Response(JSON.stringify(payload), {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * 在 AI SDK 序列化好的请求体上补它不认识的字段：
 *   · `stream` —— `generateText` 默认不写这个字段，而非流式请求要**显式** `stream:false`；
 *   · Google 直连（`isGoogleHost`）—— `extra_body.google.thinking_config`（档位 + `include_thoughts`；
 *     顶层 `reasoning_effort` 它只用来调档位、不要求回思考正文，所以档位统一走 Google 自己的那一格）；
 *   · DeepSeek —— `thinking` / `reasoning_effort`（AI SDK 7 的 OpenAI provider 不透传 `thinking`）；
 *   · 其余 OpenAI-compatible（含跑 gemini 模型的中转站）—— 只发顶层 `reasoning_effort`；
 *     非 Google 主机上的 gemini-4 再补 `extra_body.google.thinking_config` + `thought_tag_marker`
 *     与 OpenRouter 的 `reasoning: { effort }`（顶层兼容字段照旧留着）。
 * 非流式回包还顺手克隆一份读思考、必要时把 `content` 分片数组改写成字符串（原 body 留给 AI SDK 消费）。
 * `createOpenAI({ fetch })` 拿到的就是最终 body，改完原样发出去。
 */
function fetchWithBodyFields({
  reasoning,
  googleHost,
  deepseek,
  gemini4,
  streaming,
  capture,
}: {
  reasoning: Reasoning
  googleHost: boolean
  deepseek: boolean
  gemini4: boolean
  streaming: boolean
  capture: ReasoningCapture
}): typeof fetch {
  return async (input, init) => {
    // AI SDK 的 chat 请求体是 JSON 字符串；别的 body 类型不是我们的路子，原样放行
    if (typeof init?.body !== 'string') return fetch(input, init)
    const body = JSON.parse(init.body) as Record<string, unknown>
    // Google 的思考开关：`thinking_level` 是档位，`include_thoughts` 决定思考正文回不回来
    // （不发它时回包里只剩 `extra_content.google.thought_signature`，正文拿不到）。
    // off 也关不掉思考（Gemini 4 只能压到 low），只能要求不回思考正文。
    const thinkingConfig = {
      thinking_level: reasoning === 'off' ? 'low' : reasoning,
      include_thoughts: reasoning !== 'off',
    }
    if (googleHost) {
      // 档位走 Google 自己的那一格：顶层 `reasoning_effort` 它不认（off 也只能降到 low、关不掉思考）
      delete body.reasoning_effort
      body.extra_body = { google: { thinking_config: thinkingConfig } }
    } else if (deepseek) {
      if (reasoning === 'off') {
        // 关思考要显式 disabled：留着的 reasoning_effort 会让 DeepSeek 把思考重新点亮
        body.thinking = { type: 'disabled' }
        delete body.reasoning_effort
      } else {
        body.thinking = { type: 'enabled' }
        body.reasoning_effort = DEEPSEEK_EFFORTS[reasoning]
      }
    } else {
      // 通用 OpenAI-compatible（含中转站）：只发 effort（`thinking` 是 DeepSeek 专属，乱发会让别家 400）
      body.reasoning_effort = reasoning === 'off' ? 'none' : reasoning
    }
    if (!googleHost && gemini4) {
      // 中转站跑 gemini-4 时也认 Google 的这一格：不带上它，回包只有思考签名、没有思考正文。
      // `thought_tag_marker` 让它把思考正文整段包成 `<thought>…</thought>` 回来（解析时剥掉标签）。
      body.extra_body = {
        google: { thinking_config: thinkingConfig, thought_tag_marker: 'thought' },
      }
      // OpenRouter 的档位形状：`off` 没有 none 档，压到 low；顶层 `reasoning_effort` 留着做兼容
      body.reasoning = { effort: reasoning === 'off' ? 'low' : reasoning }
    }
    body.stream = streaming
    const response = await fetch(input, { ...init, body: JSON.stringify(body) })
    if (!streaming) {
      // 克隆一份读整段 JSON：原回包的 body 要留给 AI SDK（读它会把流抽干）。
      // 非流式本来就要等整段回来，读完再交出去；不是 JSON（HTML 错误页）时没有思考可记。
      try {
        const payload = (await response.clone().json()) as ChatPayload | null
        const message = payload?.choices?.[0]?.message
        if (message) {
          let captured = reasoningOfMessage(payload)
          if (Array.isArray(message.content)) {
            // AI SDK 7 的 chat schema 只认 content 是字符串：先把思考 / 正文分开，再把回包改写回去
            const parts = splitContentParts(message.content)
            captured = captured || parts.reasoning
            message.content = parts.text
            capture.reasoning = captured
            return rewrittenJson(response, payload)
          }
          capture.reasoning = captured
        }
      } catch {
        // 解析失败就按「服务商没给思考」处理，真错由 AI SDK 自己报
      }
    }
    return response
  }
}

export interface CallProviderArgs {
  preset: Preset
  prompt: string
  /** 这个节点允许调用的工具名 */
  tools: string[]
  /** 这张卡的时间模式：`advance_time.unit` 的枚举按它收窄（引擎从卡里取） */
  timeMode: TimeMode
  /**
   * 「前置注入」的正文（卡 / 存档快照里 `pre-inject` 那一块）：非空（去空白后）时作为
   * **system 消息**放在对话最前面。可选 —— 空串 / 纯空白 / 没给都按「没有」处理（只发 user 一条）。
   */
  preInjection?: string
  /** true = 流式返回（`streamText`）；缺省 false = 整段返回（`generateText`） */
  streaming?: boolean
  /** 只有 output 节点会拿到它：流式增量（非流式路径一次都不调） */
  onChunk?: (text: string) => void
  /** 玩家点「停止」 */
  signal?: AbortSignal
  /** 引擎起好的 240 秒 deadline（它先 abort 的话，这一条要报成超时而不是「停止」） */
  deadline: Deadline
}

/**
 * OpenAI-compatible 的思考藏在原始分片里：`choices[0].delta.reasoning_content`
 * （有的服务商叫 `reasoning`），OpenRouter 形状则放在 `delta.reasoning_details` 数组里。
 * AI SDK 7 的 chat 路径不解析这几个字段，所以从 `raw` 分片自己取；没有就是空串（不补、不猜）。
 */
function rawReasoning(rawValue: unknown): string {
  const choice = (
    rawValue as {
      choices?: Array<{
        delta?: Record<string, unknown>
        message?: Record<string, unknown>
      }>
    } | null
  )?.choices?.[0]
  const delta = choice?.delta
  const message = choice?.message
  return (
    reasoningDetailsOf(delta?.reasoning_details ?? message?.reasoning_details) ||
    reasoningTextOf(
      delta?.reasoning_content ?? delta?.reasoning ?? message?.reasoning_content ?? message?.reasoning,
    )
  )
}

// 调一次 provider：按 `streaming` 走流式或整段，任何失败都翻成中文的 AppError
export async function callProvider({
  preset,
  prompt,
  tools,
  timeMode,
  preInjection,
  streaming = false,
  onChunk,
  signal,
  deadline,
}: CallProviderArgs): Promise<ProviderReply> {
  if (preset.apiKey === '') {
    throw new AppError('E_PROVIDER', {
      message: t('error.provider.noKey'),
      nextStep: t('next.settings'),
      detail: { presetId: preset.id },
    })
  }

  const googleHost = isGoogleHost(preset.baseUrl)
  const geminiModel = isGeminiModel(preset.model)
  // 非流式回包的思考落点：`fetch` 那一层填，`generateText` 回来读（流式走原始分片，不用它）
  const capture: ReasoningCapture = { reasoning: '' }
  const openai = createOpenAI({
    baseURL: preset.baseUrl.replace(/\/+$/, ''),
    apiKey: preset.apiKey,
    // 思考档位与 `stream:false` 都从这一层补进请求体（AI SDK 不认这几个字段）
    fetch: fetchWithBodyFields({
      reasoning: preset.reasoning,
      googleHost,
      deepseek: isDeepSeek(preset.baseUrl),
      gemini4: GEMINI4_MODEL.test(preset.model),
      streaming,
      capture,
    }),
  })
  // 两个独立的「别再等了」合流：玩家点停止（`signal`，可以没有）与引擎给的 240 秒 deadline
  const combined = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal
  const chat = openai.chat(preset.model)
  // 模型名像 Gemini 3 / 4 ⇒ 思考可能住在正文里（`<thought>…</thought>`，中转站也会这样回）：
  // 由中间件拆成 reasoning 与正文，于是 `reply.reasoning` 拿到它、`text` 与 `onChunk` 只有标签外的字
  // （跨分片的标签也认）。分隔符给空串：标签前后两段正文要逐字接回去，不额外插换行。
  const model = geminiModel
    ? wrapLanguageModel({
        model: chat,
        middleware: extractReasoningMiddleware({ tagName: 'thought', separator: '' }),
      })
    : chat
  // 「前置注入」非空（去空白后）⇒ 它当 system 消息排在最前面，正文逐字发出去；
  // 空 / 纯空白 / 没给 ⇒ 不发空 system 消息，只有 user 一条（老调用方不传它也照旧）
  const messages =
    preInjection === undefined || preInjection.trim() === ''
      ? [{ role: 'user' as const, content: prompt }]
      : [
          { role: 'system' as const, content: preInjection },
          { role: 'user' as const, content: prompt },
        ]
  // AI SDK 7 默认**拒绝** `messages` 里的 system 消息（会抛 AI_InvalidPromptError），
  // 这个开关就是「允许它」—— 打开后请求体里就是 `[{ role:'system', … }, { role:'user', … }]`。
  const allowSystemInMessages = true
  const requestTools = toolSetOf(tools, timeMode)
  let text = ''
  let reasoning = ''
  const toolCalls: ProviderToolCall[] = []

  try {
    if (!streaming) {
      // 非流式：整段回来才上屏，一次 `onChunk` 都不调
      const result = await generateText({
        model,
        messages,
        allowSystemInMessages,
        tools: requestTools,
        abortSignal: combined,
        // 玩家就在屏幕前等：连不上就当场说，不替他静默重试三次（一次 2 秒起步）
        maxRetries: 0,
      })
      return {
        text: result.text,
        // 模型没给思考就是空串（不补、不猜）：`<thought>` 拆出来的优先（Google 直连 / 中转站都可能有），
        // 没有就看回包的 `message.reasoning_content`（OpenAI 风格的中转站把思考放这里）；
        // 那一格可能整段被 `<thought>` 包着，交给界面前把标签剥掉
        reasoning: stripThoughtTags(result.reasoningText || capture.reasoning),
        toolCalls: result.toolCalls.map((call) => ({
          name: call.toolName,
          args: (call.input ?? {}) as Record<string, unknown>,
        })),
        usage: usageOf(result.usage),
      }
    }

    const result = streamText({
      model,
      messages,
      allowSystemInMessages,
      tools: requestTools,
      abortSignal: combined,
      maxRetries: 0,
      // DeepSeek 的思考只出现在原始 SSE 分片里（AI SDK 不解析 reasoning_content）
      includeRawChunks: true,
    })
    try {
      for await (const part of result.fullStream) {
        if (signal?.aborted) throw new AppError('E_ABORTED')
        if (part.type === 'text-delta') {
          text += part.text
          onChunk?.(part.text)
        } else if (part.type === 'raw') {
          // 思考只记账、不进故事流：从原始分片里取 reasoning_content / reasoning
          reasoning += rawReasoning(part.rawValue)
        } else if (part.type === 'reasoning-delta') {
          // 思考只记账、不进故事流：模型没给就是空串（**不补、不猜**）
          reasoning += part.text
        } else if (part.type === 'tool-call') {
          toolCalls.push({ name: part.toolName, args: (part.input ?? {}) as Record<string, unknown> })
        } else if (part.type === 'error') {
          throw part.error
        }
      }
      // 思考里可能整段包着 `<thought>…</thought>`（分片边界还会把标签劈开）⇒ 拼完这里剥一次。
      // `text` / `onChunk` 不经过它：正文本来就是最终回答，标签该不该有是模型自己的事。
      return { text, reasoning: stripThoughtTags(reasoning), toolCalls, usage: usageOf(await result.usage) }
    } finally {
      // `usage` 是**另一条**独立的 promise：中止 / 失败时它也会跟着 reject，
      // 而那时我们已经在往外抛了（E_ABORTED / E_PROVIDER）—— 接住它，只为了避免多一条
      // 「没人接的 rejection」（真机上表现为控制台噪音，测试里会被 vitest 记成一条 error）。
      void Promise.resolve(result.usage).catch(() => undefined)
    }
  } catch (cause) {
    if (cause instanceof AppError) throw cause
    // 停止优先：它是玩家的动作，不该被报成「服务商出问题」
    if (signal?.aborted) throw new AppError('E_ABORTED')
    if (deadline.expired()) {
      throw new AppError('E_PROVIDER', {
        message: t('error.provider.timeout', { seconds: PROVIDER_TIMEOUT_MS / 1000 }),
        nextStep: t('next.timeout'),
        detail: { presetId: preset.id, timeoutMs: PROVIDER_TIMEOUT_MS, upstream: upstreamTextOf(cause) },
        cause,
      })
    }
    throw new AppError('E_PROVIDER', {
      message: t('error.provider.failed'),
      nextStep: t('next.settings'),
      detail: { presetId: preset.id, upstream: upstreamTextOf(cause) },
      cause,
    })
  }
}
