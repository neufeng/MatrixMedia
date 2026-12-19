const assert = require('node:assert/strict')
const fs = require('node:fs')
const { test } = require('node:test')
const {
  initial,
  scan,
  rank,
  daily,
  download,
  used,
  settings,
} = require('./youtube')
const channel = 'UC' + 'a'.repeat(22)
const rows = Array.from({ length: 7 }, (_, i) => ({
  id: 'b'.repeat(10) + i,
  channel_id: channel,
  duration: 10,
  view_count: i,
}))
test('关键词去重、时长过滤、关注范围', async () => {
  const s = initial()
  await scan(s, async () =>
    [...rows, { ...rows[0], id: 'z'.repeat(11), duration: 999 }]
      .map((x) => JSON.stringify(x))
      .join('\n')
  )
  assert.equal(rank(s).videos.length, 7)
  assert.equal(rank(s).creators.length, 1)
  settings(s, { limit: 0, only: true, topics: '' })
  assert.equal(rank(s).videos.length, 0)
  assert.throws(() => settings(s, { limit: -1, only: false, topics: '' }))
  s.following = [channel]
  await scan(s, async (args) => {
    assert.ok(args.at(-1).endsWith(channel + '/shorts'))
    return JSON.stringify({ id: 'z'.repeat(11) })
  })
  assert.equal(rank(s).videos.length, 8)
  await assert.rejects(download(s, rows[0].id), /上限/)
})
test('手动和自动下载共用每日五条，失败不计数，重启保留记录', async (t) => {
  const dir = fs.mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'youtube-test-')
  )
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const s = initial()
  s.only = true
  s.following = [channel]
  const fake = async (args) => {
    if (args.includes('-j'))
      return rows.map((x) => JSON.stringify(x)).join('\n')
    fs.writeFileSync(args[args.indexOf('-o') + 1], 'fixture')
  }
  const save = () => {}
  await daily(s, save, fake, dir)
  assert.equal(used(s), 0)
  await assert.rejects(
    download(
      s,
      rows[0].id,
      async () => {
        throw Error('failed')
      },
      dir
    )
  )
  assert.equal(used(s), 0)
  await download(s, rows[0].id, fake, dir)
  s.approved = [channel]
  await daily(s, save, fake, dir)
  assert.equal(used(s), 5)
  const restored = JSON.parse(JSON.stringify(s))
  await assert.rejects(download(restored, rows[1].id, fake, dir), /上限/)
  await assert.rejects(download(restored, rows[0].id, fake, dir), /已下载/)
  restored.downloads[rows[0].id] = '2000-01-01'
  assert.equal(used(restored), 4)
})

test('按视频 ID 准备转发文件，复用下载并拒绝未知来源', async (t) => {
  const root = fs.mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'radar-')
  )
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const { createRadar } = require('../src/main/services/youtubeRadar')
  let calls = 0
  const radar = createRadar(root, null, async (args) => {
    if (args.includes('-j')) return JSON.stringify(rows[0])
    calls++
    fs.writeFileSync(args[args.indexOf('-o') + 1], 'fixture')
  })
  await radar.execute({ action: 'scan', topics: 'cat', only: false, limit: 1 })
  const id = rows[0].id
  const result = await radar.execute({ action: 'prepare', id })
  assert.equal(result.used, 1)
  assert.equal(result.videos[0].available, true)
  assert.equal(
    result.filePath,
    require('node:path').join(root, 'videos', id + '.mp4')
  )
  const next = await radar.execute({ action: 'prepare', id })
  assert.equal(next.filePath, result.filePath)
  assert.equal(calls, 1)
  await assert.rejects(
    radar.execute({ action: 'prepare', id: '../bad' }),
    /编号/
  )
  await assert.rejects(
    radar.execute({ action: 'prepare', id: rows[1].id }),
    /未知/
  )
})

test('dev-runner 与 electron . 使用同一份配置，安装版独立', async (t) => {
  const path = require('node:path')
  const root = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'radar-path-')
  )
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const { createAppRadar } = require('../src/main/services/youtubeRadar')
  const app = {
    getAppPath: () => path.join(root, 'dist', 'electron'),
    getPath: () => path.join(root, 'user'),
  }
  await createAppRadar(app).execute({
    action: 'save',
    topics: 'cats',
    only: false,
    limit: 3,
  })
  assert.equal(fs.existsSync(path.join(root, 'dist')), false)
  const shared = await createAppRadar({ getAppPath: () => root }).execute({
    action: 'state',
  })
  assert.deepEqual(shared.topics, ['cats'])
  assert.equal(shared.limit, 3)
  const packaged = await createAppRadar({ ...app, isPackaged: true }).execute({
    action: 'state',
  })
  assert.equal(packaged.limit, 5)
})
test('找不到采集器时给出持久提示，成功后清除', async (t) => {
  const root = fs.mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'radar-fail-')
  )
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  let fail = true
  const radar = require('../src/main/services/youtubeRadar').createRadar(
    root,
    null,
    async () => {
      if (fail) throw Object.assign(Error('missing'), { code: 'ENOENT' })
      return JSON.stringify(rows[0])
    }
  )
  const data = { action: 'scan', topics: 'cats', only: false, limit: 5 }
  await radar.execute(data)
  assert.match((await radar.execute({ action: 'state' })).scanWarning, /yt-dlp/)
  fail = false
  assert.equal((await radar.execute(data)).scanWarning, '')
})

