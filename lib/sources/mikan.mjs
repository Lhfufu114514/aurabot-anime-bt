// lib/sources/mikan.mjs —— 蜜柑计划（mikanani.me）备用源
//
// 为什么选它：国内能直连、有官方 RSS 接口、不挑请求头、内容跟爱恋动漫高度重叠（同一批字幕组发布），
// 而且是 XML 不用解 HTML，稳。列表页给的是种子下载链接，但链接里那段 40 位 hash 就是 BTIH。
//
// 接口：https://mikanani.me/RSS/Search?searchstr=<关键词>

import { request, UA, sleep } from '../http.mjs'
import { magnetOf } from '../kisssub.mjs'

const BASE = 'https://mikanani.me'
const HEADERS = {
  'user-agent': UA,
  accept: 'application/rss+xml,application/xml,text/xml,*/*',
  'accept-language': 'zh-CN,zh;q=0.9',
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
    .replace(/\s+/g, ' ')
    .trim()
}

function fmtSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let u = 0
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`
}

export function parseRss(xml) {
  const out = []
  const text = String(xml || '')
  for (const m of text.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1]
    const title = decodeXml((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')
    if (!title) continue
    const link = decodeXml((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '')
    const hash = ((link.match(/Episode\/([0-9a-fA-F]{40})/) || [])[1] || '').toLowerCase()
    const desc = decodeXml((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '')
    const sizeText = (desc.match(/\[([\d.]+\s?[KMGT]B)\]/) || [])[1] || ''
    const lenBytes = (block.match(/<contentLength>(\d+)<\/contentLength>/) || [])[1] || ''
    const pub = (block.match(/<pubDate>([^<]+)<\/pubDate>/) || [])[1] || ''
    const torrentUrl = (block.match(/<enclosure[^>]*url="([^"]+)"/) || [])[1] || ''
    let date = ''
    const dm = pub.match(/(\d{4})-(\d{2})-(\d{2})/)
    if (dm) date = `${dm[1]}/${dm[2]}/${dm[3]}`
    out.push({
      id: hash || link,
      hash,
      title,
      category: '动画',
      size: sizeText || fmtSize(lenBytes),
      date,
      url: link,
      magnet: hash ? magnetOf(hash) : '',
      torrentUrl,
      source: 'mikan',
      sourceLabel: '蜜柑',
    })
  }
  return out
}

export function createMikan({ proxy = '', log = () => {} } = {}) {
  let lastRequestAt = 0
  const cache = new Map()
  const TTL = 10 * 60 * 1000
  const MIN_INTERVAL = 1500

  async function search(keyword) {
    const kw = String(keyword || '').trim()
    if (!kw) return []
    const hit = cache.get(kw.toLowerCase())
    if (hit && Date.now() - hit.at < TTL) return hit.rows

    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - Date.now())
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()

    const r = await request(`${BASE}/RSS/Search?searchstr=${encodeURIComponent(kw)}`, {
      headers: HEADERS,
      proxy,
      timeoutMs: 15000,
      retries: 1,
    })
    if (r.status !== 200) throw new Error(`蜜柑返回 HTTP ${r.status}`)
    const rows = parseRss(r.text)
    if (rows.length) cache.set(kw.toLowerCase(), { at: Date.now(), rows })
    return rows
  }

  return { id: 'mikan', label: '蜜柑', search }
}
