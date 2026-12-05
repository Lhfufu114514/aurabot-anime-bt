// lib/select.mjs —— 从搜索结果里挑出最该给他的那几条
//
// 排序意图（主人的原话）：
//   · 已完结 → 优先合集；未完结 → 优先最新一集
//   · 默认简中 + 外挂 + 合集（可以在设置里改默认）
//   · 说了「第一集」「第12话」就只要那一集，别拿合集糊弄
// 做法是"逐级放宽"：严格条件筛不出东西时，一层层放掉（先放字幕形态，再放简繁，再放集数），
// 每次记下放掉了什么，回复里明说，不假装满足。

import { parseTitle, nameScore, bigramScore, subTypeLabel, seasonNumber } from './title.mjs'

const nowYear = () => new Date().getFullYear()

const SPECIAL = /副音轨|副音軌|评论音轨|評論音軌|commentary|ncop|nced|特典|扫图|掃圖|\bcd\b|ost|音乐|音樂|壁纸|壁紙|同人|画集|畫集/i
const SERIES_PACK = /系列合集|系列集合|monogatari series|物语系列|物語系列/i
// 外传 / 剧场版 / 总集篇：跟正片不是一回事，默认往后排（不排除，免得主人其实就想要它）
const SPINOFF = /剧场版|劇場版|总集篇|總集篇|外传|外傳|番外|中学校|ova\b/i
const MOVIE = /剧场版|劇場版|总集篇|總集篇/

/** 第几季，见 title.mjs 的 seasonNumber */
const seasonOf = seasonNumber

function scoreItem(it, ctx, prefKind) {
  let s = it.ns * 40
  const p = it.p

  if (it.category === '动画') s += 8
  else if (it.category === 'Raw') s -= 18
  else s -= 6

  if (p.quality.res === '1080') s += 6
  else if (p.quality.res === '2160') s += 7
  else if (p.quality.res === '720') s += 2
  if (p.quality.source === 'BD') s += 6
  else if (p.quality.source === 'WEB') s += 2
  if (p.quality.tenbit) s += 1

  const y = Number(String(it.date || '').slice(0, 4))
  if (y > 1900) s += Math.max(0, 6 - (nowYear() - y) * 0.8)

  if (SPECIAL.test(it.title)) s -= 30
  if (SERIES_PACK.test(it.title)) s -= 8
  // 主人本来就要剧场版/总集篇的时候，别再压它
  if (ctx.movieHint && MOVIE.test(it.title)) s += 25
  else if (SPINOFF.test(it.title)) s -= 25
  if (ctx.season && seasonOf(it.title) !== ctx.season) s -= 25
  // 集数明显是下一季的包（芙莉莲 29-38 挂在第一季条目上、咒术 48-59 挂在 24 话的第一季上）
  if (ctx.eps && p.episodes.kind === 'batch') {
    const from = p.episodes.from || 1
    const to = p.episodes.to || 0
    if (from >= ctx.eps || (to && to > ctx.eps + 12)) s -= 18
  }

  if (prefKind !== 'any' && p.episodes.kind === prefKind) s += 25
  if (ctx.episode != null && p.episodes.kind === 'single' && p.episodes.episode === ctx.episode) s += 30
  if (ctx.subType !== 'any' && p.subType === ctx.subType) s += 14
  const L = p.langs
  if (ctx.subLang === 'simp' && L.simp) s += 10
  if (ctx.subLang === 'trad' && L.trad) s += 10
  if (ctx.subLang === 'both' && (L.simp || L.trad)) s += 10

  return s
}

function langOk(it, want) {
  if (want === 'any') return true
  const L = it.p.langs
  if (want === 'both') return Boolean(L.simp || L.trad)
  if (want === 'simp') return Boolean(L.simp)
  if (want === 'trad') return Boolean(L.trad)
  return true
}

function kindOk(it, ctx, prefKind) {
  const ep = it.p.episodes
  if (ctx.episode != null) return ep.kind === 'single' && ep.episode === ctx.episode
  if (prefKind === 'batch') return ep.kind === 'batch'
  if (prefKind === 'single') return ep.kind === 'single'
  return true
}

/**
 * @param {object[]} items  爱恋动漫原始条目
 * @param {object} ctx
 * @returns {{items:object[], relaxed:string[], prefKind:string}}
 */
