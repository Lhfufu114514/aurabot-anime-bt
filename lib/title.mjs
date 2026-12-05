// lib/title.mjs —— 从发布标题里读出：单集/合集、集数、简繁、内嵌/内封/外挂、分辨率、来源
//
// 爱恋动漫的标题是各家字幕组 / 压制组自己起的，风格不统一，实测样本：
//   [SAIO-Raws] 物语系列 化物语 Bakemonogatari 1-15 [BD 1920x1080 HEVC-10bit][简繁内封字幕]
//   【喵萌奶茶屋】[葬送的芙莉蓮 / Sousou no Frieren][29-38][BDRip][1080p][繁日雙語]
//   [Bakemonogatari 化物语][BDRip][1080P][1-15][FIN][MP4+ASS][BIG5]
//   【华盟字幕社】[化物语][BDRIP][全六卷1-15话+特典][1080p][简繁字幕外挂]
//   [7³ACG] 葬送的芙莉莲 S01 | 01-28+SPx11 [简繁字幕] BDrip 1080p x265
// 所以这里只做"够用"的启发式，读不出来就老实标 unknown，不硬猜。

const FULLWIDTH = /[\uFF01-\uFF5E]/g

/** 全角转半角、去零宽字符 */
export function halfWidth(input) {
  return String(input == null ? '' : input)
    .replace(/\u3000/g, ' ')
    .replace(/[\u200b-\u200f\uFEFF]/g, '')
    .replace(FULLWIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
}

/** 用于"像不像同一部番"的比较：去空白、小写 */
export function norm(input) {
  return halfWidth(input)
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, '')
}

function cjkOnly(input) {
  return (halfWidth(input).match(/[\u3400-\u9fff\u3040-\u30ff]+/g) || []).join('')
}

function bigrams(s) {
  const out = []
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2))
  return out
}

/**
 * 标题和一组番名（中日文、简繁、别名）的匹配度。
 * @returns {number} 0 ~ 1
 */
export function nameScore(title, names = []) {
  const t = norm(cjkOnly(title))
  if (!t) return latinScore(title, names)
  let best = 0
  for (const raw of names) {
    const n = norm(cjkOnly(raw))
    if (!n) continue
    // 两个字的片名只在完全相同时才算（否则「孤独」会去匹配「孤独摇滚」）
    if (n.length === 2) {
      if (t === n) best = 1
      continue
    }
    if (n.length < 3) continue
    if (t.includes(n)) {
      best = Math.max(best, 1)
      continue
    }
    // 候选名字比输入长、而且输入正好是它的开头：多半是另一部（海贼王 → 海贼王女）
    if (n.length > t.length && n.startsWith(t)) continue
    const nb = bigrams(n)
    if (!nb.length) continue
    let hit = 0
    for (const b of nb) if (t.includes(b)) hit++
    const ratio = hit / nb.length
    // 半对得上的情况（简繁差异，比如 化物语 / 化物語、芙莉莲 / 芙莉蓮）：
    // 要求前两个字还在，避免把「伪物语」当成「化物语」
    if (ratio >= 0.5 && t.includes(n.slice(0, 2))) best = Math.max(best, 0.5 + ratio * 0.4)
  }
  return best
}

/**
 * 纯英文番名（「Monster」「K」「Trigun」）没法用中日文二元组比，单独走一条路。
 * 只有在中日文那边完全没得比的时候才用。
 */
function latinScore(title, names = []) {
  const t = norm(title).replace(/[^a-z0-9]+/g, ' ').trim()
  if (!t) return 0
  let best = 0
  for (const raw of names) {
    const n = norm(raw).replace(/[^a-z0-9]+/g, ' ').trim()
    if (!n) continue
    if (n === t) {
      best = 1
      continue
    }
    // 「K」不该认成「K MISSING KINGS」：候选比输入长、又以输入开头，当另一部
    if (n.length > t.length && n.startsWith(t)) continue
    if (t.length >= 4 && n.includes(t)) best = Math.max(best, 0.8)
    else if (n.length >= 4 && t.includes(n)) best = Math.max(best, 0.9)
  }
  return best
}

/**
 * 第几季：第二季 / 第2部分 / Season 2 / S02 / 2nd Season；没有季标记算 1，最终季算 99。
 * 认番和排序都要用：用户没点名第几季时，别把第二季当成第一季。
 */
