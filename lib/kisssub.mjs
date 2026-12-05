// lib/kisssub.mjs —— 爱恋动漫（kisssub.org）搜索与磁力提取
//
// 站点结构（2025 实测）：
//   搜索页  /search.php?keyword=<词>&page=<n>    每页 50 条，按发布时间倒序
//   详情页  /show-<40位hash>.html                hash 就是 BTIH，磁力可由它直接拼出来
//   分类页  /sort-<分类>-<页>.html               sort-1 = 动画、sort-3 = 音乐…
// 反爬：
//   · 必须带浏览器那套 sec-fetch-* / accept 头，少了会 404（不是 403，很容易误判成"没结果"）
//   · 首次访问会被 /public/html/start/ 的"人机验证"拦，POST visitor_test=human 后拿 cookie
//     这里直接带上 cookie: visitor_test=human，省一次来回；失效时再走一次验证
//
// 只读站点的公开索引页，不登录、不提交、不下载种子文件。

import { request, UA, sleep } from './http.mjs'

const SITES = ['https://www.kisssub.org', 'https://kisssub.org']

// 这套头是能不能拿到 200 的关键，别删
const BROWSER_HEADERS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'accept-encoding': 'identity',
  'cache-control': 'no-cache',
  pragma: 'no-cache',
  cookie: 'visitor_test=human',
  'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
  'upgrade-insecure-requests': '1',
}

// 磁力只给最短的规范形式：magnet:?xt=urn:btih:<40位hash>
// 后面不挂 &tr=…  —— 链接越长越容易被 QQ 折行 / 复制截断，
// 迅雷只认 btih，tracker 它自己会从 DHT 和云端补。想要 tracker 可以在设置里打开。
export const TRACKER = '&tr=http://open.acgtracker.com:1096/announce'

export function magnetOf(hash, { tracker = false } = {}) {
  const id = String(hash || '').toLowerCase().replace(/[^0-9a-f]/g, '')
  if (id.length !== 40) return ''
  return `magnet:?xt=urn:btih:${id}${tracker ? TRACKER : ''}`
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/\s+/g, ' ')
    .trim()
}

