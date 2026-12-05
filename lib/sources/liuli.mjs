// lib/sources/liuli.mjs —— 琉璃神社（hacg.me / liuli.app）成人源
//
// 站点本身挂了 Cloudflare，直连一律 `403 Just a moment...`，改 UA / 补 sec-fetch 都没用；
// 但它的文章页把 BTIH 以 40 位大写十六进制**明文写在正文里**（不是 JS 生成，也不是 iframe），
// 所以拿 r.jina.ai 当渲染代理读 HTML 就能取到 hash，不用在本机塞一个 Playwright。
//
// 代价：一次查询要 2 个 jina 请求（搜索页 + 前两篇文章页），慢（各 2~5s）且有每分钟限额，
// 所以只给「里番 / 成人向」这种正片站根本没有的需求用，且结果缓存 30 分钟。
//
// 搜索：https://www.hacg.me/wp/?s=<关键词>
// 文章：https://www.hacg.me/wp/<id>.html

import { request, UA, sleep } from '../http.mjs'
import { magnetOf } from '../kisssub.mjs'
import { filterTitles } from '../adult.mjs'

const SITE = 'https://www.hacg.me'
const JINA = 'https://r.jina.ai/'
const HEADERS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,text/plain,*/*',
  'x-return-format': 'html',
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
}

// 搜索结果页：文章链接 + 标题
export function parseSearchHtml(html) {
  const out = []
  const seen = new Set()
  const text = String(html || '')
  const re = /<a[^>]+href="(https?:\/\/(?:www\.)?hacg\.me\/wp\/(\d+)\.html)"[^>]*>([\s\S]{1,300}?)<\/a>/gi
  for (const m of text.matchAll(re)) {
    const url = m[1]
    const id = m[2]
    if (seen.has(id)) continue
    const title = decodeEntities(m[3])
    if (!title || title.length < 2) continue
    // 站点自己的导航/版权链接
    if (/^(首页|主页|琉璃神社|更多|下一篇|上一篇)/.test(title)) continue
    seen.add(id)
    out.push({ id, url, title })
  }
  return out
}

// 文章页：正文里的 40 位十六进制就是 infohash
export function parseHash(html) {
  const text = String(html || '')
  // 只认正文那一段，免得把评论区别人贴的 hash 当成这篇文章的
  const start = text.search(/<div class="entry-content">/i)
  let body = start >= 0 ? text.slice(start) : text
  const end = body.search(/<\/article>|<div id="comments"|class="comments-area"/i)
  if (end > 0) body = body.slice(0, end)
  const hit = /\b([0-9A-Fa-f]{40})\b/.exec(body)
  return hit ? hit[1].toLowerCase() : ''
}

export function createLiuli({ proxy = '', log = () => {} } = {}) {
  let lastRequestAt = 0
  const cache = new Map()
  const TTL = 30 * 60 * 1000
  const MIN_INTERVAL = 2000

  async function jina(url) {
    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - Date.now())
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
    const r = await request(JINA + url, { headers: HEADERS, proxy, timeoutMs: 45000, retries: 1 })
    if (r.status !== 200) throw new Error(`琉璃神社读不到（jina ${r.status}）`)
    return r.text
  }

  async function search(keyword) {
    const kw = String(keyword || '').trim()
    if (!kw) return []
    const hit = cache.get(kw.toLowerCase())
    if (hit && Date.now() - hit.at < TTL) return hit.rows

    const html = await jina(`${SITE}/wp/?s=${encodeURIComponent(kw)}`)
    const posts = parseSearchHtml(html).slice(0, 2)
    if (!posts.length) return []

    const rows = []
    for (const p of posts) {
      try {
        const page = await jina(p.url)
        const hash = parseHash(page)
        if (!hash) continue
        rows.push({
          id: hash,
          hash,
          title: p.title,
          category: '里番',
          size: '',
          date: '',
          url: p.url,
          magnet: magnetOf(hash),
          adult: true,
          source: 'liuli',
          sourceLabel: '琉璃神社',
        })
      } catch (e) {
        log(`琉璃神社文章页读不到：${e && e.message}`)
      }
      if (rows.length >= 3) break
    }

    const { rows: kept, dropped } = filterTitles(rows)
    if (dropped) log(`琉璃神社：挡掉 ${dropped} 条幼女向标签`)
    if (kept.length) cache.set(kw.toLowerCase(), { at: Date.now(), rows: kept })
    return kept
  }

  return { id: 'liuli', label: '琉璃神社', adult: true, search }
}
