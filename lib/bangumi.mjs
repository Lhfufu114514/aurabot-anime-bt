// lib/bangumi.mjs —— 用 Bangumi 番组计划（bgm.tv）判断：这是哪部番、完结没、全几话、还有哪些别名
//
// 只用公开的 v0 接口（不需要 token）：
//   POST https://api.bgm.tv/v0/search/subjects   { keyword, filter:{ type:[2] } }   type 2 = 动画
// 搜索结果里已经带 infobox，够判断完结了，不用再单独查详情页。
//
// 完结判断优先级：
//   1. infobox 里有「播放结束」且日期已过  → 完结（最准）
//   2. 有「播放结束」但还没到            → 连载中
//   3. 没有「播放结束」但有开播日 + 话数  → 开播日 + 话数 × 7 天 + 14 天宽限 < 今天 → 完结
//   4. 都没有                            → null（不知道）

import { postJson } from './http.mjs'
import { nameScore, norm, seasonNumber } from './title.mjs'

const API = 'https://api.bgm.tv'
const TTL = 3 * 24 * 3600 * 1000

/**
 * 这个名字到底像不像那个关键词。
 * 正向：关键词包含候选名（全名）
 * 反向：候选名包含关键词（用户只说了「芙莉莲」，条目叫「葬送的芙莉莲」）
 */
function matchScore(keyword, names) {
  const base = nameScore(keyword, names)
  if (base >= 0.5) return base
  const k = norm((String(keyword).match(/[\u3400-\u9fff\u3040-\u30ff]+/g) || []).join(''))
  if (k.length < 3) return base
  for (const n of names) {
    const nn = norm((String(n).match(/[\u3400-\u9fff\u3040-\u30ff]+/g) || []).join(''))
    // 「芙莉莲」→「葬送的芙莉莲」可以；「海贼王」→「海贼王女」不行（只多一个字多半是另一部）
    if (nn.length - k.length >= 2 && nn.includes(k)) return 0.8
  }
  return base
}

function parseDate(s) {
  const m = String(s || '').match(/(\d{4})\D{0,2}(\d{1,2})\D{0,2}(\d{1,2})?/)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2]) - 1
  const d = Number(m[3] || 1)
  const t = new Date(y, mo, d).getTime()
  return Number.isFinite(t) ? t : null
}

function infoboxValue(infobox, keys) {
  if (!Array.isArray(infobox)) return ''
  for (const item of infobox) {
    if (!item || !keys.includes(String(item.key || ''))) continue
    const v = item.value
    if (typeof v === 'string') return v
    if (Array.isArray(v)) {
      const first = v.find((x) => x && (x.v || x.k))
      if (first) return String(first.v || first.k || '')
    }
  }
  return ''
}

function infoboxList(infobox, keys) {
  if (!Array.isArray(infobox)) return []
  const out = []
  for (const item of infobox) {
    if (!item || !keys.includes(String(item.key || ''))) continue
    const v = item.value
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) for (const x of v) if (x) out.push(String(x.v || x.k || ''))
  }
  return out.filter(Boolean)
}

/** 把 bgm 的一个 subject 整理成我们要的形状 */
export function normalizeSubject(raw) {
  if (!raw || !raw.id) return null
  const infobox = raw.infobox || []
  const aliases = [
    raw.name_cn,
    raw.name,
    infoboxValue(infobox, ['中文名', '中文名（简体）', '简体中文名']),
    ...infoboxList(infobox, ['别名', '別名', '又名']),
  ].filter(Boolean)

  const nameCn = String(raw.name_cn || infoboxValue(infobox, ['中文名']) || '').trim()
  const nameJa = String(raw.name || '').trim()
  const display = nameCn || nameJa

  const epsRaw = Number(raw.eps || raw.total_episodes || 0)
  const epsInfo = Number((infoboxValue(infobox, ['话数', '話數']) || '').match(/\d+/)?.[0] || 0)
  const eps = epsRaw || epsInfo || 0

  const startAt = parseDate(raw.date) || parseDate(infoboxValue(infobox, ['放送开始', '放送開始', '开始时间']))
  const endAt = parseDate(infoboxValue(infobox, ['播放结束', '播放結束', '放送结束', '结束时间', '完結']))

  const now = Date.now()
  let finished = null
  if (endAt) finished = endAt <= now
  else if (startAt && eps > 0) finished = startAt + eps * 7 * 86400000 + 14 * 86400000 <= now
  // 连话数都没有、但开播日已经是一年多以前（柯南、海贼王这种长篇）→ 当作还在连载
  else if (startAt && now - startAt > 400 * 86400000) finished = false

  let latestEp = 0
  if (startAt && !finished) {
    latestEp = Math.max(1, Math.floor((now - startAt) / (7 * 86400000)) + 1)
    if (eps > 0) latestEp = Math.min(latestEp, eps)
  } else if (eps > 0) {
    latestEp = eps
  }

  const images = raw.images || {}
  return {
    id: raw.id,
    name: display,
    nameCn,
    nameJa,
    names: [...new Set(aliases.map((s) => String(s).trim()).filter(Boolean))],
    platform: raw.platform || '',
    url: `https://bgm.tv/subject/${raw.id}`,
    cover: images.large || images.common || images.medium || '',
    date: raw.date || '',
    startAt,
    endAt,
    eps,
    finished,
    latestEp,
    summary: String(raw.summary || '').slice(0, 120),
    fetchedAt: now,
  }
}