export function selectBest(items, ctx) {
  const names = ctx.names && ctx.names.length ? ctx.names : [ctx.title].filter(Boolean)
  const parsed = items
    .map((it) => ({ ...it, p: parseTitle(it.title), ns: nameScore(it.title, names) }))
    .filter((it) => it.ns > 0.3)

  let pool = parsed
  const relaxed = []
  if (!pool.length) {
    // 名字一个都对不上时的兜底：松一点（只比二元组重合度），但重合度不够的照样不要。
    // 这一步宁可返回"没搜到"，也不能把别的番塞给主人。
    const loose = items
      .map((it) => ({ ...it, p: parseTitle(it.title), score: bigramScore(it.title, names) }))
      .filter((it) => it.score >= 0.5)
      .map((it) => ({ ...it, ns: 0.35 }))
    if (loose.length) {
      pool = loose
      relaxed.push('片名')
    }
  }

  const prefKind =
    ctx.prefer === 'batch' || ctx.prefer === 'single'
      ? ctx.prefer
      : ctx.finished === true
        ? 'batch'
        : ctx.finished === false
          ? 'single'
          : 'any'

  // 没点名季数时，默认要的是第一季：池子里只要还有第一季的条目，就别拿第二季往后顶
  if (ctx.season === 1) {
    const firstSeason = pool.filter((it) => seasonOf(it.title) === 1)
    if (firstSeason.length) pool = firstSeason
  }
  // 集数明显接不上（25 话的条目挂着 76-87 的包、或者第 59 集）：有别的选择就先绕开
  if (ctx.eps) {
    const inRange = pool.filter((it) => {
      const ep = it.p.episodes
      if (ep.kind === 'single') return !ep.episode || ep.episode <= ctx.eps + 3
      if (ep.kind === 'batch' && ep.from) return ep.from <= ctx.eps + 3
      return true
    })
    if (inRange.length) pool = inRange
  }

  // 逐级放宽：只有真的有这个约束，才排一层去放它
  const attempts = [{ subType: ctx.subType, subLang: ctx.subLang, kind: true, episode: true, why: null }]
  if (ctx.subType !== 'any') {
    attempts.push({ subType: 'any', subLang: ctx.subLang, kind: true, episode: true, why: '字幕形态' })
  }
  if (ctx.subLang !== 'any') {
    attempts.push({ subType: 'any', subLang: 'any', kind: true, episode: true, why: '简繁' })
  }
  if (prefKind !== 'any') {
    attempts.push({ subType: 'any', subLang: 'any', kind: false, episode: true, why: '合集/单集' })
  }
  if (ctx.episode != null) {
    attempts.push({ subType: 'any', subLang: 'any', kind: false, episode: false, why: '集数' })
  }

  for (const a of attempts) {
    let list = pool.filter((it) => {
      if (ctx.episode != null && a.episode) {
        const ep = it.p.episodes
        const hit = ep.kind === 'single' && ep.episode === ctx.episode
        if (!hit) return false
      }
      if (a.kind && !kindOk(it, ctx, prefKind)) return false
      if (a.subType !== 'any' && it.p.subType !== a.subType) return false
      if (!langOk(it, a.subLang)) return false
      return true
    })
    if (!list.length) continue

    // 连载中的新番：单集优先最新一集
    if (a.episode && ctx.episode == null && prefKind === 'single' && ctx.finished === false) {
      const singles = list.filter((it) => it.p.episodes.kind === 'single')
      if (singles.length) {
        const maxEp = Math.max(...singles.map((it) => it.p.episodes.episode || 0))
        const target = ctx.latestEp ? Math.min(ctx.latestEp, maxEp) : maxEp
        const exact = singles.filter((it) => (it.p.episodes.episode || 0) === target)
        if (exact.length) list = exact
      }
    }

    list = list
      .map((it) => ({ it, s: scoreItem(it, ctx, prefKind) }))
      .sort((x, y) => y.s - x.s)
      .map((x) => x.it)

    // 标题去重（同一条被不同关键词搜到）
    const seen = new Set()
    const uniq = []
    for (const it of list) {
      const k = it.title.toLowerCase().replace(/\s+/g, '')
      if (seen.has(k)) continue
      seen.add(k)
      uniq.push(it)
    }
    const picked = uniq.slice(0, Math.max(1, ctx.limit || 3))
    return {
      items: picked,
      // 只报"最后这几条确实没满足"的项：逐级放宽时放掉的，如果选中的条目本来就满足，就不算欠
      relaxed: [...relaxed, ...shortfalls(picked, ctx, prefKind, a.episode)],
      prefKind,
      episodeApplied: a.episode,
    }
  }

  return { items: [], relaxed, prefKind, episodeApplied: false }
}

/** 最终选中的条目还差哪几个条件 */
function shortfalls(list, ctx, prefKind, episodeApplied) {
  const out = []
  if (ctx.subType !== 'any' && !list.some((it) => it.p.subType === ctx.subType)) out.push('字幕形态')
  if (ctx.subLang !== 'any' && !list.some((it) => langOk(it, ctx.subLang))) out.push('简繁')
  if (prefKind !== 'any' && !list.some((it) => it.p.episodes.kind === prefKind)) out.push('合集/单集')
  if (ctx.episode != null && !episodeApplied) out.push('集数')
  return out
}

export { seasonOf }

export { subTypeLabel }
