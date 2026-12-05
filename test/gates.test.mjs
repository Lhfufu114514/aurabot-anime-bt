// 群开关（鱼鱼找番）的纯逻辑单测：node --test test/

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyGates,
  openGate,
  closeGate,
  closeAll,
  gateOpen,
  touchGate,
  statusOf,
  prune,
  DEFAULT_MINUTES,
} from '../lib/gates.mjs'

test('临时开启：到点自动失效', () => {
  const s = emptyGates()
  openGate(s, 'group:1', 'find', { minutes: 30 })
  assert.equal(gateOpen(s, 'group:1', 'find'), true)
  // 31 分钟后再问：应该已经关了
  assert.equal(gateOpen(s, 'group:1', 'find', Date.now() + 31 * 60000), false)
  assert.equal(s.chats['group:1'], undefined) // 过期条目被顺手清掉
})

test('永久开启：不会自己关', () => {
  const s = emptyGates()
  openGate(s, 'group:1', 'find', { permanent: true })
  assert.equal(gateOpen(s, 'group:1', 'find', Date.now() + 365 * 86400000), true)
})

test('续期：用了就往后推，永久不动', () => {
  const s = emptyGates()
  openGate(s, 'group:1', 'find', { minutes: 30 })
  const before = s.chats['group:1'].find.until
  touchGate(s, 'group:1', 'find', 30, Date.now())
  assert.ok(s.chats['group:1'].find.until >= before)
  openGate(s, 'group:1', 'sub', { permanent: true })
  touchGate(s, 'group:1', 'sub', 30, Date.now())
  assert.equal(s.chats['group:1'].sub.until, 0)
})

test('关闭：单个和全关', () => {
  const s = emptyGates()
  openGate(s, 'group:1', 'find')
  openGate(s, 'group:1', 'sub')
  assert.equal(closeGate(s, 'group:1', 'find'), true)
  assert.equal(gateOpen(s, 'group:1', 'find'), false)
  assert.equal(gateOpen(s, 'group:1', 'sub'), true)
  assert.equal(closeAll(s, 'group:1'), 1)
  assert.equal(s.chats['group:1'], undefined)
})

test('状态：能报出剩余分钟和永久', () => {
  const s = emptyGates()
  openGate(s, 'group:1', 'find', { minutes: DEFAULT_MINUTES })
  openGate(s, 'group:1', 'sub', { permanent: true })
  const st = statusOf(s, 'group:1')
  const find = st.find((x) => x.feature === 'find')
  const sub = st.find((x) => x.feature === 'sub')
  assert.equal(find.on, true)
  assert.ok(find.minutesLeft >= 29 && find.minutesLeft <= 30)
  assert.equal(sub.permanent, true)
})

test('清理：只删过期的', () => {
  const s = emptyGates()
  openGate(s, 'group:1', 'find', { minutes: 5 })
  openGate(s, 'group:2', 'find', { permanent: true })
  const n = prune(s, Date.now() + 6 * 60000)
  assert.equal(n, 1)
  assert.equal(s.chats['group:1'], undefined)
  assert.ok(s.chats['group:2'])
})
