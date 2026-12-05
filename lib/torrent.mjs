// lib/torrent.mjs —— 从 .torrent 文件算 BTIH（SHA1 of info dict）
//
// 有些站（比如 ACG.RIP）列表页不给磁力，只给 .torrent 下载链接。
// 把种子文件拿下来、找到 bencode 里 info 字典的原始字节、算 SHA1，就是磁力里的那个 hash。
// 只对最终选中的那几条做，一次查询最多三四个小文件。

import { createHash } from 'node:crypto'

/** 解析一个 bencode 值，返回 [值, 下一个位置] */
function parse(buf, i) {
  const c = buf[i]
  if (c === 0x64) {
    // d -> dict
    i++
    const obj = {}
    while (buf[i] !== 0x65) {
      const [k, n1] = parse(buf, i)
      const [v, n2] = parse(buf, n1)
      obj[String(k)] = v
      i = n2
      if (i >= buf.length) throw new Error('bencode 不完整')
    }
    return [obj, i + 1]
  }
  if (c === 0x6c) {
    // l -> list
    i++
    const arr = []
    while (buf[i] !== 0x65) {
      const [v, n] = parse(buf, i)
      arr.push(v)
      i = n
    }
    return [arr, i + 1]
  }
  if (c === 0x69) {
    // i -> int
    const e = buf.indexOf(0x65, i)
    return [Number(buf.slice(i + 1, e).toString()), e + 1]
  }
  // 字符串：<长度>:<字节>
  const colon = buf.indexOf(0x3a, i)
  if (colon < 0) throw new Error('bencode 字符串坏了')
  const len = Number(buf.slice(i, colon).toString())
  if (!Number.isFinite(len)) throw new Error('bencode 长度坏了')
  return [buf.slice(colon + 1, colon + 1 + len), colon + 1 + len]
}

/**
 * 计算种子文件的 infohash（十六进制小写）。不是合法的 torrent 就返回 ''。
 * @param {Buffer} buf
 */
export function infoHashOf(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 20 || buf[0] !== 0x64) return ''
  try {
    let i = 1
    let start = -1
    let end = -1
    while (i < buf.length && buf[i] !== 0x65) {
      const [k, n1] = parse(buf, i)
      const [, n2] = parse(buf, n1)
      if (String(k) === 'info') {
        start = n1
        end = n2
      }
      i = n2
    }
    if (start < 0 || end <= start) return ''
    return createHash('sha1').update(buf.slice(start, end)).digest('hex')
  } catch {
    return ''
  }
}
