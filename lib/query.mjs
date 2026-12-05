// lib/query.mjs —— 把主人随口说的一句话拆成结构化查询
//
// 目标：下面这些都能吃
//   化物语
//   化物语 第一集 繁中 内嵌字幕
//   帮我找一下葬送的芙莉莲 合集 简中 外挂
//   孤独摇滚第3话
//   /番剧 药屋少女的呢喃 第12集
// 拆不出来的部分原样当番名（宁可多带几个字去搜，也不要把番名吃掉）。

import { cnNumber, halfWidth } from './title.mjs'

const SUB_LANG = [
  { re: /(简繁|繁简|简繁双语|双语|雙語)/, v: 'both' },
  { re: /(简中|简体中文|简体|簡體|简日|簡中|\bchs\b|\bgb\b)/, v: 'simp' },
  { re: /(繁中|繁体中文|繁体|繁體|繁日|\bcht\b|\bbig5\b)/, v: 'trad' },
]

const SUB_TYPE = [
  { re: /(内嵌|硬字幕|硬sub)/, v: 'hard' },
  { re: /(内封|软字幕|软sub)/, v: 'soft' },
  { re: /(外挂|外掛|外挂字幕|外掛字幕|ass字幕)/, v: 'ext' },
]

// 「里番 / 无修 / R18」是分类标记，不是番名的一部分：「找一下里番鬼父」要把标记剥掉再去搜
const ADULT_MARK = /(里番|裏番|肉番|无修|無修|无码|無碼|r18|18禁|エロ|成人向)/i
const ADULT_MARK_G = new RegExp(ADULT_MARK.source, 'gi')

export const PREFER = [
  { re: /(合集|全集|打包|整季|整合|合辑)/, v: 'batch' },
  { re: /(单集|这一集|这一话|这集|这集资源)/, v: 'single' },
]

// 只删"整段就是请求用语"的部分，绝不动番名中间的「的」（葬送的芙莉莲、药屋少女的呢喃）
const LEAD_WORDS =
  /^(?:帮我|帮忙|麻烦你|麻烦|请|给我|我要|我想|想看|的|找一下|找一找|找找|找|搜一下|搜搜|搜|求一下|求|有没有|有木有|来一个|来一份|来个|来份|来点|整点|找点)+/
const TAIL_WORDS =
  /(?:的|啦|吗|呢|啊|呀|谢谢|一下|一份|资源|磁力链接|磁力|磁链|种子|下载链接|下载|番剧|动画片|动画|动漫|新番|老番|字幕|合集|全集|打包)+$/

function cleanTitle(s) {
  return halfWidth(s)
    .replace(/[，。！？、~～·:：;；"'“”‘’()（）【】\[\]<>《》/\\|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// 只在"真的在点单"的位置切开。
// 前面必须是句首、标点，或者「帮我 / 给我 / 你 / 我」这类——
// 不然「寻找失去的未来」会被切成「失去的未来」。
const TRIGGER =
  /(?:^|[\s，。！？、,.;；:：]|帮我|帮忙|麻烦.{0,4}?|帮.{0,4}?|请|给我|你|我)(?:找一下|找一找|找找|找|搜一下|搜搜|搜|求一下|求|有没有|有木有|来一个|来一份|来个|来份)/

/**
 * 从一句话里挖出番名。
 * 「测试一下你的新功能，帮我找一下三颗星的彩色冒险的合集资源」→「三颗星的彩色冒险」
 */
export function extractTitle(text) {
  let s = String(text || '')
  const m = s.match(TRIGGER)
  if (m) {
    s = s.slice(m.index + m[0].length)
    s = s.replace(/^(?:一下|一个|一份|个|份|点|些|的)/, '')
  }
  // 一句话里说了好几件事：取最后一段（番名通常在最后）
  const parts = s
    .split(/[，。！？,;；]/)
    .map((x) => x.trim())
    .filter(Boolean)
  if (parts.length > 1) s = parts[parts.length - 1]
  for (let i = 0; i < 3; i++) {
    s = s.replace(LEAD_WORDS, '').replace(TAIL_WORDS, '').trim()
  }
  return cleanTitle(s)
}

/** 像不像一个番名——私聊自动接管前用它把"整句话"挡掉，宁可不接管也别找错 */
export function looksLikeTitle(title) {
  const s = String(title || '').trim()
  // 《K》这种一个字母的番名是真有的，别按字数一刀切
  if (s.length < 2 && !/^[A-Za-z0-9]$/.test(s)) return false
  if (s.length > 30) return false
  if (/[，。！？、,;；]/.test(s)) return false
  if (/(资源|磁力|磁链|种子|合集|全集|帮我|帮忙|找一下|搜一下|来一份|来一个|有没有|测试|一下|功能|试试)/.test(s)) return false
  if (/^(找|搜|求|帮)/.test(s)) return false
  return true
}

/**
 * @param {string} input
 * @returns {{title:string, episode:number|null, subLang:'any'|'simp'|'trad'|'both', subType:'any'|'hard'|'soft'|'ext', prefer:'auto'|'batch'|'single'}}
 */
export function parseQuery(input) {
  let s = halfWidth(input || '')
  const out = {
    title: '',
    episode: null,
    subLang: 'any',
    subType: 'any',
    prefer: 'auto',
  }
  // 「里番」这种分类标记：记下来，但从番名里剥掉（不然拿去搜是搜不到的）
  if (ADULT_MARK.test(s)) {
    out.adult = true
    s = s.replace(ADULT_MARK_G, ' ')
  }

  // 集数：第X集 / 第X话 / EP05 / 05集
  let m = s.match(/第\s*([一二两三四五六七八九十百零\d]{1,4})\s*[集话話回]/)
  if (m) {
    const n = cnNumber(m[1])
    if (n != null && n > 0) {
      out.episode = n
      s = s.replace(m[0], ' ')
    }
  }
  if (out.episode == null) {
    m = s.match(/\bep?\.?\s*0*(\d{1,3})\b/i) || s.match(/[Ee][Pp]?\s*0*(\d{1,3})/)
    if (m) {
      out.episode = Number(m[1])
      s = s.replace(m[0], ' ')
    }
  }
  if (out.episode == null) {
    m = s.match(/(?:^|[\s,，])0*(\d{1,3})\s*[集话話](?=$|[\s,，])/)
    if (m) {
      out.episode = Number(m[1])
      s = s.replace(m[0], ' ')
    }
  }

  for (const { re, v } of SUB_LANG) {
    if (re.test(s)) {
      out.subLang = v
      s = s.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), ' ')
      break
    }
  }
  for (const { re, v } of SUB_TYPE) {
    if (re.test(s)) {
      out.subType = v
      s = s.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), ' ')
      break
    }
  }
  for (const { re, v } of PREFER) {
    if (re.test(s)) {
      out.prefer = v
      s = s.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), ' ')
      break
    }
  }

  out.title = extractTitle(s)
  return out
}

