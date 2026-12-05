// test/gate-command.test.mjs —— 「鱼鱼找番」系列开关指令的解析，以及「只关永久」的状态迁移
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyGates, openGate, parseGateText, statusOf, DEFAULT_MINUTES } from '../lib/gates.mjs'
import { clearChat, take } from '../lib/quota.mjs'

test('常见的开关说法', () => {
  assert.deepEqual(parseGateText('鱼鱼找番'), { feature: 'find', action: 'on' })
  assert.deepEqual(parseGateText('鱼鱼订阅'), { feature: 'sub', action: 'on' })
  assert.deepEqual(parseGateText('鱼鱼找番-永久开启'), { feature: 'find', action: 'forever' })
  assert.deepEqual(parseGateText('鱼鱼找番永久'), { feature: 'find', action: 'forever' })
  assert.deepEqual(parseGateText('鱼鱼找番-关闭'), { feature: 'find', action: 'off' })
  assert.deepEqual(parseGateText('鱼鱼订阅-关掉'), { feature: 'sub', action: 'off' })
  assert.deepEqual(parseGateText('鱼鱼状态'), { feature: 'status', action: 'status' })
  assert.deepEqual(parseGateText('鱼鱼全关'), { feature: 'all', action: 'all' })
})

test('只关永久：几种叫法都认', () => {
  for (const t of ['鱼鱼找番关闭永久开启', '鱼鱼找番-关闭永久', '鱼鱼找番取消永久', '鱼鱼找番关永久']) {
    assert.deepEqual(parseGateText(t), { feature: 'find', action: 'foreverOff' }, t)
  }
})

test('闲话别被当成指令', () => {
  assert.equal(parseGateText('鱼鱼找番好慢啊'), null)
  assert.equal(parseGateText('鱼鱼找番怎么还没好'), null)
  assert.equal(parseGateText('鱼鱼'), null)
  assert.equal(parseGateText('你鱼鱼找番'), null)
})

test('只关永久之后：窗口收回 10 分钟、不再是永久', () => {
  const store = emptyGates()
  const chat = 'group:1'
  openGate(store, chat, 'find', { permanent: true })
  assert.equal(statusOf(store, chat).find((x) => x.feature === 'find').permanent, true)

  openGate(store, chat, 'find', { minutes: DEFAULT_MINUTES })
  const now = statusOf(store, chat).find((x) => x.feature === 'find')
  assert.equal(now.permanent, false)
  assert.ok(now.minutesLeft > 0 && now.minutesLeft <= DEFAULT_MINUTES)
})

test('降级时把这个群的次数清零', () => {
  const store = { version: 1, used: {} }
  const chat = 'group:1'
  for (let i = 0; i < 5; i++) take(store, chat, 'u1', { limit: 5 })
  assert.equal(take(store, chat, 'u1', { limit: 5 }).ok, false)

  assert.equal(clearChat(store, chat), 1)
  const r = take(store, chat, 'u1', { limit: 5 })
  assert.equal(r.ok, true)
  assert.equal(r.left, 4)
})
