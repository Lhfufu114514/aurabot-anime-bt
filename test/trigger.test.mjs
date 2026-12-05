// 群里真的会这么说：开了窗口之后就一句「找一下黑礁」，不带「资源/磁力」
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectFind } from '../lib/query.mjs'

test('群里常见的点单说法', () => {
  const cases = [
    ['找一下黑礁', '黑礁'],
    ['找一下药物少女的呢喃', '药物少女的呢喃'],
    ['帮我找一下葬送的芙莉莲', '葬送的芙莉莲'],
    ['搜一下孤独摇滚', '孤独摇滚'],
    ['求个赛马娘', '赛马娘'],
    ['有没有孤独摇滚的资源', '孤独摇滚'],
    ['有化物语的磁力吗', '化物语'],
    ['测试一下你的新功能，帮我找一下三颗星的彩色冒险的合集资源', '三颗星的彩色冒险'],
  ]
  for (const [text, title] of cases) {
    const q = detectFind(text)
    assert.ok(q, `应该接管：${text}`)
    assert.equal(q.title, title, `${text} → ${q.title}`)
  }
})

test('聊天里的闲话别抢着办', () => {
  for (const text of [
    '有没有人打游戏',
    '找一下他刚说的那个',
    '找一下',
    '鱼鱼找番',
    '鱼鱼状态',
    '今天吃什么',
    '这个番好看吗',
  ]) {
    assert.equal(detectFind(text), null, `不该接管：${text}`)
  }
})

test('集数/字幕偏好照样带上', () => {
  const q = detectFind('找一下黑礁 第3集 繁中 内嵌')
  assert.ok(q)
  assert.equal(q.title, '黑礁')
  assert.equal(q.episode, 3)
  assert.equal(q.subLang, 'trad')
  assert.equal(q.subType, 'hard')
})
