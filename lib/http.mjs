// lib/http.mjs —— 极简请求器：超时、重试、可选 HTTP 代理（CONNECT 隧道）
//
// 为什么不用全局 fetch：
//   · 萌百那条经验——本机 Clash 可能把域名解析成 fake-ip，直连会失败，需要能走代理；
//   · 爱恋动漫对请求头挑食（缺了 sec-fetch-* 直接 404），要能完全控制请求头；
//   · 它偶尔会 TLS 重置，需要重试。
// 所以这里用 node:http / https / tls 自己发，GET / POST 都支持。

import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { URL } from 'node:url'

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function once(urlStr, { headers, timeoutMs, proxy, method, body }) {
  return new Promise((resolve, reject) => {
    let u
    try {
      u = new URL(urlStr)
    } catch (e) {
      return reject(new Error('网址不对：' + urlStr))
    }
    const isHttps = u.protocol === 'https:'
    const port = u.port || (isHttps ? 443 : 80)
    const host = u.hostname
    const reqPath = u.pathname + u.search

    const collect = (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buffer = Buffer.concat(chunks)
        resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          buffer,
          text: new TextDecoder('utf-8').decode(buffer),
        })
      })
      res.on('error', reject)
    }

    const fire = (extra = {}) => {
      const mod = isHttps ? https : http
      const req = mod.request(
        {
          host,
          port,
          path: reqPath,
          method,
          headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) },
          ...extra,
        },
        collect,
      )
      req.on('error', reject)
      req.setTimeout(timeoutMs, () => req.destroy(new Error('请求超时（' + timeoutMs + 'ms）')))
      if (body) req.write(body)
      req.end()
    }

    if (!proxy) return fire()

    let pu
    try {
      pu = new URL(proxy)
    } catch {
      return reject(new Error('代理地址不对：' + proxy))
    }
    const cReq = http.request({
      host: pu.hostname,
      port: pu.port || 80,
      method: 'CONNECT',
      path: `${host}:${port}`,
      headers: { host: `${host}:${port}` },
    })
    cReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy()
        return reject(new Error('代理拒绝 CONNECT：' + res.statusCode))
      }
      socket.setTimeout(timeoutMs, () => socket.destroy(new Error('请求超时（' + timeoutMs + 'ms）')))
      if (!isHttps) return fire({ createConnection: () => socket, agent: false })
      const tlsSock = tls.connect({ socket, servername: host, ALPNProtocols: ['http/1.1'] }, () => {
        fire({ createConnection: () => tlsSock, agent: false })
      })
      tlsSock.on('error', reject)
      tlsSock.setTimeout(timeoutMs, () => tlsSock.destroy(new Error('请求超时（' + timeoutMs + 'ms）')))
    })
    cReq.on('error', reject)
    cReq.end()
  })
}

/**
 * 发一个请求，失败按退避重试。
 * @returns {Promise<{status:number, headers:object, buffer:Buffer, text:string}>}
 */
export async function request(urlStr, opts = {}) {
  const {
    headers = {},
    timeoutMs = 15000,
    proxy = '',
    method = 'GET',
    body = null,
    retries = 1,
  } = opts
  let lastErr = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await once(urlStr, { headers, timeoutMs, proxy, method, body })
    } catch (e) {
      lastErr = e
      if (attempt < retries) await sleep(350 + attempt * 650)
    }
  }
  throw lastErr
}

/** GET 一个 JSON 接口，附带重试与 UA。 */
export async function getJson(urlStr, opts = {}) {
  const r = await request(urlStr, {
    ...opts,
    headers: {
      'user-agent': UA,
      accept: 'application/json, text/plain, */*',
      'accept-language': 'zh-CN,zh;q=0.9',
      'accept-encoding': 'identity',
      ...(opts.headers || {}),
    },
  })
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
  try {
    return JSON.parse(r.text)
  } catch {
    throw new Error('返回的不是 JSON（可能被拦了）')
  }
}

/** POST 一个 JSON 接口。 */
export async function postJson(urlStr, payload, opts = {}) {
  const body = JSON.stringify(payload)
  const r = await request(urlStr, {
    ...opts,
    method: 'POST',
    body,
    headers: {
      'user-agent': UA,
      accept: 'application/json, text/plain, */*',
      'content-type': 'application/json',
      'accept-language': 'zh-CN,zh;q=0.9',
      'accept-encoding': 'identity',
      ...(opts.headers || {}),
    },
  })
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`)
  try {
    return JSON.parse(r.text)
  } catch {
    throw new Error('返回的不是 JSON（可能被拦了）')
  }
}

export { sleep }