test('优先合并画面和音轨，验证错误不记录成功', async (t) => {
  const path = require('node:path')
  const root = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'radar-format-')
  )
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'bin'))
  for (const tool of ['deno', 'ffmpeg'])
    fs.writeFileSync(
      path.join(
        root,
        'bin',
        tool + (process.platform === 'win32' ? '.exe' : '')
      ),
      'fixture',
      { mode: 0o755 }
    )
  const s = initial()
  s.videos[rows[0].id] = rows[0]
  let args
  await assert.rejects(
    download(
      s,
      rows[0].id,
      async (a) => {
        args = a
        throw Error('Sign in to confirm')
      },
      root
    ),
    /登录验证/
  )
  assert.equal(used(s), 0)
  assert.ok(args.includes('--js-runtimes'))
  assert.ok(args.includes('--ffmpeg-location'))
  assert.match(args[args.indexOf('-f') + 1], /\+ba/)
})
test('真实订阅需确认，令牌只用于 Google 请求，断开后不能订阅', async (t) => {
  const {
    createSubscriptions,
  } = require('../src/main/services/youtubeSubscriptions')
  const path = require('node:path')
  const root = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'radar-oauth-')
  )
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'client.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      installed: {
        client_id: 'test.apps.googleusercontent.com',
        client_secret: 'fixture',
      },
    })
  )
  const calls = []
  let response = 0
  const service = createSubscriptions({
    dialog: {
      showOpenDialog: async () => ({ filePaths: [file] }),
      showMessageBox: async () => ({ response }),
    },
    auth: async () => 'test',
    request: async (c) => {
      calls.push(c)
      return {
        data: [
          { access_token: 'unit-test', expires_in: 3600 },
          { items: [{ snippet: { title: 'Test' } }] },
          { id: 'result' },
        ][calls.length - 1],
      }
    },
  })
  assert.equal(await service.connect(), 'Test')
  await service.subscribe(channel, 'A')
  assert.equal(calls.length, 2)
  response = 1
  assert.equal(await service.subscribe(channel, 'A'), 'YouTube 订阅成功')
  assert.equal(calls[2].data.snippet.resourceId.channelId, channel)
  assert.equal(calls[2].headers.Authorization, 'Bearer unit-test')
  service.disconnect()
  await assert.rejects(service.subscribe(channel, 'A'), /先连接/)
})

test('逐行读取下载进度，区分音轨、画面和合并，未知大小不虚构百分比', () => {
  const { PassThrough } = require('node:stream')
  const { watchProgress } = require('../src/main/services/youtubeProgress')
  const child = { stdout: new PassThrough(), stderr: new PassThrough() }
  const updates = []
  watchProgress(child, (p) => updates.push(p))
  child.stdout.write('other log\nMM_PROG')
  child.stdout.write('RESS|avc1|none|42|100|NA|10|6\r\n')
  child.stderr.write('MM_PROGRESS|none|aac|100|NA|NA|NA|NA\n')
  child.stdout.write('MM_PROGRESS|none|aac|210|NA|200|NA|NA\n')
  child.stdout.end('[Merger] Merging formats into "filename"\n')
  child.stderr.end()
  assert.deepEqual(
    updates.map((p) => p.stage),
    ['video', 'audio', 'audio', 'merge']
  )
  assert.equal(updates[0].percent, 42)
  assert.equal(updates[0].eta, 6)
  assert.equal(updates[1].percent, null)
  assert.equal(updates[2].percent, 100)
  assert.deepEqual(updates[3], { stage: 'merge' })
})

test('采集进度按来源统计，区分重复、已有视频和失败来源', async () => {
  const s = initial()
  s.topics = ['cats', 'dogs']
  s.following = [channel]
  s.videos[rows[0].id] = { channel, name: 'Example' }
  const updates = []
  const result = await scan(
    s,
    async ([, , , , url]) => {
      if (url.includes('cats')) throw Error('网络错误')
      return rows
        .slice(0, 2)
        .map((row) => JSON.stringify(row))
        .join('\n')
    },
    (event) => updates.push(event)
  )
  assert.deepEqual(
    updates.map((x) => x.percent),
    [0, 33, 66, 100]
  )
  assert.equal(updates[0].source, '博主 · Example')
  assert.equal(updates[2].source, '关键词 · dogs')
  assert.equal(updates[2].failed, 1)
  assert.equal(updates[3].hits, 4)
  assert.equal(updates[3].added, 1)
  assert.match(result, /新增 1 条/)
})

