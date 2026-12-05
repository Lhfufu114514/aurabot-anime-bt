// lib/pipeline.mjs —— 一次完整查询：认番 → 搜站 → 挑条目 → 拼回复
//
// 顺序上有个取舍：先用 bgm 认出这是哪部番（拿到正式译名 + 别名 + 完结没），
// 再拿这些名字去爱恋动漫搜。这样「芙莉莲」「芙莉蓮」「Frieren」都能落到同一部番，
// 而且能按"完结没"决定优先合集还是最新一集。

import { parseTitle, subTypeLabel, seasonNumber } from './title.mjs'
import { selectBest } from './select.mjs'
import { TRACKER } from './kisssub.mjs'
import { isAdultQuery } from './adult.mjs'

// 里番清单单独拼：不该套正片那套「简中 · 外挂 · 合集」的话术
// 里番站的时间预算：琉璃神社要过 jina 代理（一次请求五六秒），Sukebei 直连很快。
// 一个源最多花这么久，超了就带着已经拿到的结果先回话。
const ADULT_SOURCE_TIMEOUT = 9000
const ADULT_BUDGET = { sukebei: 9000, liuli: 14000 }
const KANA_RE = /[\u3040-\u30ff]/
const CJK_RE = /[\u4e00-\u9fff]/

function withTimeout(promise, ms, label) {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label || '超时')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