export function seasonNumber(s) {
  const t = halfWidth(s)
  if (/最终季|最終季|最终章|完結編|完结篇|final\s*season/i.test(t)) return 99
  const map = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  let m = t.match(/第\s*([一二两三四五六七八九]|[2-9])\s*[季期部篇]/)
  if (m) return map[m[1]] || Number(m[1]) || 1
  // 「无职转生 3期」这种不带「第」的
  m = t.match(/(?:^|[^\d])\s*([2-9]|[一二三四五六七八九])\s*[期季](?![\d])/)
  if (m) return map[m[1]] || Number(m[1]) || 1
  m = t.match(/(?:season|シーズン)\s*([2-9])/i) || t.match(/\bs0?([2-9])\b/i)
  if (m) return Number(m[1])
  m = t.match(/([2-9])\s*(?:nd|rd|th)\s*season/i)
  if (m) return Number(m[1])
  return 1
}

/**
 * 更松的匹配：只比二元组重合度，不要求开头两个字一致。
 * 给「片名看着对不上、但八成是同一部」的兜底用（简繁前缀不同的情况）。
 * @returns {number} 0 ~ 1
 */
export function bigramScore(title, names = []) {
  const t = norm(cjkOnly(title))
  if (!t) return 0
  let best = 0
  for (const raw of names) {
    const n = norm(cjkOnly(raw))
    if (n.length < 2) continue
    if (t.includes(n)) return 1
    const nb = bigrams(n)
    if (!nb.length) continue
    let hit = 0
    for (const b of nb) if (t.includes(b)) hit++
    best = Math.max(best, hit / nb.length)
  }
  return best
}

/**
 * 去掉会干扰集数识别的画质/编码/年份/体积噪音。
 * 注意只删"词"，不删整个方括号——[BD全六卷1-15话] 这种括号里既有 BD 又有集数区间。
 */
