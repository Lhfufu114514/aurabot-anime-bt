// lib/quota.mjs —— 每人每小时用几次（找番专用）
//
// 规则：同一个群里的同一个 QQ，1 小时内最多问 5 次找番。
// 只算"真的去查了"的次数，被窗口挡住的、纯聊天的都不算。
// 数据很小，直接落盘成 JSON；模块重载也不会把次数清零。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const WINDOW_MS = 3600 * 1000
export const DEFAULT_LIMIT = 5

const keyOf = (chatId, userId) => `${chatId}|${userId}`

export function loadQuota(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    if (!j || typeof j !== 'object' || !j.used || typeof j.used !== 'object') return { version: 1, used: {} }
    return { version: 1, used: j.used }
  } catch {
    return { version: 1, used: {} }
  }
}

export function saveQuota(file, store) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(store), 'utf8')
    return true
  } catch {
    return false
  }
}

function windowOf(store, key, now, windowMs) {
  const list = (store.used[key] || []).filter((t) => Number(t) > now - windowMs)
  if (list.length) store.used[key] = list
  else delete store.used[key]
  return list
}

/** 看一眼还剩几次（不消耗） */
export function peek(store, chatId, userId, { limit = DEFAULT_LIMIT, windowMs = WINDOW_MS, now = Date.now() } = {}) {
  const list = windowOf(store, keyOf(chatId, userId), now, windowMs)
  const used = list.length
  const left = Math.max(0, limit - used)
  const oldest = list[0] || 0
  return { used, left, resetInMs: used >= limit ? Math.max(0, oldest + windowMs - now) : 0 }
}

/** 消耗一次。超了就返回 ok:false（不记这次） */
export function take(store, chatId, userId, { limit = DEFAULT_LIMIT, windowMs = WINDOW_MS, now = Date.now() } = {}) {
  const key = keyOf(chatId, userId)
  const list = windowOf(store, key, now, windowMs)
  if (list.length >= limit) {
    return { ok: false, used: list.length, left: 0, resetInMs: Math.max(0, list[0] + windowMs - now) }
  }
  list.push(now)
  store.used[key] = list
  return { ok: true, used: list.length, left: Math.max(0, limit - list.length), resetInMs: 0 }
}

/** 清掉所有过期的键（定时任务顺手调用） */
export function prune(store, { windowMs = WINDOW_MS, now = Date.now() } = {}) {
  let n = 0
  for (const key of Object.keys(store.used)) {
    const list = (store.used[key] || []).filter((t) => Number(t) > now - windowMs)
    if (list.length) store.used[key] = list
    else {
      delete store.used[key]
      n++
    }
  }
  return n
}

/** 清掉某个群里所有人的次数（永久开关降级回小时制时用，免得一开就撞上限） */
export function clearChat(store, chatId) {
  const prefix = `${chatId}|`
  let n = 0
  for (const key of Object.keys(store.used)) {
    if (key.startsWith(prefix)) {
      delete store.used[key]
      n++
    }
  }
  return n
}
