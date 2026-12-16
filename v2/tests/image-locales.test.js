/**
 * 本机配图 · 界面的固定文案（2026-12-16 第 2 关）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §6。
 * 老板点名的两句：生图按钮 =「生图」；生图中 =「正在生成图片」（不写别的长句）。
 * 其余是方案书 §3 / §5 明写的入口与三态文案；不新造解释性小字。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'locales', 'zh-CN.json')
const table = JSON.parse(readFileSync(LOCALES, 'utf8'))

describe('本机配图 · 玩家可见文案', () => {
  it('故事旁的按钮叫「生图」，生图中只写「正在生成图片」', () => {
    expect(table['play.imageGenerate']).toBe('生图')
    expect(table['play.imageGenerating']).toBe('正在生成图片')
  })

  it('编辑器入口叫「生图节点」', () => {
    expect(table['editor.imageNodeTitle']).toBe('生图节点')
  })

  it('设置页卡片的三态与主操作文案齐全', () => {
    expect(table['settings.imageTitle']).toBe('本机 AI 配图')
    expect(table['settings.imageNotInstalled']).toBe('未安装')
    expect(table['settings.imageNotConnected']).toBe('未连接')
    expect(table['settings.imageConnected']).toBe('已连接')
    expect(table['settings.imageDownload']).toBe('下载本机配图助手')
    expect(table['settings.imageRecheck']).toBe('重新检测连接')
  })
})
