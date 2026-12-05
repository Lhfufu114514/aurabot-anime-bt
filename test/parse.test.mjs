// 单元测试：node --test test/
// 不联网，只喂真实标题样本，验证标签解析和挑选逻辑。

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseTitle, parseEpisodes, parseSubLangs, parseSubType, nameScore, cnNumber } from '../lib/title.mjs'
import { parseQuery, extractTitle, looksLikeTitle } from '../lib/query.mjs'
import { parseRss } from '../lib/sources/mikan.mjs'
import { infoHashOf } from '../lib/torrent.mjs'
import { selectBest } from '../lib/select.mjs'

const titles = {
  huameng:
    '【华盟字幕社】[Bakemonogatari][化物语][BDRIP][BD全六卷1-15话+特典][1080p][简繁字幕外挂][庆祝华盟字幕社成立七周年][种子修正]',
  saio: '[SAIO-Raws] 物语系列 化物语 Bakemonogatari 1-15 [BD 1920x1080 HEVC-10bit OPUSx2][简繁内封字幕]',
  mengmeng: '【喵萌奶茶屋】★01月新番★[葬送的芙莉蓮 / Sousou no Frieren][29-38][BDRip][1080p][繁日雙語]',
  qiyue: '[7³ACG] 葬送的芙莉莲/Sousou no Frieren S01 | 01-28+SPx11 [简繁字幕] BDrip 1080p x265 OPUS 2.0',
  big5: '[Bakemonogatari 化物语][BDRip][1080P][1-15][FIN][MP4+ASS][BIG5]',
  single: '[自压][KTXP&SOSG][化物语_bakemonogatari][BDRIP][11v2+OPED][GB][AVC_AAC_480P]',
  volumes: '[化物語][Bakemonogatari][2009][BD Vol.1-6 Fin][1080p][AVC-yuv420p10]',
  bocchi:
    '【悠哈璃羽字幕组】[孤独摇滚_Bocchi the Rock][01-12 + SPs][BDRIP 1920x1080 HEVC-YUV420P10 FLAC][MKV 简繁外挂]',
  hard: '【动漫国字幕组】[某科学的超电磁炮T][01-25][1080p][简体][内嵌]',
}

test('集数：合集区间', () => {
  assert.deepEqual(
    { ...parseEpisodes(titles.huameng), label: undefined },
    { kind: 'batch', from: 1, to: 15, label: undefined },
  )
  assert.equal(parseEpisodes(titles.saio).kind, 'batch')
  assert.equal(parseEpisodes(titles.mengmeng).from, 29)
  assert.equal(parseEpisodes(titles.mengmeng).to, 38)
  assert.equal(parseEpisodes(titles.qiyue).to, 28)
})

test('集数：按卷、单集、中文数字', () => {
  assert.equal(parseEpisodes(titles.volumes).kind, 'batch')
  assert.equal(parseEpisodes(titles.volumes).to, 6)
  assert.equal(parseEpisodes(titles.single).kind, 'single')
  assert.equal(parseEpisodes(titles.single).episode, 11)
  assert.equal(cnNumber('十二'), 12)
  assert.equal(cnNumber('第一'), null)
})

test('字幕形态', () => {
  assert.equal(parseSubType(titles.huameng), 'ext')
  assert.equal(parseSubType(titles.saio), 'soft')
  assert.equal(parseSubType(titles.hard), 'hard')
  assert.equal(parseSubType(titles.big5), 'ext')
  assert.equal(parseSubType(titles.qiyue), 'unknown')
})

test('简繁语言', () => {
  assert.equal(parseSubLangs(titles.huameng).simp, true)
  assert.equal(parseSubLangs(titles.huameng).trad, true)
  assert.equal(parseSubLangs(titles.saio).simp, true)
  assert.equal(parseSubLangs(titles.saio).trad, true)
  assert.equal(parseSubLangs(titles.mengmeng).trad, true)
  assert.equal(parseSubLangs(titles.mengmeng).simp, false)
  assert.equal(parseSubLangs(titles.single).simp, true)
})

test('片名匹配：简繁差异能认，不同作品别认错', () => {
  assert.ok(nameScore(titles.saio, ['化物语', '化物語']) > 0.8)
  assert.ok(nameScore('化物語 Bakemonogatari', ['化物语']) > 0.4)
  assert.equal(nameScore('偽物語 伪物语', ['化物语']), 0)
  assert.ok(nameScore(titles.mengmeng, ['葬送的芙莉莲', '葬送的芙莉蓮']) > 0.8)
})

test('整条解析', () => {
  const p = parseTitle(titles.bocchi)
  assert.equal(p.episodes.kind, 'batch')
  assert.equal(p.episodes.from, 1)
  assert.equal(p.subType, 'ext')
  assert.equal(p.quality.res, '1080')
  assert.equal(p.quality.source, 'BD')
})

test('自然语言拆查询', () => {
  assert.deepEqual(parseQuery('化物语 第一集 繁中 内嵌'), {
    title: '化物语',
    episode: 1,
    subLang: 'trad',
    subType: 'hard',
    prefer: 'auto',
  })
  const q = parseQuery('帮我找一下葬送的芙莉莲 合集 简中 外挂')
  assert.equal(q.title, '葬送的芙莉莲')
  assert.equal(q.prefer, 'batch')
  assert.equal(q.subLang, 'simp')
  assert.equal(q.subType, 'ext')
  assert.equal(parseQuery('孤独摇滚第3话').episode, 3)
  assert.equal(parseQuery('有没有孤独摇滚的资源').title, '孤独摇滚')
})