/** 解析搜索结果列表页 */
export function parseList(html) {
  const out = []
  const text = String(html || '')
  const start = text.indexOf('id="data_list"')
  const body = start >= 0 ? text.slice(start) : text
  const rowRe = /<tr class="alt\d">([\s\S]*?)<\/tr>/g
  let m
  while ((m = rowRe.exec(body))) {
    const row = m[1]
    const href = (row.match(/href="(show-([0-9a-zA-Z]+)\.html)"/) || [])[1]
    if (!href) continue
    const hash = (row.match(/href="show-([0-9a-zA-Z]+)\.html"/) || [])[1] || ''
    const title = decodeEntities(
      (row.match(/<a href="show-[^"]+" target="_blank">([\s\S]*?)<\/a>/) || [])[1] || '',
    )
    if (!title) continue
    const category = (row.match(/href="sort-\d+-\d+\.html">([^<]+)</) || [])[1] || ''
    const size = (row.match(/<td>([\d.]+\s?[KMGT]B)<\/td>/) || [])[1] || ''
    const date = (row.match(/(\d{4}\/\d{2}\/\d{2})/) || [])[1] || ''
    const uploader = decodeEntities((row.match(/href="user-\d+-1\.html">([^<]+)</) || [])[1] || '')
    const comments = Number((row.match(/(\d+)\s*条留言/) || [])[1] || 0)
    const id = hash.toLowerCase()
    out.push({
      id,
      hash: id,
      title,
      category,
      size,
      date,
      uploader,
      comments,
      url: `${SITES[0]}/${href}`,
      magnet: magnetOf(id),
      source: 'kisssub',
      sourceLabel: '爱恋动漫',
    })
  }
  return out
}

export function createKisssub({
  proxy = '',
  log = () => {},
  initialBlockedUntil = 0,
  onBlocked = null,
  budget = 0,
} = {}) {
  let siteIndex = 0
  let lastRequestAt = 0
  // 被限流的解封时间。实测这站一封就是半小时起步，所以冷却时间记在数据目录里，重启也别忘了
  let blockedUntil = Number(initialBlockedUntil) || 0
  const searchCache = new Map()
  const SEARCH_TTL = 10 * 60 * 1000
  const MIN_INTERVAL = 5000
  // 每小时的请求预算：这站是几个爱好者在维护，别拿它当免费 API 刷
  const stamps = []

  function budgetLeft() {
    const limit = Number(typeof budget === 'function' ? budget() : budget) || 0
    if (!limit) return Infinity
    const cutoff = Date.now() - 3600 * 1000
    while (stamps.length && stamps[0] < cutoff) stamps.shift()
    return limit - stamps.length
  }

  // 站点对短时间内的连续请求会直接 429，所以自己排队：两次请求至少隔 1.2 秒
  async function throttle() {
    const now = Date.now()
    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - now, blockedUntil - now)
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
  }

  function headers() {
    return { ...BROWSER_HEADERS, referer: `${SITES[siteIndex]}/` }
  }

  async function fetchHtml(path, { retries = 1 } = {}) {
    const cooldownLeft = Math.ceil((blockedUntil - Date.now()) / 1000)
    if (cooldownLeft > 0) {
      throw new Error(`爱恋动漫限流中，还要等 ${cooldownLeft} 秒`)
    }
    if (budgetLeft() <= 0) {
      throw new Error('这个小时给爱恋动漫的搜索配额用完了（别把人家站当免费 API）')
    }
    let lastErr = null
    for (let attempt = 0; attempt <= retries; attempt++) {
      const site = SITES[siteIndex % SITES.length]
      try {
        await throttle()
        stamps.push(Date.now())
        const r = await request(site + path, {
          headers: headers(),
          proxy,
          timeoutMs: 15000,
          retries: 0,
        })
        if (r.status === 200 && r.text) return r.text
        if (r.status === 429) {
          // search.php 是"路径级 + IP 级"限流，实测一封 40 分钟还没解，硬顶只会越封越久
          const ra = Number((r.headers && (r.headers['retry-after'] || r.headers['Retry-After'])) || 0)
          const wait = Math.max(1800, ra || 0)
          blockedUntil = Date.now() + wait * 1000
          log(`搜索被限流，接下来 ${Math.round(wait / 60)} 分钟内不再请求爱恋动漫（改用备选源）`)
          if (typeof onBlocked === 'function') {
            try {
              onBlocked(blockedUntil)
            } catch {}
          }
          throw new Error(`爱恋动漫的搜索被限流了，大概 ${Math.round(wait / 60)} 分钟后恢复`)
        }
        if (r.status === 302 || r.status === 301) {
          const loc = String((r.headers && r.headers.location) || '')
          if (loc.includes('start')) {
            // 人机验证失效了：走一次验证再重来
            await passVisitorTest()
            continue
          }
        }
        lastErr = new Error(`爱恋动漫返回 HTTP ${r.status}`)
      } catch (e) {
        lastErr = e
        if (/429|限流/.test(String(e && e.message))) throw e
      }
      siteIndex += 1
      if (attempt < retries) await sleep(900 + attempt * 1200)
    }
    throw lastErr || new Error('爱恋动漫请求失败')
  }

  async function passVisitorTest() {
    const site = SITES[siteIndex % SITES.length]
    try {
      await request(`${site}/addon.php?r=document/view&page=visitor-test`, {
        method: 'POST',
        body: 'visitor_test=human',
        headers: {
          ...BROWSER_HEADERS,
          'content-type': 'application/x-www-form-urlencoded',
          referer: `${site}/public/html/start/`,
        },
        proxy,
        timeoutMs: 12000,
        retries: 0,
      })
      log('通过爱恋动漫的访客验证')
    } catch (e) {
      log('访客验证失败：' + (e && e.message))
    }
  }

  /** 搜一个关键词，返回全部条目（自动翻页，带 10 分钟缓存） */
  async function search(keyword, { pages = 1 } = {}) {
    const kw = String(keyword || '').trim()
    if (!kw) return []
    const ck = kw.toLowerCase() + '|' + pages
    const hit = searchCache.get(ck)
    if (hit && Date.now() - hit.at < SEARCH_TTL) return hit.rows

    const all = []
    const seen = new Set()
    for (let page = 1; page <= Math.max(1, Math.min(3, pages)); page++) {
      const q = `/search.php?keyword=${encodeURIComponent(kw)}&page=${page}`
      const html = await fetchHtml(q)
      const rows = parseList(html)
      if (!rows.length) break
      for (const it of rows) {
        if (seen.has(it.id)) continue
        seen.add(it.id)
        all.push(it)
      }
      // 第一页拿满 50 条且还有下一页时，才需要再翻
      if (rows.length < 40) break
    }
    if (all.length) searchCache.set(ck, { at: Date.now(), rows: all })
    return all
  }

  /** 多个关键词分别搜、合并去重（按 id）。关键词最多试 2 个——站点会限流。 */
  async function searchMany(keywords, { pages = 1, maxKeywords = 2 } = {}) {
    const out = []
    const seen = new Set()
    const tried = new Set()
    let used = 0
    for (const raw of keywords) {
      const kw = String(raw || '').trim()
      if (!kw || tried.has(kw.toLowerCase())) continue
      if (used >= maxKeywords) break
      tried.add(kw.toLowerCase())
      used += 1
      try {
        const rows = await search(kw, { pages })
        for (const it of rows) {
          if (seen.has(it.id)) continue
          seen.add(it.id)
          out.push({ ...it, matchedKeyword: kw })
        }
      } catch (e) {
        log(`搜「${kw}」失败：` + (e && e.message))
        // 被限流时别再试下一个词，直接交出去
        if (/429|限流/.test(String(e && e.message))) throw e
      }
    }
    return out
  }

  return { id: 'kisssub', label: '爱恋动漫', search, searchMany, fetchHtml, magnetFor: async (it) => (it && it.magnet) || '' }
}
