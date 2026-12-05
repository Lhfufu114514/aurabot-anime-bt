// 每人每小时次数限制的单测：node --test test/

import test from 'node:test'
import assert from 'node:assert/strict'
import { loadQuota, saveQuota, take, peek, prune, WINDOW_MS } from '../lib/quota.mjs'

const fresh = () => ({ version: 1, used: {} })
const T0 = Date.now()

test('5 次之内随便用，第 6 次打回', () => {
  const s = fresh()
  for (let i = 1; i <= 5; i++) {
    const r = take(s, 'group:1', '10001', { limit: 5, now: T0 + i })
    assert.equal(r.ok, true, `第 ${i} 次应该放行`)
    assert.equal(r.left, 5 - i)
  }
  const r6 = take(s, 'group:1', '10001', { limit: 5, now: T0 + 6 })
  assert.equal(r6.ok, false)
  assert.ok(r6.resetInMs > 0)
})

test('不同群、不同人各算各的', () => {
  const s = fresh()
  for (let i = 0; i < 5; i++) take(s, 'group:1', '10001', { limit: 5, now: T0 + i })
  assert.equal(take(s, 'group:1', '10001', { limit: 5, now: T0 + 6 }).ok, false)
  assert.equal(take(s, 'group:1', '10002', { limit: 5, now: T0 + 6 }).ok, true)
  assert.equal(take(s, 'group:2', '10001', { limit: 5, now: T0 + 6 }).ok, true)
})

test('过了一小时就重新有 5 次', () => {
  const s = fresh()
  for (let i = 0; i < 5; i++) take(s, 'group:1', '10001', { limit: 5, now: T0 + i })
  assert.equal(take(s, 'group:1', '10001', { limit: 5, now: T0 + 7 }).ok, false)
  const later = T0 + WINDOW_MS + 10
  assert.equal(take(s, 'group:1', '10001', { limit: 5, now: later }).ok, true)
})

test('看一眼不消耗次数', () => {
  const s = fresh()
  take(s, 'group:1', '10001', { limit: 5, now: T0 })
  const p1 = peek(s, 'group:1', '10001', { limit: 5, now: T0 + 1 })
  const p2 = peek(s, 'group:1', '10001', { limit: 5, now: T0 + 2 })
  assert.equal(p1.left, 4)
  assert.equal(p2.left, 4) // 没被扣
})

test('清理过期记录', () => {
  const s = fresh()
  take(s, 'group:1', '10001', { limit: 5, now: T0 })
  take(s, 'group:1', '10002', { limit: 5, now: T0 + WINDOW_MS })
  const n = prune(s, { windowMs: WINDOW_MS, now: T0 + WINDOW_MS + 10 })
  assert.equal(n, 1)
  assert.equal(Object.keys(s.used).length, 1)
})