function stripNoise(s) {
  return s
    .replace(/\b\d{3,4}\s*[pPiI]\b/g, ' ')
    .replace(/\b\d{3,4}\s*[x×]\s*\d{3,4}\b/g, ' ')
    .replace(/\b(?:x26[45]|h\.?26[45]|hevc|avc|av1|10bit|8bit|hi10p|aac|flac|opus|mp4|mkv|bdrip|bdremux|web-?rip|web-?dl|hdtv|blu-?ray|bd)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s?(?:gb|mb|tb|kb)\b/gi, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
}

/**
 * 集数信息。
 * @returns {{kind:'batch'|'single'|'unknown', from?:number, to?:number, episode?:number, label?:string}}
 */
export function parseEpisodes(rawTitle) {
  const s = stripNoise(halfWidth(rawTitle))

  // 1) 区间：1-15 / 01~28 / 1-15+SP / Vol.1-6
  const rangeRe = /(?:^|[^\d])(\d{1,3})\s*[-~〜～至]\s*(\d{1,3})(?![\d])/g
  let m
  while ((m = rangeRe.exec(s))) {
    const from = Number(m[1])
    const to = Number(m[2])
    if (from >= 1 && to > from && to <= 400) {
      return { kind: 'batch', from, to, label: `${from}-${to}` }
    }
  }

  // 2) 全N话 / 全N卷 / 共N集（也认「全六卷」这种中文数字）
  const allRe = /(?:全|共)\s*([一二两三四五六七八九十\d]{1,3})\s*[话話集卷]/g
  if ((m = allRe.exec(s))) {
    const to = cnNumber(m[1])
    if (to != null && to >= 1 && to <= 400) return { kind: 'batch', from: 1, to, label: `全${to}话` }
  }

  // 3) 单集标记
  const singles = []
  const push = (n) => {
    const v = Number(n)
    if (v >= 0 && v <= 400) singles.push(v)
  }
  for (const re of [
    /第\s*(\d{1,3})\s*[话話集回]/g,
    /[\s[(（]\s*(\d{1,3})(?:v\d)?\s*[\])）]/g,
    /\bep?\.?\s*0*(\d{1,3})\b/gi,
    /\b(\d{1,2})v\d\b/gi,
    /(?:^|[\s_\-|])(\d{1,2})\s*[话話集]/g,
  ]) {
    re.lastIndex = 0
    while ((m = re.exec(s))) push(m[1])
  }
  if (singles.length) {
    const ep = Math.max(...singles)
    return { kind: 'single', episode: ep, label: `第${ep}集` }
  }

  // 4) 只有"合集"这类字眼，不知道范围
  if (/合集|集合|全集|捆绑|整合|complete|batch|season\s*pack/i.test(s)) {
    return { kind: 'batch', from: 1, to: null, label: '合集' }
  }

  // 5) 第N卷 / Vol.N：按卷算合集
  if (/第\s*\d+\s*[卷季]|vol\.?\s*\d+/i.test(s)) {
    return { kind: 'batch', from: 1, to: null, label: '按卷' }
  }

  return { kind: 'unknown' }
}

/** 字幕语言：返回 { simp, trad, jp, en } */
export function parseSubLangs(rawTitle) {
  const s = halfWidth(rawTitle).toLowerCase()
  const simp =
    /(简体|简中|简日|简繁|简英|简体中文|簡體|簡中|簡日|簡繁|\bchs\b|\bgb\b|\bsc\b|gb\/big5)/i.test(s)
  const trad =
    /(繁体|繁中|繁日|繁简|简繁|繁体中文|繁體|繁中|繁日|繁簡|簡繁|\bcht\b|\bbig5\b|\btc\b|正体)/i.test(s)
  const jp = /(日语|日文|日中|中日|简日|繁日|日英|双语|雙語|\bjpn?\b)/i.test(s)
  const en = /(英语|英文|中英|\beng\b)/i.test(s)
  // 「中日双语」没说简繁：中文默认按简体算
  const bilingual = /(双语|雙語|中日|日中|简日|繁日)/i.test(s)
  return { simp: simp || (bilingual && !trad), trad: trad, jp, en }
}

/** 字幕形态：hard 内嵌 / soft 内封 / ext 外挂 / none 无字幕 / unknown */
export function parseSubType(rawTitle) {
  const s = halfWidth(rawTitle)
  if (/无字幕|無字幕|生肉|熟肉|no\s*sub|nosub/i.test(s)) return 'none'
  if (/内嵌|硬字幕|硬sub|hardsub/i.test(s)) return 'hard'
  if (/内封|内挂|软字幕|軟字幕|softsub/i.test(s)) return 'soft'
  if (/外挂|外掛|外挂字幕|外掛字幕|字幕外挂|字幕外掛|extsub|\+ass\b|ass字幕|附字幕|字幕附/i.test(s)) return 'ext'
  if (/字幕|sub\b/i.test(s)) return 'unknown'
  return 'unknown'
}

/** 画质/来源/压制组 */
export function parseQuality(rawTitle) {
  const s = halfWidth(rawTitle)
  const resM =
    s.match(/\b(2160|1440|1080|720|480)[pi]\b/i) ||
    s.match(/\b\d{3,4}\s*[x×]\s*(2160|1440|1080|720|480)\b/i) ||
    s.match(/\b(4k)\b/i)
  let res = resM ? (resM[1].toLowerCase() === '4k' ? '2160' : resM[1]) : ''
  if (!res && /bdremux|bd-?rip|blu-?ray|蓝光|bd\b/i.test(s)) res = ''
  let source = ''
  if (/bdremux|blu-?ray|蓝光|bd-?rip|\bbd\b/i.test(s)) source = 'BD'
  else if (/web-?(?:rip|dl)|webrip/i.test(s)) source = 'WEB'
  else if (/hdtv|tvrip|tv-?rip/i.test(s)) source = 'TV'
  const tenbit = /10bit|hi10p|10\s*bit/i.test(s)
  const group = (s.match(/^\s*[【\[]([^】\]]{2,20})[】\]]/) || [])[1] || ''
  return { res, source, tenbit, group: group.trim() }
}

/** 一条结果的完整标签 */
export function parseTitle(title) {
  const raw = String(title || '').trim()
  const episodes = parseEpisodes(raw)
  const langs = parseSubLangs(raw)
  const subType = parseSubType(raw)
  const quality = parseQuality(raw)
  return { raw, episodes, langs, subType, quality }
}

const SUBTYPE_LABEL = { hard: '内嵌', soft: '内封', ext: '外挂', none: '无字幕', unknown: '字幕不明', any: '不限' }
export const subTypeLabel = (t) => SUBTYPE_LABEL[t] || '字幕?'

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

/** 把「第一集」「十二话」「二十一」这类中文数字转成阿拉伯数字；转不动就返回 null */
export function cnNumber(input) {
  const s = String(input || '').trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  if (s === '十') return 10
  if (s.length === 1) return s in CN_NUM ? CN_NUM[s] : null
  const m = s.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/)
  if (m) {
    const tens = m[1] ? CN_NUM[m[1]] : 1
    const ones = m[2] ? CN_NUM[m[2]] : 0
    return tens * 10 + ones
  }
  return null
}
