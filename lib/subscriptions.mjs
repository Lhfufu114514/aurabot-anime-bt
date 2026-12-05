// lib/subscriptions.mjs —— 追番订阅的"订阅卡"：数据结构和纯逻辑
//
// 就是邮局订阅卡那套：一张表记「谁、在哪个群、订了哪部番、上次播到第几集」。
// 查询是定时任务按"番"去重查的，播报时再反查这张表 @ 人。
// 这里的函数都不碰网络、不碰 api，方便单测。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseTitle, nameScore } from './title.mjs'

export const MAX_PER_USER = 10
export const HIBERNATE_DAYS = 90

export function emptyStore() {
  return { version: 1, subs: [], lastRun: {} }
}

export function loadStore(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    if (!j || !Array.isArray(j.subs)) return emptyStore()
    return { version: 1, subs: j.subs, lastRun: j.lastRun || {} }
  } catch {
    return emptyStore()
  }
}

export function saveStore(file, store) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(store), 'utf8')
    return true
  } catch {
    return false
  }
}

const keyOf = (sub) => `${sub.chatId}|${sub.userId}|${sub.subjectId}`

export function findSub(store, { chatId, userId, subjectId }) {
  return store.subs.find((s) => s.chatId === chatId && s.userId === userId && s.subjectId === subjectId) || null
}

export function countOfUser(store, { chatId, userId }) {
  return store.subs.filter((s) => s.chatId === chatId && s.userId === userId).length
}

export function addSub(store, entry) {
  const exists = findSub(store, entry)
  if (exists) {
    // 重复订阅：更新名字（可能改过译名），但基线不动，免得把老集重播一遍
    exists.name = entry.name || exists.name
    exists.names = entry.names || exists.names
    return { ok: true, duplicate: true, sub: exists }
  }
  if (countOfUser(store, entry) >= MAX_PER_USER) {
    return { ok: false, reason: `一个人最多订 ${MAX_PER_USER} 部，先 /退订 几部吧` }
  }
  const sub = {
    chatId: entry.chatId,
    kind: entry.kind,
    userId: entry.userId,
    nickname: entry.nickname || '',
    subjectId: entry.subjectId,
    name: entry.name || '',
    names: entry.names || [],
    lastEp: Number(entry.lastEp) || 0,
    addedAt: Date.now(),
    lastCheck: 0,
    lastUpdateAt: Date.now(),
    fails: 0,
    muted: false,
  }
  store.subs.push(sub)
  return { ok: true, sub }
}

export function removeSub(store, { chatId, userId, subjectId, keyword }) {
  const before = store.subs.length
  store.subs = store.subs.filter((s) => {
    if (s.chatId !== chatId || s.userId !== userId) return true
    if (subjectId) return s.subjectId !== subjectId
    if (!keyword) return true
    const hit = nameScore(s.name, [keyword]) > 0.3 || nameScore(keyword, s.names || []) > 0.5
    return !hit
  })
  return before - store.subs.length
}

export function subsOf(store, { chatId, userId }) {
  return store.subs.filter((s) => s.chatId === chatId && s.userId === userId)
}

/** 按番合并：一部番只查一次，返回 [{ subjectId, name, names, subs: [...] }] */
export function groupBySubject(store, { now = Date.now() } = {}) {
  const map = new Map()
  for (const s of store.subs) {
    if (s.muted) continue
    if (now - (s.lastUpdateAt || s.addedAt || now) > HIBERNATE_DAYS * 86400000) continue
    const g = map.get(s.subjectId) || { subjectId: s.subjectId, name: s.name, names: s.names || [], subs: [] }
    // 名字取更全的那个
    if ((s.names || []).length > g.names.length) {
      g.names = s.names
      g.name = s.name
    }
    g.subs.push(s)
    map.set(s.subjectId, g)
  }
  return [...map.values()]
}

/**
 * 从搜索结果里找这部番最新的集数。
 * @returns {{ep:number, item:object|null}}
 */
export function latestEpisodeOf(rows, names) {
  let best = 0
  let bestItem = null
  for (const it of rows || []) {
    if (nameScore(it.title, names) <= 0.3) continue
    const p = parseTitle(it.title)
    let ep = 0
    if (p.episodes.kind === 'single') ep = p.episodes.episode || 0
    else if (p.episodes.kind === 'batch') ep = p.episodes.to || 0
    if (ep > best) {
      best = ep
      bestItem = it
    }
  }
  return { ep: best, item: bestItem }
}

/** 该不该播：只有超过上次播到的集数才算更新 */
export function due(subs, latestEp) {
  if (!latestEp) return []
  return subs.filter((s) => latestEp > (s.lastEp || 0))
}

/** 今天的投放该跑了吗（早 8 / 晚 20） */
export function dueSlot(now, lastRun, hours = [8, 20]) {
  const d = new Date(now)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const passed = [...hours].sort((a, b) => a - b).filter((h) => d.getHours() >= h)
  if (!passed.length) return null
  const slot = passed[passed.length - 1]
  const key = `${day}#${slot}`
  if (lastRun && lastRun.lastSlot === key) return null
  return key
}
