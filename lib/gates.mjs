// lib/gates.mjs —— 按群开关功能（"鱼鱼找番"那套）
//
// 目的：她默认不在群里待命。谁要在这群用某项功能，说一句「鱼鱼找番」把窗口打开；
// 默认 30 分钟后自动关，说「鱼鱼找番-永久开启」就一直开着，直到有人关掉。
//
// 数据（modules-data/anime-bt/gates.json）：
//   { "group:123": { "find": { "until": 0, "by": "10001", "at": 1796... } } }
//   until = 0 表示永久开启；> 0 是到期时间戳（毫秒）

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const FEATURES = { find: '找番', sub: '订阅' }
export const DEFAULT_MINUTES = 30

export function emptyGates() {
  return { version: 1, chats: {} }
}

export function loadGates(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    if (!j || typeof j.chats !== 'object' || !j.chats) return emptyGates()
    return { version: 1, chats: j.chats }
  } catch {
    return emptyGates()
  }
}

export function saveGates(file, store) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(store, null, 2), 'utf8')
    return true
  } catch {
    return false
  }
}

/** 打开一个窗口。permanent=true 时永久有效 */
export function openGate(store, chatId, feature, { minutes = DEFAULT_MINUTES, permanent = false, by = '' } = {}) {
  const chat = (store.chats[chatId] = store.chats[chatId] || {})
  chat[feature] = {
    until: permanent ? 0 : Date.now() + Math.max(1, Number(minutes) || DEFAULT_MINUTES) * 60000,
    by: String(by || ''),
    at: Date.now(),
  }
  return chat[feature]
}

export function closeGate(store, chatId, feature) {
  const chat = store.chats[chatId]
  if (!chat || !chat[feature]) return false
  delete chat[feature]
  if (!Object.keys(chat).length) delete store.chats[chatId]
  return true
}

export function closeAll(store, chatId) {
  const chat = store.chats[chatId]
  if (!chat) return 0
  const n = Object.keys(chat).length
  delete store.chats[chatId]
  return n
}

/** 这个群现在能不能用这项功能（顺手把过期的清掉） */
export function gateOpen(store, chatId, feature, now = Date.now()) {
  const g = store.chats[chatId] && store.chats[chatId][feature]
  if (!g) return false
  if (g.until === 0) return true
  if (!g.until || g.until <= now) {
    closeGate(store, chatId, feature)
    return false
  }
  return true
}

/** 续期：临时窗口期间每次真的用了就往后推，避免用到一半突然关 */
export function touchGate(store, chatId, feature, minutes = DEFAULT_MINUTES, now = Date.now()) {
  const g = store.chats[chatId] && store.chats[chatId][feature]
  if (!g || g.until === 0) return false
  if (g.until <= now) return false
  g.until = now + Math.max(1, Number(minutes) || DEFAULT_MINUTES) * 60000
  return true
}

/** 给「鱼鱼状态」用 */
export function statusOf(store, chatId, now = Date.now()) {
  const chat = store.chats[chatId] || {}
  const out = []
  for (const [feature, label] of Object.entries(FEATURES)) {
    const g = chat[feature]
    if (!g) {
      out.push({ feature, label, on: false })
      continue
    }
    if (g.until === 0) {
      out.push({ feature, label, on: true, permanent: true })
    } else if (g.until > now) {
      out.push({ feature, label, on: true, permanent: false, minutesLeft: Math.ceil((g.until - now) / 60000) })
    } else {
      out.push({ feature, label, on: false })
    }
  }
  return out
}

/** 清掉所有过期条目（定时任务顺手调用） */
export function prune(store, now = Date.now()) {
  let n = 0
  for (const chatId of Object.keys(store.chats)) {
    for (const feature of Object.keys(store.chats[chatId])) {
      const g = store.chats[chatId][feature]
      if (g && g.until && g.until <= now) {
        delete store.chats[chatId][feature]
        n++
      }
    }
    if (!Object.keys(store.chats[chatId]).length) delete store.chats[chatId]
  }
  return n
}

/**
 * 解析群里的开关指令。
 * 返回 { feature: 'find'|'sub'|'status', action: 'on'|'off'|'forever'|'foreverOff'|'status' } 或 null
 *
 * 认这些说法（分隔符随便）：
 *   鱼鱼找番 / 鱼鱼找番开启          → on
 *   鱼鱼找番-永久开启 / 鱼鱼找番永久   → forever
 *   鱼鱼找番-关闭 / 鱼鱼找番关掉       → off
 *   鱼鱼找番-关闭永久开启 / 关闭永久   → foreverOff（只关永久，回到 10 分钟窗口 + 每人每小时 5 次）
 */
export function parseGateText(text) {
  const head = String(text || '')
    .trim()
    .match(/^鱼鱼\s*(找番|订阅|追番|状态|全关)([\s\S]*)$/)
  if (!head) return null
  const word = head[1]
  const rest = head[2].replace(/[\s\-－—~_、，,.。!！?？~～]/g, '')
  if (word === '状态') return rest ? null : { feature: 'status', action: 'status' }
  if (word === '全关') return rest ? null : { feature: 'all', action: 'all' }
  // 尾巴上只允许出现这些词，防止「鱼鱼找番好慢啊」这种闲聊被当成指令
  if (rest && !/^(?:永久开启|永久|开启|关闭|关掉|关|取消|停|了|吧|啊|呀)+$/.test(rest)) return null
  const hasOff = /关闭|关掉|关|取消|停/.test(rest)
  const hasForever = /永久/.test(rest)
  const action = hasOff && hasForever ? 'foreverOff' : hasForever ? 'forever' : hasOff ? 'off' : 'on'
  return { feature: word === '找番' ? 'find' : 'sub', action }
}