test('整句话里挖番名（不能把「测试一下」当成番名）', () => {
  const real = '测试一下你的新功能，帮我找一下三颗星的彩色冒险的合集资源'
  assert.equal(extractTitle(real), '三颗星的彩色冒险')
  assert.equal(looksLikeTitle('三颗星的彩色冒险'), true)
  assert.equal(extractTitle('帮大肥鱼找一下葬送的芙莉莲的资源'), '葬送的芙莉莲')
  // 「寻找……」不能被当成动词切开
  assert.equal(parseQuery('寻找失去的未来 第一集').title, '寻找失去的未来')
  assert.equal(parseQuery('寻找失去的未来 第一集').episode, 1)
  assert.equal(looksLikeTitle('测一下你的新功能'), false)
})

function item(title, extra = {}) {
  return {
    id: 'a'.repeat(40),
    hash: 'a'.repeat(40),
    title,
    category: '动画',
    size: '10GB',
    date: '2024/01/01',
    magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40),
    ...extra,
  }
}

test('已完结：优先合集', () => {
  const items = [
    item(titles.huameng),
    item('[DBD-Raws][化物语 Bakemonogatari][03][1080P][BDRip][简繁外挂]', { id: 'b'.repeat(40) }),
  ]
  const r = selectBest(items, {
    title: '化物语',
    names: ['化物语'],
    episode: null,
    subLang: 'simp',
    subType: 'ext',
    prefer: 'auto',
    finished: true,
    latestEp: 15,
    eps: 15,
    limit: 3,
  })
  assert.equal(r.prefKind, 'batch')
  assert.equal(r.items[0].title, titles.huameng)
})

test('指定集数：只要那一集', () => {
  const single = '[DBD-Raws][化物语 Bakemonogatari][03][1080P][BDRip][简繁外挂]'
  const items = [item(titles.huameng), item(single)]
  const r = selectBest(items, {
    title: '化物语',
    names: ['化物语'],
    episode: 3,
    subLang: 'simp',
    subType: 'ext',
    prefer: 'auto',
    finished: true,
    latestEp: 15,
    eps: 15,
    limit: 3,
  })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].title, single)
  assert.equal(r.episodeApplied, true)
})

test('要的集数没有单集：退回含该集的合集，并如实标记', () => {
  const r = selectBest([item(titles.huameng)], {
    title: '化物语',
    names: ['化物语'],
    episode: 5,
    subLang: 'simp',
    subType: 'ext',
    prefer: 'auto',
    finished: true,
    latestEp: 15,
    eps: 15,
    limit: 3,
  })
  assert.equal(r.episodeApplied, false)
  assert.ok(r.relaxed.includes('集数'))
  assert.equal(r.items.length, 1)
})

test('备用源：蜜柑 RSS 解析', () => {
  const xml = `<?xml version="1.0"?><rss><channel>
  <item><title>[Seed-Raws][2009-2019] 物语系列 化物语 [BD][720p][MP4][集合]</title>
  <link>https://mikanani.me/Home/Episode/e4e3d0e5d9fde4933adde661a8f327a146c2c6af</link>
  <description>[Seed-Raws] 化物语 [45.1GB]</description>
  <torrent xmlns="https://mikanani.me/0.1/"><pubDate>2022-01-03T16:20:33.114</pubDate></torrent>
  <enclosure type="application/x-bittorrent" url="https://mikanani.me/Download/20220103/e4e3d0e5d9fde4933adde661a8f327a146c2c6af.torrent" /></item>
  </channel></rss>`
  const rows = parseRss(xml)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].hash, 'e4e3d0e5d9fde4933adde661a8f327a146c2c6af')
  assert.equal(rows[0].magnet, 'magnet:?xt=urn:btih:e4e3d0e5d9fde4933adde661a8f327a146c2c6af')
  assert.equal(rows[0].size, '45.1GB')
  assert.equal(rows[0].date, '2022/01/03')
  assert.equal(rows[0].source, 'mikan')
})

test('种子 infohash：bencode 解出来的 info 字典 sha1', () => {
  // 外层字典：d 4:info <info字典> e
  const info = 'd4:name4:teste' // name -> "test"
  const buf = Buffer.from('d4:info' + info + 'e', 'latin1')
  const expected = createHash('sha1').update(Buffer.from(info, 'latin1')).digest('hex')
  assert.equal(infoHashOf(buf), expected)
  assert.equal(infoHashOf(Buffer.from('not a torrent')), '')
})

test('连载中：优先最新一集', () => {
  const ep10 = '[DBD-Raws][葬送的芙莉莲][10][1080P][BDRip][简繁外挂]'
  const ep11 = '[DBD-Raws][葬送的芙莉莲][11][1080P][BDRip][简繁外挂]'
  const r = selectBest([item(ep10), item(ep11)], {
    title: '葬送的芙莉莲',
    names: ['葬送的芙莉莲'],
    episode: null,
    subLang: 'simp',
    subType: 'ext',
    prefer: 'auto',
    finished: false,
    latestEp: 11,
    eps: 28,
    limit: 3,
  })
  assert.equal(r.prefKind, 'single')
  assert.equal(r.items[0].title, ep11)
})
