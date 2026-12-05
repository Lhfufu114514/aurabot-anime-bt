// lib/sources/acgrip.mjs —— ACG.RIP 备用源
//
// 定位：动漫花园（share.dmhy.org）的镜像站，国内可直连，字幕组发布很全、更新快。
// 局限：它的索引只保留近一两年的东西，老番搜不到；列表页也不给磁力，只给 .torrent 链接。
// 所以磁力是"按需"算的：等挑出要展示的那几条，才去下种子、算 infohash（lib/torrent.mjs）。
//
// 接口：https://acg.rip/?term=<关键词>（注意参数是 term，不是 q）

import { request, UA, sleep } from '../http.mjs'
import { infoHashOf } from '../torrent.mjs'
import { magnetOf } from '../kisssub.mjs'

const BASE = 'https://acg.rip'
const HEADERS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9',
  'accept-encoding': 'identity',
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

export function parseList(html) {
  const out = []
  const text = String(html || '')
  const rowRe = /<tr>([\s\S]*?)<\/tr>/g
  let m
  while ((m = rowRe.exec(text))) {
    const row = m[1]
    const link = row.match(/<a href="\/t\/(\d+)">([\s\S]*?)<\/a>/)
    if (!link) continue
    const title = decodeEntities(link[2])
    if (!title) continue
    const ts = (row.match(/<time datetime="(\d+)"/) || [])[1] || ''
    const date = ts ? new Date(Number(ts) * 1000) : null
    const dateText = date
      ? `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`
      : ''
    const size = (row.match(/<td class="size">([^<]*)<\/td>/) || [])[1] || ''
    const uploader = decodeEntities((row.match(/<a href="\/user\/\d+">([^<]+)<\/a>/) || [])[1] || '')
    const id = link[1]
    out.push({
      id,
      hash: '',
      title,
      category: '动画',
      size: size.trim(),
      date: dateText,
      url: `${BASE}/t/${id}`,
      magnet: '',
      torrentUrl: `${BASE}/t/${id}.torrent`,
      uploader,
      source: 'acgrip',
      sourceLabel: 'ACG.RIP',
      // 真正的磁力等选中再算，省请求
      resolve: null,
    })
  }
  return out
}

export function createAcgrip({ proxy = '', log = () => {} } = {}) {
  let lastRequestAt = 0
  const cache = new Map()
  const hashCache = new Map()
  const TTL = 10 * 60 * 1000
  const MIN_INTERVAL = 2000

  async function throttle() {
    const wait = Math.max(0, lastRequestAt + MIN_INTERVAL - Date.now())
    if (wait > 0) await sleep(wait)
    lastRequestAt = Date.now()
  }

  async function search(keyword) {
    const kw = String(keyword || '').trim()
    if (!kw) return []
    const hit = cache.get(kw.toLowerCase())
    if (hit && Date.now() - hit.at < TTL) return hit.rows
    await throttle()
    const r = await request(`${BASE}/?term=${encodeURIComponent(kw)}`, {
      headers: HEADERS,
      proxy,
      timeoutMs: 15000,
      retries: 1,
    })
    if (r.status !== 200) throw new Error(`ACG.RIP 返回 HTTP ${r.status}`)
    const rows = parseList(r.text)
    // 只留真的搜到的（它搜不到时会回退成"最新发布"，不能当结果用）
    const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '')
    const kwNorm = norm(kw)
    const filtered = rows.filter((it) => norm(it.title).includes(kwNorm))
    if (filtered.length) cache.set(kw.toLowerCase(), { at: Date.now(), rows: filtered })
    return filtered
  }

  /** 按需取某条的磁力：下载 .torrent 算 infohash */
  async function magnetFor(item) {
    if (!item || item.magnet) return item && item.magnet
    if (hashCache.has(item.id)) return hashCache.get(item.id)
    await throttle()
    try {
      const r = await request(item.torrentUrl, {
        headers: { ...HEADERS, accept: 'application/x-bittorrent,*/*' },
        proxy,
        timeoutMs: 20000,
        retries: 1,
      })
      if (!r.buffer || !r.buffer.length) throw new Error('种子是空的')
      const hash = infoHashOf(r.buffer)
      if (!hash) throw new Error('种子文件解不出 hash')
      const mag = magnetOf(hash)
      hashCache.set(item.id, mag)
      return mag
    } catch (e) {
      log('ACG.RIP 取种子失败：' + (e && e.message))
      return ''
    }
  }

  return { id: 'acgrip', label: 'ACG.RIP', search, magnetFor }
}