test('采集器不可用时不会把未执行来源算作完成', async () => {
  const updates = []
  await scan(
    initial(),
    async () => {
      throw Object.assign(Error('missing'), { code: 'ENOENT' })
    },
    (event) => updates.push(event)
  )
  assert.equal(updates.at(-1).completed, 1)
  assert.equal(updates.at(-1).failed, 1)
  assert.equal(
    updates.at(-1).percent,
    Math.floor(100 / initial().topics.length)
  )
})

test('方向筛选保留多次命中的分类，博主统计跟随筛选，关注更新不清空分类', async () => {
  const { presets } = require('../src/shared/youtubeTopics')
  const s = initial()
  const keys = Object.keys(presets)
  s.topics = keys.map((key) => presets[key][0])
  let i = 0
  await scan(s, async () => JSON.stringify(rows[i++ === 2 ? 1 : 0]))
  assert.deepEqual(s.videos[rows[0].id].categories, keys.slice(0, 2))
  assert.equal(rank(s).videos.length, 2)
  assert.equal(rank(s, keys[2]).creators[0].count, 1)
  assert.equal(rank(s, keys[2]).videos[0].id, rows[1].id)
  s.only = true
  s.following = [channel]
  await scan(s, async () => JSON.stringify(rows[0]))
  assert.equal(rank(s, keys[0]).videos.length, 1)
})

test('方向内优先相关标题，全部候选仍按播放量排列', () => {
  const s = initial()
  const categories = ['创意物品']
  s.videos = {
    a: { title: 'Official Trailer', channel: 'A', views: 100000, categories },
    b: { title: 'Interactive plush', channel: 'B', views: 80, categories },
  }
  assert.equal(rank(s).videos[0].channel, 'A')
  assert.equal(rank(s, '创意物品').videos[0].channel, 'B')
  assert.equal(rank(s, '创意物品').creators[0].id, 'B')
})

test('主页置顶、空频道关注、链接下载及重复请求', async (t) => {
  const root = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'yt-links-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const { createRadar } = require('../src/main/services/youtubeRadar')
  let calls = 0
  const radar = createRadar(root, null, async (args) => {
    calls++
    if (args.includes('--flat-playlist')) {
      assert.equal(args.at(-1), 'https://www.youtube.com/@demo')
      return JSON.stringify({ channel_id: channel, channel: 'Demo' })
    }
    assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=' + rows[0].id)
    if (args.includes('-o')) return fs.writeFileSync(args[args.indexOf('-o') + 1], 'video')
    return JSON.stringify({ ...rows[0], duration: 900, channel: 'Demo' })
  })
  const add = { action: 'addCreator', url: 'https://www.youtube.com/@demo/shorts?si=abc' }
  const get = { action: 'downloadLink', url: 'https://youtu.be/' + rows[0].id + '?si=abc' }
  await assert.rejects(radar.execute({ ...get, url: 'https://youtube.com.example/watch?v=' + rows[0].id }))
  await assert.rejects(radar.execute({ ...add, url: get.url }))
  assert.equal(calls, 0)
  await radar.execute(add)
  const result = await radar.execute(add)
  assert.equal(result.creators.length, 1)
  assert.equal(result.creators[0].count, 0)
  assert.deepEqual(result.following, [])
  assert.deepEqual((await radar.execute({ action: 'follow', id: channel })).following, [channel])
  await radar.execute({ action: 'save', topics: '', only: true, limit: 1 })
  const saved = await radar.execute(get)
  assert.equal(saved.videos[0].available, true)
  assert.equal(saved.creators.length, 1)
  assert.equal(saved.creators[0].count, 1)
  assert.equal(saved.used, 1)
  for (const prefix of ['https://youtube.com/shorts/', 'https://m.youtube.com/watch?v=']) {
    assert.equal((await radar.execute({ ...get, url: prefix + rows[0].id })).filePath, saved.filePath)
  }
  await assert.rejects(radar.execute({ ...get, url: 'https://youtu.be/' + rows[1].id }), /上限/)
  assert.equal(calls, 4)
})

test('X 帖子去除分享参数、跨域名去重、独立于 YouTube 博主', async (t) => {
  const root = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'x-links-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const { createRadar } = require('../src/main/services/youtubeRadar')
  const post = '2131773556815999483'
  let calls = 0
  const radar = createRadar(root, null, async (args) => {
    calls++
    assert.equal(args.at(-1), 'https://x.com/i/status/' + post)
    assert.ok(args.includes('--playlist-items'))
    if (args.includes('-o')) return fs.writeFileSync(args[args.indexOf('-o') + 1], 'video')
    return JSON.stringify({ entries: [{ id: '123', uploader: 'Demo', formats: [{}] }] })
  })
  const get = url => radar.execute({ action: 'downloadLink', url })
  await assert.rejects(get('https://x.com.example/demo/status/' + post))
  await assert.rejects(get('https://x.com/demo'))
  const result = await get('https://x.com/demo/status/' + post + '?s=20')
  assert.equal(result.videos[0].available, true)
  assert.equal(result.creators.length, 0)
  assert.equal((await get('https://twitter.com/demo/status/' + post)).filePath, result.filePath)
  assert.equal(calls, 2)
})