// 中文译名 → 里番站认的写法：「黑兽2」「黒獣2 THE ANIMATION」「kuroinu 2」
// 拆出「黒獣」「kuroinu」这种短名，才有命中率
export function adultVariants(list) {
  const out = []
  for (const raw of list) {
    const n = String(raw || '').trim()
    if (!n) continue
    const push = (v) => {
      const x = String(v || '').trim()
      if ([...x].length >= 2) out.push(x)
    }
    push(n)
    push(n.replace(/[（(][^）)]*[）)]/g, ''))
    push(
      n
        .replace(/\bthe\s+animation\b/gi, '')
        .replace(/第[一二三四五六七八九十\d]+[季期话]/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    push(n.replace(/[\s\-–~]*(?:ii|iii|iv|2|3|4|the animation)$/i, '').trim())
    const ascii = n
      .replace(/[^\x20-\x7e]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      // 「2 THE」这种碎片能搜出 33 条不相干的同人志，别让它进候选词
      .filter(
        (w) =>
          !/^(?:the|a|an|of|and|to|in|no|vol|ep|episode|animation|movie|ova|tv|sub|subs|raw|web|bd|bdrip|1080p|720p|\d+)$/i.test(
            w,
          ),
      )
      .filter((w) => w.length >= 3)
    if (ascii.length) {
      push(ascii.slice(0, 2).join(' '))
      push(ascii.slice(0, 2).join(' ').toLowerCase())
    }
  }
  const seen = new Set()
  return out.filter((v) => {
    const k = v.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

// 两个里番站都用日文原名存档（琉璃神社只是个中文外壳，文章标题全是日文），
// 所以先试带假名 / 纯拉丁的写法；再留两个汉字写法的名额（「黒獣」这种全汉字名分不出中日）。
export function orderAdultVariants(variants) {
  const score = (v) => (KANA_RE.test(v) || !CJK_RE.test(v) ? 0 : 1)
  const jp = []
  const cjk = []
  variants.forEach((v) => (score(v) === 0 ? jp : cjk).push(v))
  return [...jp.slice(0, 3), ...cjk.slice(0, 3)]
}

function formatAdult(result) {
  const head = result.fallback
    ? `《${result.keyword}》正片站没找到，下面是里番站能对上的（成人向，别转公开群）`
    : `《${result.keyword}》里番 · 成人向 · 别转到公开群里`
  const lines = [head]
  result.picked.forEach((it, i) => {
    const bits = [it.size, it.seeders ? `${it.seeders} 做种` : '', it.date].filter(Boolean)
    lines.push('')
    lines.push(`${i + 1}) ${it.title}`)
    if (bits.length) lines.push(`   ${bits.join(' · ')}`)
    lines.push(`   ${it.magnet}${result.appendTracker ? TRACKER : ''}`)
  })
  if (result.picked.length === 1) lines.push('', '（就这一条对得上，凑合看）')
  return lines.join('\n')
}

function uniqStrings(list) {
  const seen = new Set()
  const out = []
  for (const raw of list) {
    const s = String(raw || '').trim()
    if (!s) continue
    const k = s.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(s)
  }
  return out
}

const SUB_ANY = 'any'

function langText(L) {
  const parts = []
  if (L.simp && L.trad) parts.push('简繁')
  else if (L.simp) parts.push('简中')
  else if (L.trad) parts.push('繁中')
  if (L.jp && !parts.length) parts.push('日文')
  return parts.join('/')
}

function kindText(ep) {
  if (ep.kind === 'batch') return ep.from && ep.to ? `合集 ${ep.from}-${ep.to}` : '合集'
  if (ep.kind === 'single') return `第${ep.episode}集`
  return '集数不明'
}

function itemLine(it, index, opts = {}) {
  const p = it.p || parseTitle(it.title)
  const tags = [
    kindText(p.episodes),
    opts.wantEpisode && p.episodes.kind === 'batch' ? `含第${opts.wantEpisode}集` : '',
    langText(p.langs),
    subTypeLabel(p.subType),
    p.quality.res ? `${p.quality.res}p` : '',
    p.quality.source,
    it.sourceLabel || '',
  ].filter(Boolean)
  const meta = [it.size, String(it.date || '').replace(/\//g, '-').slice(0, 7), ...tags]
    .filter(Boolean)
    .join(' · ')
  const magnet = opts.tracker ? `${it.magnet}${TRACKER}` : it.magnet
  // 磁力单独一行，前后都不放东西，方便长按复制
  return `${index}) ${it.title}\n   ${meta}\n   ${magnet}`
}

function preferText(prefKind, finished) {
  if (prefKind === 'batch') return '合集'
  if (prefKind === 'single') return finished === false ? '最新一集' : '单集'
  return '单集合集都行'
}

export function formatResult(result) {
  const { subject, intent, picked, relaxed, keyword, prefKind, episodeApplied } = result
  const lines = []

  if (subject) {
    const bits = [subject.platform || '动画']
    if (subject.date) bits.push(subject.date.slice(0, 4))
    if (subject.eps) bits.push(`全${subject.eps}话`)
    if (subject.finished === true) bits.push('已完结')
    else if (subject.finished === false) bits.push(subject.latestEp ? `连载中·更新到第${subject.latestEp}集` : '连载中')
    lines.push(`${subject.name}（${bits.join(' · ')}）`)
  } else {
    lines.push(`「${keyword}」`)
  }

  if (!picked || !picked.length) {
    lines.push(`${result.primaryLabel || '爱恋动漫'}上没搜到对得上的资源…要不换个译名再试试？`)
    return lines.join('\n')
  }

  const want = []
  if (intent.episode != null) want.push(`第${intent.episode}集`)
  want.push(
    intent.subLang === 'simp' ? '简中' : intent.subLang === 'trad' ? '繁中' : intent.subLang === 'both' ? '简繁' : '简繁都行',
  )
  want.push(subTypeLabel(intent.subType))
  if (intent.episode == null) want.push(preferText(prefKind, subject ? subject.finished : null))
  lines.push(`找「${want.join(' · ')}」`)

  const fromAlt = result.usedFromAlt && picked[0]
  if (fromAlt) {
    const pLabel = result.primaryLabel || '爱恋动漫'
    lines.push(`${pLabel}这会儿没给结果，下面来自「${picked[0].sourceLabel || picked[0].source}」`)
  }

  // 「集数」这层放没放宽已经单独说明了，别重复
  const relaxedList = [...new Set(relaxed || [])].filter(
    (x) => !(intent.episode != null && !episodeApplied && x === '集数'),
  )
  const relaxedText = relaxedList.length ? `（放宽了：${relaxedList.join('、')}）` : ''
  if (intent.episode != null && !episodeApplied) {
    lines.push(`没有单独的第${intent.episode}集${relaxedText}，下面这些合集里都含第${intent.episode}集：`)
  } else if (relaxedText) {
    lines.push(`没有完全符合的，放宽了：${relaxedList.join('、')}`)
  }
  lines.push('')

  picked.forEach((it, i) =>
    lines.push(
      itemLine(it, i + 1, {
        wantEpisode: episodeApplied ? null : intent.episode,
        tracker: Boolean(result.appendTracker),
      }),
    ),
  )

  if (result.bili) {
    const b = result.bili
    lines.push('', `B站有正版：${b.title}${b.epsCount ? `（${b.epsCount}集）` : ''} ${b.mediaUrl || b.url}`)
  }
  if (subject && subject.url) lines.push('', `番组资料 ${subject.url}`)
  return lines.join('\n')
}

export function createFinder({ proxy = '', log = () => {}, bangumi, kisssub, srcs = null, adultSrcs = null, bili = null, moegirl, defaults = () => ({}) }) {
  /**
   * @param {object} query
   * @param {string} query.title            番名（必填）
   * @param {number|null} [query.episode]   只看这一集
   * @param {'any'|'simp'|'trad'|'both'} [query.subLang]
   * @param {'any'|'hard'|'soft'|'ext'} [query.subType]
   * @param {'auto'|'batch'|'single'} [query.prefer]
   * @param {number} [query.limit]
   */
  async function find(query) {
    const s = defaults() || {}
    const title = String(query.title || '').trim()
    if (!title) return { ok: false, text: '得给我一个番名才行。' }

    const intent = {
      episode:
        query.episode == null || query.episode === '' ? null : Number.isFinite(Number(query.episode)) ? Number(query.episode) : null,
      subLang: query.subLang && query.subLang !== 'any' ? query.subLang : s.defaultSubLang || 'simp',
      subType: query.subType && query.subType !== 'any' ? query.subType : s.defaultSubType || 'ext',
      prefer: query.prefer || 'auto',
    }
    const limit = Math.max(1, Math.min(6, Number(query.limit || s.maxResults || 3)))

    // 「剧场版 / 总集篇」是修饰词，不该当成番名的一部分去认番
    const movieHint = /剧场版|劇場版|总集篇|總集篇/.test(title)
    const baseTitle = title.replace(/剧场版|劇場版|总集篇|總集篇|特別篇|特别篇/g, '').trim() || title

    // 1) 认番
    let subject = null
    try {
      subject = await bangumi.resolve(baseTitle)
    } catch (e) {
      log('bgm 认番失败：' + (e && e.message))
    }

    // 2) 组装名字
    let names = []
    const keywords = []
    // 一个字母/一个字的番名（「K」「X」）在站内是拿不出来的：搜出去全是别的番。
    // 与其甩一屏乱七八糟的种子，不如直接说清楚要个更全的名字。
    if ([...baseTitle].length < 2) {
      const who = subject ? `bgm 那边是《${subject.name}》${subject.date ? `（${String(subject.date).slice(0, 4)}）` : ''}，` : ''
      return {
        ok: false,
        subject,
        intent,
        text: `${who}「${baseTitle}」就一个字母，站里搜出来全是别的番。给我个更全的名字吧（比如加上年份，或换个译名）。`,
      }
    }
    if (subject) {
      names = uniqStrings([subject.nameCn, subject.nameJa, baseTitle, ...(subject.names || [])])
      keywords.push(subject.nameCn || baseTitle, baseTitle)
      if (subject.nameJa) keywords.push(subject.nameJa)
      const latin = (subject.names || []).find((x) => /^[\x20-\x7e]{3,}$/.test(String(x)))
      if (latin) keywords.push(latin)
    } else {
      names = [baseTitle, title]
      keywords.push(baseTitle)
      // bgm 没条目时，问一下萌百拿到规范条目名，多一个说法去搜
      try {
        const pages = await moegirl.lookup(baseTitle, { limit: 3 })
        for (const p of pages.slice(0, 2)) {
          keywords.push(p.title)
          names.push(p.title)
        }
      } catch (e) {
        log('萌百兜底失败：' + (e && e.message))
      }
    }

    // 2.5) 顺便看看 B 站有没有正版（只给链接，不下载）
    let biliHit = null
    if (bili && typeof bili.check === 'function' && s.biliCheck !== false) {
      try {
        biliHit = await bili.check(names)
      } catch (e) {
        log('查 B 站正版失败：' + (e && e.message))
      }
    }

    // 3) 搜站：先用主源（爱恋动漫），它限流 / 打不开 / 没结果就换备选源
    const srcList = typeof srcs === 'function' ? srcs() : srcs
    const sources = (Array.isArray(srcList) && srcList.length ? srcList : [kisssub]).filter(Boolean)
    const primaryTried = sources.some((s) => s && s.id === 'kisssub')
    let items = []
    let lastErr = null
    let usedSource = null
    const primary = keywords[0]
    const secondary = keywords.find((k) => k && k !== primary)
    // 已经说了「里番」，就别再拿正片站试一遍了：白等几秒，还多是些不相干的番
    const adultAsked = Boolean(query.adult) || isAdultQuery(title)

    if (!adultAsked) {
      for (const src of sources) {
        if (!src || typeof src.search !== 'function') continue
        try {
          let rows = primary ? await src.search(primary) : []
          if (!rows.length && secondary) rows = await src.search(secondary)
          if (rows.length) {
            items = rows
            usedSource = src
            break
          }
        } catch (e) {
          lastErr = e
          log(`${src.label || src.id || '某个源'} 搜不了：${e && e.message}`)
        }
      }
    }

    // 3.5) 里番：正片站不会有的东西，单独走成人源（琉璃神社 / Sukebei）
    //      「里番/无修/R18」这种话一出现就别浪费正片站的次数；正片站空手而归时也来这儿兜一下。
    const adultList = (typeof adultSrcs === 'function' ? adultSrcs() : adultSrcs) || []
    const wantsAdult = adultAsked
    // 正片站「搜出东西了但一个都不是它」也算空手：蜜柑对「鬼父」会回一堆鬼灭之刃
    const normalRelevant = items.some((it) => {
      const t = String((it && it.title) || '')
      return names.some((n) => n && [...n].length >= 2 && t.includes(n)) || ([...baseTitle].length >= 2 && t.includes(baseTitle))
    })
    if (adultList.length && (wantsAdult || !normalRelevant) && s.adultSearch !== false) {
      // 里番站是按日文原名存档的：中文译名经常一个都对不上（「黑兽」在 Sukebei 是 0 条，
      // 「黒獣」是 6 条）。所以把 bgm 给的别名拆成几种写法，每个源按自己的语言习惯依次试。
      // bgm 的正式名/别名排前面，用户随口说的中文名放最后（里番站多半不认）
      const adultNamePool = uniqStrings([
        ...(subject ? [subject.nameJa, subject.nameCn, ...(subject.names || [])] : []),
        baseTitle,
      ])
      const variants = adultVariants(adultNamePool)
      const adultLimit = Math.max(3, Math.min(6, limit + 2))
      const tasks = adultList
        .filter((src) => src && typeof src.search === 'function')
        .map(async (src) => {
          const budget = ADULT_BUDGET[src.id] || ADULT_SOURCE_TIMEOUT
          const deadline = Date.now() + budget
          for (const kw of orderAdultVariants(variants)) {
            const left = deadline - Date.now()
            if (left < 1500) break
            let rows = []
            try {
              rows = (await withTimeout(src.search(kw), left, `${src.label || src.id} 超时`)) || []
            } catch (e) {
              lastErr = e
              log(`${src.label || src.id} 搜不了（${kw}）：${e && e.message}`)
              break
            }
            if (rows.length) {
              log(`里番命中：${src.label || src.id} / ${kw} → ${rows.length} 条`)
              return { source: src, keyword: kw, rows }
            }
          }
          return null
        })
      const hits = (await Promise.all(tasks)).filter(Boolean)
      // 用户定的规矩：里番不挑简繁 / 内嵌外挂 / 合集，搜到什么给什么，多的按做种数排
      const seen = new Set()
      const adultRows = []
      for (const hit of hits) {
        for (const r of hit.rows) {
          if (!r || !r.hash || seen.has(r.hash)) continue
          seen.add(r.hash)
          adultRows.push(r)
        }
      }
      adultRows.sort((a, b) => (Number(b.seeders) || 0) - (Number(a.seeders) || 0))
      // 按做种数排会让琉璃神社（没做种数据）永远垫底被挤出榜单，
      // 所以每个出了结果的源至少保一条，剩下的再按做种数补。
      const picked = []
      const taken = new Set()
      const take = (r) => {
        if (!r || taken.has(r.hash)) return false
        taken.add(r.hash)
        picked.push(r)
        return true
      }
      for (const hit of hits) {
        const best = hit.rows.find((r) => r && r.hash && !taken.has(r.hash))
        take(best)
      }
      for (const r of adultRows) {
        if (picked.length >= adultLimit) break
        take(r)
      }
      const adultSource = { label: uniqStrings(hits.map((h) => h.source.label || h.source.id)).join(' / ') }
      if (picked.length) {
        const result = {
          ok: true,
          adult: true,
          fallback: !wantsAdult,
          subject,
          intent,
          picked,
          appendTracker: Boolean(s.appendTracker),
          keyword: baseTitle,
          sourceLabel: adultSource.label || '里番源',
        }
        result.text = formatAdult(result)
        return result
      }
      if (wantsAdult) {
        return {
          ok: false,
          adult: true,
          subject,
          intent,
          text: `里番这边也没搜到「${baseTitle}」…琉璃神社和 Sukebei 都试了（${variants.length} 种写法：中文名 / 日文名 / 罗马字）。里番站只认日文原名，「黑兽」得搜「黒獣」，给个原名再试。`,
        }
      }
    }

    if (!items.length) {
      const msg = String((lastErr && lastErr.message) || '')
      const tried = sources.map((x) => x.label || x.id).filter(Boolean).join('、')
      if (/429|限流/.test(msg)) {
        return { ok: false, subject, intent, text: `几个资源站这会儿都在限流（${tried}），过半小时再来问我吧。` }
      }
      return {
        ok: false,
        subject,
        intent,
        text: `没搜到「${subject ? subject.name : title}」的资源（连了 ${tried}）…换个译名或者给个更全的名字试试。`,
      }
    }

    // 4) 挑
    const wantedSeason = seasonNumber(title)
    const pickedResult = selectBest(items, {
      title: baseTitle,
      names,
      episode: intent.episode,
      subLang: intent.subLang,
      subType: intent.subType,
      prefer: intent.prefer,
      finished: subject ? subject.finished : null,
      latestEp: subject ? subject.latestEp : 0,
      eps: subject ? subject.eps : 0,
      // 用户点名了第几季就以他为准；没点名就用 bgm 认出来的那一季
      season: wantedSeason > 1 ? wantedSeason : seasonNumber(subject ? subject.name : baseTitle),
      movieHint,
      limit,
    })

    // 5) 有的源（ACG.RIP）列表页不给磁力，只有选中了才去换种子算 hash
    const picked = pickedResult.items
    for (const it of picked) {
      if (it.magnet) continue
      const src = sources.find((x) => x && x.id === it.source)
      if (src && typeof src.magnetFor === 'function') {
        try {
          const m = await src.magnetFor(it)
          if (m) it.magnet = m
        } catch (e) {
          log('取磁力失败：' + (e && e.message))
        }
      }
    }
    const usable = picked.filter((it) => it.magnet)
    if (!usable.length) {
      return { ok: false, subject, intent, text: '找到了条目但没取到磁力链接，换部番或者过会儿再试试。' }
    }

    const result = {
      ok: true,
      subject,
      intent,
      picked: usable,
      relaxed: pickedResult.relaxed,
      prefKind: pickedResult.prefKind,
      episodeApplied: pickedResult.episodeApplied,
      appendTracker: Boolean(s.appendTracker),
      primaryTried,
      primaryLabel: (sources[0] && (sources[0].label || sources[0].id)) || '爱恋动漫',
      usedFromAlt: Boolean(usedSource && sources[0] && usedSource.id !== sources[0].id),
      bili: biliHit,
      keyword: subject ? subject.name : baseTitle,
    }
    result.text = formatResult(result)
    return result
  }

  return { find }
}