// ---------- 什么时候该由模块直接接管一条消息（0 token 的快捷通道） ----------

const RES = /(资源|磁力|磁链|種子|种子|下载|合集|整季)/
const ASK = /(找|搜|求|要|来|有|给我|帮我)/
// 「有化物语的磁力吗」「有没有黑礁的种子」——把「有」后面的番名单独拎出来，
// 不然「有」会连着番名一起被当成名字（「有顶天家族」这种番名又不能被切掉）。
const HAVE = /^有(?:没有|木有)?\s*(.+?)\s*的?\s*(?:资源|磁力|磁链|種子|种子|下载|合集)/
// 群里开了窗口之后，大家一般就一句「找一下黑礁」，不会带「资源/磁力」。
// 但「有没有」不收：聊天里「有没有人打游戏」也会被当成点单，得靠后面的「资源/磁力」才认。
const DIRECT =
  /^(?:帮我|给我|麻烦|请)?\s*(找一下|找一找|找找|找|搜一下|搜搜|搜|求一下|求|来一个|来一份|来个|来份)\s*[：:]?\s*(.+)$/
// 指代/口语开头的一律不当番名：「找一下他刚说的那个」
const NOT_TITLE = /^(他|她|它|我|你|您|这|那|谁|什么|啥)/

/**
 * 像不像在点单找番。是就返回结构化查询，不是返回 null。
 * 只接手「番名很干净」的情况：整句剥不干净（比如「测试一下你的新功能，帮我找一下…」）
 * 虽然有动词，剥完还是像整句话，就交给模型按上下文判断——宁可不动手也别找错番。
 * @returns {ReturnType<typeof parseQuery>|null}
 */
export function detectFind(text) {
  const t = String(text || '').trim()
  if (!t || t.length > 60) return null
  const direct = t.match(DIRECT)
  // 「求个赛马娘」「找份黑礁」——量词留在尾巴上会变成番名的一部分
  const tail = direct ? direct[2].trim().replace(/^(?:个|份|下|点|些|的)\s*/, '') : ''
  if (direct && NOT_TITLE.test(tail)) return null
  const hasKeywords = RES.test(t) && ASK.test(t)
  // 「来点里番 鬼父」不带找/搜/资源，但只要说了里番就算点单
  const adultAsk = ADULT_MARK.test(t)
  if (!direct && !hasKeywords && !adultAsk) return null
  const have = !direct && t.match(HAVE)
  let q = parseQuery(direct ? tail : t)
  if (have && have[1]) q = { ...parseQuery(t), title: have[1].trim() }
  const query = q.title ? q : parseQuery(t)
  if (!query.title || !looksLikeTitle(query.title)) return null
  // 「来点里番」「有里番的资源吗」剥完只剩个分类词/量词，那不是番名
  if (/^(里番|裏番|肉番|无修|無修|r18|18禁|エロ|成人向|来点|整点|点|个|份|一部|几个)$/i.test(query.title)) return null
  return query
}
