// lib/sources/agarden.mjs —— Anime Garden（animes.garden）聚合源
//
// 它把 动漫花园 / 蜜柑计划 / 萌番组 / ANi 的索引合到一个 JSON 接口里，
// 一次请求就能拿到四家的结果，比自己挨个爬 HTML 省事、也少打扰各家站点：
//   GET https://api.animes.garden/resources?search=<词>&page=1&pageSize=40
// 返回的资源带 title / magnet / size / created_at / provider。
//
// 坑：动漫花园那边的 magnet 用 base32 写 hash（32 个字母数字），迅雷、qB 这些客户端不一定认，
// 所以这里一律转成 40 位十六进制再拼。

import { request, UA, sleep } from '../http.mjs'

const BASE = 'https://api.animes.garden'
const HEADERS = {
  'user-agent': UA,
  accept: 'application/json',
  'accept-encoding': 'identity',
}

const PROVIDER_LABEL = { dmhy: '动漫花园', mikan: '蜜柑', moe: '萌番组', ani: 'ANi' }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** base32 的 BTIH → 40 位十六进制；不是 base32 就返回 '' */
export function base32ToHex(input) {
  const s = String(input || '').replace(/=+$/, '').toUpperCase()
  if (!/^[A-Z2-7]{32}$/.test(s)) return ''
  let acc = 0n
  let bits = 0
  let hex = ''
  for (const c of s) {
    const idx = B32.indexOf(c)
    if (idx < 0) return ''
    acc = (acc << 5n) | BigInt(idx)
    bits += 5
    while (bits >= 4) {
      bits -= 4
      hex += ((acc >> BigInt(bits)) & 15n).toString(16)
    }
  }
  return hex.length === 40 ? hex : ''
}

/** 把任意写法（40 hex / 32 base32 / 大写）的磁力统一成小写 hex 形式 */
export function normalizeMagnet(raw) {
  const m = String(raw || '').match(/btih:([0-9a-zA-Z]{32,40})/i)
  if (!m) return { hash: '', magnet: '' }
  const t = m[1]
  let hash = ''
  if (t.length === 40 && /^[0-9a-f]{40}$/i.test(t)) hash = t.toLowerCase()
  else if (t.length === 32) hash = base32ToHex(t)
  if (!hash) return { hash: '', magnet: '' }
  return { hash, magnet: `magnet:?xt=urn:btih:${hash}` }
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
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)}${units[u]}`
}

export function parseResources(json) {
  const list = json && Array.isArray(json.resources) ? json.resources : []
  const out = []
  for (const x of list) {
    const title = String(x.title || '').trim()
    if (!title) continue
    const { hash, magnet } = normalizeMagnet(x.magnet)
    if (!magnet) continue
    let date = ''
    const t = x.created_at || x.published_at || x.create_time
    const d = t ? new Date(typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : String(t)) : null
    if (d && !Number.isNaN(d.getTime())) {
      date = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
    }
    const provider = String(x.provider || '')
    out.push({
      id: hash,
      hash,
      title,
      category: '动画',
      size: fmtSize(x.size),
      date,
      magnet,
      url: String(x.detail_link || ''),
      source: 'agarden',
      sourceLabel: PROVIDER_LABEL[provider] || '动漫花园聚合',
      provider,
    })
  }
  return out
}

export function createAgarden({ proxy = '', log = () => {} } = {}) {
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

    const r = await request(`${BASE}/resources?search=${encodeURIComponent(kw)}&page=1&pageSize=40`, {
      headers: HEADERS,
      proxy,
      timeoutMs: 15000,
      retries: 1,
    })
    if (r.status !== 200) throw new Error(`Anime Garden 返回 HTTP ${r.status}`)
    let json
    try {
      json = JSON.parse(r.text)
    } catch {
      throw new Error('Anime Garden 返回的不是 JSON')
    }
    const rows = parseResources(json)
    if (rows.length) cache.set(kw.toLowerCase(), { at: Date.now(), rows })
    return rows
  }

  return { id: 'agarden', label: '动漫花园聚合', search }
}
