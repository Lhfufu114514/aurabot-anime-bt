import test from 'node:test'
import assert from 'node:assert/strict'
import { adultVariants, orderAdultVariants } from '../lib/pipeline.mjs'

test('中文译名拆出日文原名（「黑兽」→「黒獣」）', () => {
  const v = adultVariants(['黑兽2', '黒獣2 THE ANIMATION', 'kuroinu 2'])
  assert.ok(v.includes('黒獣2'), 'v: ' + v.join(' | '))
  assert.ok(v.some((x) => x.toLowerCase() === 'kuroinu'), 'v: ' + v.join(' | '))
})

test('「THE ANIMATION」这种碎片不进候选词', () => {
  const v = adultVariants(['黒獣2 THE ANIMATION'])
  assert.ok(v.every((x) => !/^\s*animation\s*$/i.test(x)), 'v: ' + v.join(' | '))
  assert.ok(v.every((x) => !/^\s*2\s+the\s*$/i.test(x)), 'v: ' + v.join(' | '))
})

test('单字和空串不进来', () => {
  const v = adultVariants(['', 'K', '黑兽'])
  assert.deepEqual(v, ['黑兽'])
})

test('日文/罗马字排在中文译名前面（两个站都是日文存档）', () => {
  const v = ['黑兽2', '黒獣', 'kuroinu']
  assert.equal(orderAdultVariants(v)[0], 'kuroinu')
  assert.notEqual(orderAdultVariants(v)[0], '黑兽2')
})
