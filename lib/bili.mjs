// lib/bili.mjs —— 查 B 站（哔哩哔哩）有没有这部番的正版
//
// 只说"有没有正版、在哪儿能看"，不下载、不碰盗版搬运视频。
// 接口是 B 站自己的搜索接口（不带 wbi 签名也能用），但**必须带 buvid3 这类 cookie**，
// 否则直接 412 "request was banned"——所以先访问一次首页把 cookie 拿下来，失效了再刷。
//
//   GET https://api.bilibili.com/x/web-interface/search/type
//       ?search_type=media_bangumi&keyword=<番名>

import { request, UA, sleep } from './http.mjs'
import { nameScore } from './title.mjs'

const BASE = 'https://api.bilibili.com'
const HOME = 'https://www.bilibili.com/'
const HEADERS = {
  'user-agent': UA,
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9',
  'accept-encoding': 'identity',
  referer: 'https://www.bilibili.com/',
}

function stripTags(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 从搜索结果里挑最像的那一条 */
export function pickBangumi(list, names) {
  let best = null
  let bestScore = 0
  for (const x of list || []) {
    const title = stripTags(x.title)
    if (!title) continue
    // 中配/国语版往后放一点（用户没提中配时，一般想看原声）
    const dub = /中配|國語|国语|普通话/.test(title) ? 0.2 : 0
    const s = nameScore(title, names) - dub
    if (s > bestScore) {
      bestScore = s
      best = x
    }
  }
  if (!best || bestScore < 0.3) return null
  const eps = Array.isArray(best.eps) ? best.eps : []
  const firstEp = eps.find((e) => e && e.url)
  return {
    mediaId: best.media_id,
    title: stripTags(best.title),
    url: firstEp ? firstEp.url : `https://www.bilibili.com/bangumi/media/md${best.media_id}`,
    mediaUrl: `https://www.bilibili.com/bangumi/media/md${best.media_id}`,
    epsCount: eps.length,
    seasonType: best.season_type_name || '',
    score: Number(best.score) || 0,
  }
}

export function createBili({ proxy = '', log = () => {} } = {}) {
  let cookie = ''
  let cookieAt = 0
  let lastRequestAt = 0
  const cache = new Map()
  const TTL = 24 * 3600 * 1000
  const MIN_INTERVAL = 2000

  async function refreshCookie(force = false) {
    if (!force && cookie && Date.now() - cookieAt < 6 * 3600 * 1000) return cookie
    try {
      const r = await request(HOME, {
        headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'zh-CN,zh;q=0.9' },
        proxy,
        timeoutMs: 12000,
        retries: 1,
      })
      const setCookies = r.headers && typeof r.headers['set-cookie'] !== 'undefined' ? r.headers['set-cookie'] : []
      const list = Array.isArray(setCookies) ? setCookies : [setCookies]
      const parts = list.map((c) => String(c).split(';')[0]).filter(Boolean)
      if (parts.length) {
        cookie = parts.join('; ')
        cookieAt = Date.now()
      }
    } catch (e) {
      log('拿 B 站 cookie 失败：' + (e && e.message))
    }
    return cookie
  }

  async function ask(keyword) {
    await refreshCookie()
    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - Date.now())
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
    const url = `${BASE}/x/web-interface/search/type?search_type=media_bangumi&keyword=${encodeURIComponent(keyword)}`
    const r = await request(url, {
      headers: { ...HEADERS, cookie },
      proxy,
      timeoutMs: 12000,
      retries: 0,
    })
    if (r.status === 412 || r.status === 403) {
      // cookie 过期或被风控，刷一次再来
      await refreshCookie(true)
      const r2 = await request(url, { headers: { ...HEADERS, cookie }, proxy, timeoutMs: 12000, retries: 0 })
      if (r2.status !== 200) throw new Error(`B 站返回 HTTP ${r2.status}`)
      return JSON.parse(r2.text)
    }
    if (r.status !== 200) throw new Error(`B 站返回 HTTP ${r.status}`)
    return JSON.parse(r.text)
  }

  /**
   * 查这部番在 B 站有没有正版。
   * @param {string[]} names 番名 + 别名（中文名、日文名都会试）
   * @returns {Promise<object|null>} { title, url, epsCount, seasonType } 或 null
   */
  async function check(names) {
    const kws = [...new Set((names || []).map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 3)
    if (!kws.length) return null
    const key = kws.join('|').toLowerCase()
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < TTL) return hit.value

    for (const kw of kws) {
      try {
        const j = await ask(kw)
        if (!j || j.code !== 0) continue
        const list = j.data && Array.isArray(j.data.result) ? j.data.result : []
        const picked = pickBangumi(list, names)
        if (picked) {
          cache.set(key, { at: Date.now(), value: picked })
          return picked
        }
      } catch (e) {
        log('B 站查正版失败：' + (e && e.message))
        break
      }
    }
    cache.set(key, { at: Date.now(), value: null })
    return null
  }

  return { check }
}
