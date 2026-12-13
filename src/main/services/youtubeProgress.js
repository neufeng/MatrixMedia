const { createInterface } = require('readline')

// yt-dlp 为每条轨道单独报告字节数。只发送数值，不转发命令行、文件名或下载链接。
const progressArgs = [
  '--progress',
  '--newline',
  '--progress-delta',
  '0.3',
  '--progress-template',
  'download:MM_PROGRESS|%(info.vcodec)s|%(info.acodec)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
]

function number(value) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function watchProgress(child, notify) {
  for (const input of [child.stdout, child.stderr]) {
    createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
      if (line.startsWith('[Merger]')) return notify({ stage: 'merge' })
      if (!line.startsWith('MM_PROGRESS|')) return
      const [, video, audio, bytes, size, estimate, speed, eta] =
        line.split('|')
      const downloaded = number(bytes)
      if (downloaded === null) return
      const total = number(size) || number(estimate)
      notify({
        stage:
          video === 'none' ? 'audio' : audio === 'none' ? 'video' : 'media',
        downloaded,
        total,
        percent: total
          ? Math.min(100, Math.floor((100 * downloaded) / total))
          : null,
        speed: number(speed),
        eta: number(eta),
      })
    })
  }
}

module.exports = { progressArgs, watchProgress }
