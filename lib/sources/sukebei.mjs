// lib/sources/sukebei.mjs —— Sukebei（nyaa 的成人区）备用源
//
// 为什么选它：nyaa 家的 RSS 接口几十年没变过，直连不用梯子、不用挑战、不挑请求头；
// 而且 `<nyaa:infoHash>` 直接把 BTIH 给你，不用再下种子算。正常番剧在 nyaa，
// 里番/同人在它的姊妹站 sukebei。
//
// 接口：https://sukebei.nyaa.si/?f=0&c=0_0&q=<关键词>&page=rss
// 只留 1_1（Art - Anime）：1_2~1_5 是同人志/游戏/漫画/图包，2_* 是真人，都不该混进来。

import { request, UA, sleep } from '../http.mjs'
import { magnetOf } from '../kisssub.mjs'
import { filterTitles } from '../adult.mjs'

const BASE = 'https://sukebei.nyaa.si'
const HEADERS = {
  'user-agent': UA,
  accept: 'application/rss+xml,application/xml,text/xml,*/*',
  'accept-language': 'ja,en;q=0.8,zh-CN;q=0.7',
  'accept-encoding': 'identity',
}

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseSukebei(xml) {
  const out = []
  const text = String(xml || '')
  for (const m of text.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1]
    const grab = (tag) => decodeXml((block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1] || '')
    const title = grab('title')
    if (!title) continue
    const catId = grab('nyaa:categoryId')
    if (catId && !catId.startsWith('1_1')) continue
    const hash = grab('nyaa:infoHash').toLowerCase()
    if (!/^[0-9a-f]{40}$/.test(hash)) continue
    const size = grab('nyaa:size')
    const seeders = Number(grab('nyaa:seeders')) || 0
    const pub = grab('pubDate')
    let date = ''
    const d = pub.match(/(\d{4})\s+(\w{3})\s+(\d{1,2})/)
    if (d) {
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(d[2]) + 1
      if (mon) date = `${d[1]}/${String(mon).padStart(2, '0')}/${String(d[3]).padStart(2, '0')}`
    }
    const url = grab('guid')
    out.push({
      id: hash,
      hash,
      title,
      category: '里番',
      size,
      date,
      url,
      magnet: magnetOf(hash),
      seeders,
      adult: true,
      source: 'sukebei',
      sourceLabel: 'Sukebei',
    })
  }
  return out
}

export function createSukebei({ proxy = '', log = () => {} } = {}) {
  let lastRequestAt = 0
  const cache = new Map()
  const TTL = 10 * 60 * 1000
  const MIN_INTERVAL = 2000

  async function search(keyword) {
    const kw = String(keyword || '').trim()
    if (!kw) return []
    const hit = cache.get(kw.toLowerCase())
    if (hit && Date.now() - hit.at < TTL) return hit.rows

    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - Date.now())
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()

    const url = `${BASE}/?f=0&c=0_0&q=${encodeURIComponent(kw)}&page=rss`
    const r = await request(url, { headers: HEADERS, proxy, timeoutMs: 20000, retries: 1 })
    if (r.status !== 200) throw new Error(`Sukebei 返回 HTTP ${r.status}`)
    const { rows, dropped } = filterTitles(parseSukebei(r.text))
    if (dropped) log(`Sukebei：挡掉 ${dropped} 条幼女向标签`)
    if (rows.length) cache.set(kw.toLowerCase(), { at: Date.now(), rows })
    return rows
  }

  return { id: 'sukebei', label: 'Sukebei', adult: true, search }
}
