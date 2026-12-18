/**
 * 本机配图服务的 HTTP 接线（stable-diffusion.cpp 原生异步任务，2026-12-16）。
 *
 * 三个端点：`POST /sdcpp/v1/img_gen`（202 + job id）→ `GET /sdcpp/v1/jobs/{id}` 轮询 →
 * `POST /sdcpp/v1/jobs/{id}/cancel`。服务固定在本机 127.0.0.1:1234；浏览器侧带
 * `targetAddressSpace: 'loopback'`（Chrome 本地网络访问授权）。
 *
 * `fetchFn` 可注入：单测用假 fetch 验证请求映射与状态机，不发真实网络。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import { IMAGE_SIZE } from './image'

/** 本机配图助手的默认地址（安装器固定监听 127.0.0.1:1234） */
export const IMAGE_SERVER_URL = 'http://127.0.0.1:1234'
/** 本机助手窗口里的提示词日志 sidecar（仅用于把实际 prompt 打到终端） */
const IMAGE_PROMPT_LOG_URL = 'http://127.0.0.1:1235/log'

export interface ImageApiOptions {
  /** 测试注入用；缺省 = 全局 fetch */
  fetchFn?: typeof fetch
  baseUrl?: string
  signal?: AbortSignal
  /** 卸载时取消：fetch 用 keepalive 把取消请求送出去 */
  keepalive?: boolean
}

export interface ImageJobSnapshot {
  id: string
  status: string
  result?: {
    output_format?: string
    images?: Array<{ b64_json?: unknown }>
  } | null
  error?: { code?: string; message?: string } | null
}

/** 生图请求体（只发白名单字段：MOSS-Image-SFT、尺寸 576×1024、50 步、CFG 3.0、随机 seed、单张） */
export function imageRequestOf(prompt: string): Record<string, unknown> {
  return {
    prompt,
    width: IMAGE_SIZE.width,
    height: IMAGE_SIZE.height,
    seed: -1,
    batch_count: 1,
    sample_params: { sample_steps: 50, guidance: { txt_cfg: 3.0 } },
  }
}

/** 提交前把实际 prompt 发给本机助手窗口的日志服务；没有启动日志服务时静默忽略。 */
function logPromptToTerminal(prompt: string): void {
  if (typeof window === 'undefined') return
  void fetch(IMAGE_PROMPT_LOG_URL, {
    method: 'POST',
    mode: 'no-cors',
    body: prompt,
    targetAddressSpace: 'loopback',
  } as RequestInit).catch(() => {})
}

function upstreamTextOf(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}

function serviceError(detail: unknown): AppError {
  return new AppError('E_PROVIDER', {
    message: t('error.imageService'),
    nextStep: t('next.image'),
    detail,
  })
}

function jobError(detail: unknown): AppError {
  return new AppError('E_PROVIDER', {
    message: t('error.imageJobFailed'),
    nextStep: t('next.image'),
    detail,
  })
}

/** 本机请求：带 loopback 声明（Chrome 本地网络访问），测试注入的 fetch 也会收到这一格 */
async function localRequest(url: string, init: RequestInit, options: ImageApiOptions): Promise<Response> {
  const fetchFn = options.fetchFn ?? fetch
  try {
    return await fetchFn(url, { ...init, targetAddressSpace: 'loopback' } as RequestInit)
  } catch (cause) {
    if (options.signal?.aborted) throw new AppError('E_ABORTED')
    throw serviceError({ url, upstream: upstreamTextOf(cause) })
  }
}

async function failText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 500)
  } catch {
    return ''
  }
}

/** 提交一张生图任务：返回 sd.cpp 的 job id */
export async function submitImageJob(prompt: string, options: ImageApiOptions = {}): Promise<string> {
  logPromptToTerminal(prompt)
  const base = (options.baseUrl ?? IMAGE_SERVER_URL).replace(/\/+$/, '')
  const response = await localRequest(
    `${base}/sdcpp/v1/img_gen`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(imageRequestOf(prompt)),
      signal: options.signal,
    },
    options,
  )
  if (!response.ok) {
    throw jobError({ step: 'submit', status: response.status, body: await failText(response) })
  }
  const payload = (await response.json()) as { id?: unknown }
  if (typeof payload.id !== 'string' || payload.id === '') {
    throw jobError({ step: 'submit', body: 'response has no job id' })
  }
  return payload.id
}

/** 查一次任务状态 */
export async function getImageJob(jobId: string, options: ImageApiOptions = {}): Promise<ImageJobSnapshot> {
  const base = (options.baseUrl ?? IMAGE_SERVER_URL).replace(/\/+$/, '')
  const response = await localRequest(
    `${base}/sdcpp/v1/jobs/${encodeURIComponent(jobId)}`,
    { method: 'GET', signal: options.signal },
    options,
  )
  if (!response.ok) {
    throw jobError({ step: 'poll', jobId, status: response.status, body: await failText(response) })
  }
  return (await response.json()) as ImageJobSnapshot
}

/** 取消一个任务（排队中的立即取消，运行中的请求中断；重复调用是安全的） */
export async function cancelImageJob(jobId: string, options: ImageApiOptions = {}): Promise<void> {
  const base = (options.baseUrl ?? IMAGE_SERVER_URL).replace(/\/+$/, '')
  const response = await localRequest(
    `${base}/sdcpp/v1/jobs/${encodeURIComponent(jobId)}/cancel`,
    { method: 'POST', signal: options.signal, keepalive: options.keepalive },
    options,
  )
  if (!response.ok) {
    throw jobError({ step: 'cancel', jobId, status: response.status, body: await failText(response) })
  }
}

/** 可中止的等待：取消时立刻醒，别等完这一格轮询间隔 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new AppError('E_ABORTED'))
  return new Promise((resolve, reject) => {
    /** 取消时唤醒等待 */
    const onAbort = () => {
      clearTimeout(timer)
      reject(new AppError('E_ABORTED'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** 完成任务的图片 → data URL 列表；没有图片 / 坏形状一律报错（不静默跳过） */
function imageDataUrlsOf(job: ImageJobSnapshot): string[] {
  const images = job.result?.images
  if (!Array.isArray(images) || images.length === 0) {
    throw jobError({ step: 'result', jobId: job.id, body: 'completed job has no images' })
  }
  const format =
    typeof job.result?.output_format === 'string' && job.result.output_format !== ''
      ? job.result.output_format
      : 'png'
  return images.map((image) => {
    if (typeof image?.b64_json !== 'string' || image.b64_json === '') {
      throw jobError({ step: 'result', jobId: job.id, body: 'image has no b64_json' })
    }
    return `data:image/${format};base64,${image.b64_json}`
  })
}

/** 轮询一个任务直到终态，返回它的全部图片 data URL（每 500ms 查一次） */
export async function waitForImageJob(
  jobId: string,
  options: ImageApiOptions & { intervalMs?: number } = {},
): Promise<string[]> {
  const interval = options.intervalMs ?? 500
  for (;;) {
    if (options.signal?.aborted) throw new AppError('E_ABORTED')
    const job = await getImageJob(jobId, options)
    if (job.status === 'completed') return imageDataUrlsOf(job)
    if (job.status === 'failed') throw jobError({ step: 'job', jobId, error: job.error })
    if (job.status === 'cancelled') {
      if (options.signal?.aborted) throw new AppError('E_ABORTED')
      throw jobError({ step: 'job', jobId, status: 'cancelled' })
    }
    if (job.status !== 'queued' && job.status !== 'generating') {
      throw jobError({ step: 'job', jobId, status: job.status })
    }
    await sleep(interval, options.signal)
  }
}
