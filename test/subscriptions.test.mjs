// 追番订阅的纯逻辑单测：node --test test/

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyStore,
  addSub,
  removeSub,
  subsOf,
  groupBySubject,
  latestEpisodeOf,
  due,
  dueSlot,
  MAX_PER_USER,
} from '../lib/subscriptions.mjs'

const entry = (over = {}) => ({
  chatId: 'group:1',
  kind: 'group',
  userId: '10001',
  nickname: 'a',
  subjectId: '400602',
  name: '葬送的芙莉莲',
  names: ['葬送的芙莉莲'],
  lastEp: 28,
  ...over,
})

test('订阅：同一部不重复，改名只更新名字', () => {
  const s = emptyStore()
  const r1 = addSub(s, entry())
  assert.equal(r1.ok, true)
  assert.equal(s.subs.length, 1)
  const r2 = addSub(s, entry({ name: '葬送的芙莉蓮' }))
  assert.equal(r2.ok, true)
  assert.equal(r2.duplicate, true)
  assert.equal(s.subs.length, 1)
  assert.equal(s.subs[0].lastEp, 28) // 基线不能被重订阅拉回 0，否则会重播一堆
})

test('订阅：每人有上限', () => {
  const s = emptyStore()
  for (let i = 0; i < MAX_PER_USER; i++) addSub(s, entry({ subjectId: 'x' + i, name: '番' + i }))
  const r = addSub(s, entry({ subjectId: 'over', name: '超出的' }))
  assert.equal(r.ok, false)
  assert.match(r.reason, /最多/)
})

test('退订：按名字模糊匹配，只退自己的', () => {
  const s = emptyStore()
  addSub(s, entry())
  addSub(s, entry({ userId: '10002', subjectId: 'b', name: '药屋少女的呢喃', names: ['药屋少女的呢喃'] }))
  const n = removeSub(s, { chatId: 'group:1', userId: '10001', keyword: '芙莉莲' })
  assert.equal(n, 1)
  assert.equal(subsOf(s, { chatId: 'group:1', userId: '10001' }).length, 0)
  assert.equal(subsOf(s, { chatId: 'group:1', userId: '10002' }).length, 1)
})

test('按番合并：一部番只查一次', () => {
  const s = emptyStore()
  addSub(s, entry())
  addSub(s, entry({ userId: '10002' }))
  addSub(s, entry({ userId: '10003', subjectId: 'x', name: '别的番' }))
  const g = groupBySubject(s)
  assert.equal(g.length, 2)
  assert.equal(g.find((x) => x.subjectId === '400602').subs.length, 2)
})

test('最新集：单集和合集都认', () => {
  const rows = [
    { title: '[组] 葬送的芙莉莲 [37][1080p][简中]', magnet: 'm1' },
    { title: '[组] 葬送的芙莉莲 [01-38][合集][1080p]', magnet: 'm2' },
    { title: '[组] 别的番 [99][1080p]', magnet: 'm3' },
  ]
  const r = latestEpisodeOf(rows, ['葬送的芙莉莲'])
  assert.equal(r.ep, 38)
  assert.equal(r.item.magnet, 'm2')
})

test('该不该播：只有超过上次才算', () => {
  const subs = [{ lastEp: 38 }, { lastEp: 40 }]
  assert.equal(due(subs, 38).length, 0) // 同一集不重播
  assert.equal(due(subs, 39).length, 1) // 只有 38 那位的该播
  assert.equal(due(subs, 41).length, 2)
})

test('投放时间：早 8 晚 8，同一天同一档只跑一次', () => {
  const at = (h, m = 0) => new Date(2026, 11, 4, h, m).getTime()
  assert.equal(dueSlot(at(7), {}, [8, 20]), null)
  assert.equal(dueSlot(at(8), {}, [8, 20]), '2026-12-04#8')
  assert.equal(dueSlot(at(9), { lastSlot: '2026-12-04#8' }, [8, 20]), null)
  assert.equal(dueSlot(at(20), { lastSlot: '2026-12-04#8' }, [8, 20]), '2026-12-04#20')
  // 晚上 11 点才开机：补的是 20 点那一档，不会把 8 点那档再补一遍
  assert.equal(dueSlot(at(23), { lastSlot: '2026-12-04#8' }, [8, 20]), '2026-12-04#20')
})
