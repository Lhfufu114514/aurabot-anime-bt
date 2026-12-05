import test from 'node:test'
import assert from 'node:assert/strict'
import { isAdultQuery, isBlockedTitle, filterTitles } from '../lib/adult.mjs'
import { parseSukebei } from '../lib/sources/sukebei.mjs'
import { parseSearchHtml, parseHash } from '../lib/sources/liuli.mjs'
import { detectFind } from '../lib/query.mjs'

test('里番意图：说了这些词才算', () => {
  for (const t of ['找一下里番鬼父', '来点无修的', '黑兽 R18', 'エロ动画']) assert.equal(isAdultQuery(t), true, t)
  for (const t of ['找一下黑礁', '芙莉莲合集', '有没有人打游戏']) assert.equal(isAdultQuery(t), false, t)
})

test('幼女向标签挡掉，正常的里番标题放行', () => {
  assert.equal(isBlockedTitle('鬼父 Refresh 「小生意気ロマンティックがハマらない」'), false)
  assert.equal(isBlockedTitle('[loli] なんとか'), true)
  assert.equal(isBlockedTitle('ロリっ子と夏休み'), true)
  const { rows, dropped } = filterTitles([{ title: '鬼父' }, { title: 'ロリ作品' }, { title: '黒獣' }])
  assert.equal(rows.length, 2)
  assert.equal(dropped, 1)
})

test('Sukebei：只留 1_1 动画区，别的区丢掉', () => {
  const xml = `<rss><channel>
  <item><title>鬼父 Refresh</title><nyaa:infoHash>2FA3752EEB2CA8F081BF560DE446BF88A3BC1347</nyaa:infoHash><nyaa:categoryId>1_1</nyaa:categoryId><nyaa:size>1.2 GiB</nyaa:size><nyaa:seeders>12</nyaa:seeders><guid>https://sukebei.nyaa.si/view/1</guid><pubDate>Thu, 26 Nov 2026 14:25:46 -0000</pubDate></item>
  <item><title>同人志</title><nyaa:infoHash>90D0BA9B9ACC0459C876C088FD1BF63CA0E7E468</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:size>200 MiB</nyaa:size></item>
  </channel></rss>`
  const rows = parseSukebei(xml)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].hash, '2fa3752eeb2ca8f081bf560de446bf88a3bc1347')
  assert.equal(rows[0].magnet, 'magnet:?xt=urn:btih:2fa3752eeb2ca8f081bf560de446bf88a3bc1347')
  assert.equal(rows[0].adult, true)
  assert.equal(rows[0].seeders, 12)
})

test('琉璃神社：搜索页取文章链接', () => {
  const html = `<div class="post"><h2><a href="https://www.hacg.me/wp/46772.html" rel="bookmark">[PoRO petit] 鬼父 Refresh 「小生意気ロマンティックがハマらない」</a></h2></div>
  <a href="https://www.hacg.me/wp/46772.html">首页</a>`
  const posts = parseSearchHtml(html)
  assert.equal(posts.length, 1)
  assert.equal(posts[0].id, '46772')
  assert.match(posts[0].title, /鬼父 Refresh/)
})

test('琉璃神社：正文里的 40 位十六进制就是 infohash，评论区的不要', () => {
  const html = `<div class="entry-content"><p>鬼父 Refresh<br>ブランド：PoRO petit<br>2FA3752EEB2CA8F081BF560DE446BF88A3BC1347</p></div>
  <div id="comments"><p>评论区别人贴的 1111111111111111111111111111111111111111</p></div>`
  assert.equal(parseHash(html), '2fa3752eeb2ca8f081bf560de446bf88a3bc1347')
  assert.equal(parseHash('<p>没有磁力</p>'), '')
})

test('群里点单：带「里番」的说法也接得住', () => {
  const q = detectFind('找一下里番鬼父')
  assert.equal(q.title, '鬼父')
  assert.equal(q.adult, true)
  assert.equal(detectFind('来点里番'), null) // 没说哪部，交给她自己聊
  assert.equal(detectFind('有里番的资源吗'), null)
  assert.equal(detectFind('找一下黑礁').adult, undefined)
})
