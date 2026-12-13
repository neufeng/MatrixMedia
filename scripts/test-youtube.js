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
