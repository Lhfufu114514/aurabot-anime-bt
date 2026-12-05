// lib/moegirl.mjs —— 萌娘百科兜底：bgm 查不到时，用它确认作品名和常用译名
//
// 为什么只当兜底：
//   萌百条目里「连载状态」说的是漫画/原作（比如芙莉莲会写"长期休刊"），拿它判断动画完结会错，
//   所以动画完结一律看 bgm 的「播放结束」；萌百只用来补标题、确认这部作品存在、以及解释这是个啥。
//
// 接口（实测 mzh.moegirl.org.cn 要带 referer，否则被 WAF 拦成 "fault filter abort"）：
//   action=query&generator=search&prop=extracts&exintro&explaintext

import { getJson } from './http.mjs'

const API = 'https://mzh.moegirl.org.cn/api.php'

export function createMoegirl({ proxy = '', log = () => {} } = {}) {
  const cache = new Map()

  /**
   * 搜条目标题 + 开头一段简介。
   * @returns {Promise<{title:string, intro:string, url:string}[]>}
   */
  async function lookup(keyword, { limit = 3 } = {}) {
    const kw = String(keyword || '').trim()
    if (!kw) return []
    const key = kw.toLowerCase() + '|' + limit
    if (cache.has(key)) return cache.get(key)

    const qs = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: kw,
      gsrlimit: String(limit),
      prop: 'extracts',
      exintro: '1',
      explaintext: '1',
      exlimit: 'max',
      redirects: '1',
      format: 'json',
      formatversion: '2',
    })
    let out = []
    try {
      const j = await getJson(`${API}?${qs.toString()}`, {
        proxy,
        timeoutMs: 12000,
        retries: 1,
        headers: { referer: 'https://mzh.moegirl.org.cn/' },
      })
      const pages = j?.query?.pages || []
      out = (Array.isArray(pages) ? pages : Object.values(pages))
        .sort((a, b) => (a.index || 0) - (b.index || 0))
        .map((p) => ({
          title: String(p.title || '').replace(/\s+/g, ' ').trim(),
          intro: String(p.extract || '').replace(/\s+/g, ' ').trim().slice(0, 160),
          url: 'https://mzh.moegirl.org.cn/' + encodeURIComponent(String(p.title || '').replace(/ /g, '_')),
        }))
        .filter((p) => p.title)
    } catch (e) {
      log('萌百查询失败：' + (e && e.message))
    }
    cache.set(key, out)
    return out
  }

  return { lookup }
}