function scoreCandidate(raw, keyword) {
  const kw = String(keyword || '').trim().toLowerCase()
  const nameCn = String(raw.name_cn || '').trim().toLowerCase()
  const nameJa = String(raw.name || '').trim().toLowerCase()
  let score = 0
  if (nameCn && nameCn === kw) score += 100
  if (nameJa && nameJa === kw) score += 90
  if (nameCn && (nameCn.includes(kw) || kw.includes(nameCn))) score += 40
  if (nameJa && (nameJa.includes(kw) || kw.includes(nameJa))) score += 30
  // 季数对齐：说了第二季就要第二季；没点名季数就先给第一季（别把续作当正片）
  const kwSeason = seasonNumber(keyword)
  const candSeason = seasonNumber(String(raw.name_cn || '') + ' ' + String(raw.name || ''))
  if (kwSeason > 1) score += candSeason === kwSeason ? 45 : -45
  else if (candSeason >= 2) score -= 35
  else score += 5
  // 没说要剧场版，就别拿剧场版当正片
  if (!/剧场版|劇場版|总集篇|總集篇/.test(keyword) && /剧场版|劇場版/.test(String(raw.platform || ''))) score -= 30
  const rank = Number(raw.rating?.rank || 0)
  if (rank > 0) score += Math.max(0, 20 - rank / 50)
  score += Math.min(10, Number(raw.collection?.wish || 0) / 5000)
  return score
}

export function createBangumi({ proxy = '', dataDir = '', log = () => {}, readCache, writeCache } = {}) {
  let mem = readCache ? readCache() || {} : {}

  // 返回 undefined = 没缓存过；返回 null = 缓存了"查不到"
  function getCache(key) {
    const hit = mem[key]
    if (!hit) return undefined
    if (Date.now() - (hit.at || 0) > TTL) return undefined
    return hit.subject
  }
  function setCache(key, subject) {
    mem[key] = { at: Date.now(), subject }
    aliasIdx = null
    if (writeCache) writeCache(mem)
  }

  // 用已经查过的结果建一张"别名 → 作品"的表：
  // 同一部番换个叫法再来问（Bakemonogatari / 物语系列），就不用再打一次 bgm 接口。
  let aliasIdx = null
  function buildAliasIndex() {
    const map = new Map()
    for (const rec of Object.values(mem)) {
      const sub = rec && rec.subject
      if (!sub) continue
      for (const n of [sub.name, sub.nameCn, sub.nameJa, ...(sub.names || [])]) {
        const k = norm(String(n || ''))
        if (k.length >= 2 && !map.has(k)) map.set(k, sub)
      }
    }
    return map
  }

  /** 搜一部番，返回整理后的 subject（找不到返回 null） */
  async function resolve(keyword) {
    const kw = String(keyword || '').trim()
    if (!kw) return null
    const key = 'kw:' + kw.toLowerCase()
    const cached = getCache(key)
    if (cached !== undefined) return cached

    // 本地别名表先兜一次：常见的是同一部番换了个叫法
    if (!aliasIdx) aliasIdx = buildAliasIndex()
    const aliasHit = aliasIdx.get(norm(kw))
    if (aliasHit) {
      setCache(key, aliasHit)
      return aliasHit
    }

    let data
    try {
      const res = await postJson(
        `${API}/v0/search/subjects?limit=10`,
        { keyword: kw, filter: { type: [2] } },
        { proxy, timeoutMs: 15000, retries: 1 },
      )
      data = res && Array.isArray(res.data) ? res.data : []
    } catch (e) {
      log('bgm 搜索失败：' + (e && e.message))
      return null
    }
    if (!data.length) {
      setCache(key, null)
      return null
    }
    // 关键：搜索结果里排第一不代表对得上。
    // 「测试一下你的新功能」这种垃圾词也能搜出《笨蛋，测试，召唤兽》，
    // 只靠别名更不靠谱（《航海王：BAAD》的别名里有「海贼王：BAAD」，一削就成了「海贼王」）。
    // 所以只认「正式名」（中文名 / 原名）对得上的候选；对不上就当查不到，拿原话去站里搜。
    const ranked = data.map((x) => ({ x, s: scoreCandidate(x, kw) })).sort((a, b) => b.s - a.s)
    const passed = []
    for (const { x, s } of ranked) {
      const cand = normalizeSubject(x)
      if (!cand) continue
      const ms = matchScore(kw, [cand.nameCn, cand.nameJa].filter(Boolean))
      if (ms >= 0.5) passed.push({ cand, ms, s })
    }
    let subject = null
    if (passed.length) {
      // 名字贴合度优先，同分再看评分/热度（「赛马娘」要落在正传上，不是《芦毛灰姑娘》）
      passed.sort((a, b) => b.ms - a.ms || b.s - a.s)
      subject = passed[0].cand
    }
    setCache(key, subject)
    return subject
  }

  return { resolve }
}
