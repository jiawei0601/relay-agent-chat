import { spawn } from 'node:child_process'
import {
  closeSync, fstatSync, lstatSync, mkdirSync, openSync, opendirSync,
  readSync, realpathSync, renameSync, unlinkSync, writeFileSync
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const maxFile = 128 * 1024
const maxOutput = 64 * 1024
const windows = process.platform === 'win32'
const system = process.env.SystemRoot || 'C:\\Windows'
const privateNames = new Set([
  '.git','.svn','.hg','.ssh','.gnupg','.aws','.azure','.kube','.docker','.config',
  '.codex','.claude','.gemini','.npmrc','.pypirc','.netrc','.git-credentials',
  '.vault','.secret','.secrets','desktop.ini','autorun.inf','$recycle.bin','system volume information'
])
function sensitive(name) {
  return privateNames.has(name.toLowerCase()) ||
    /^(?:\.env|id_(?:rsa|ecdsa|ed25519|dsa))(?:\.|$)/i.test(name) ||
    /(?:^|[._-])(?:api[_-]?keys?|secrets?|credentials?|passwords?|tokens?|auth|service[_-]?account|private[_-]?key)(?:[._-].*)?\.(?:json|ini|xml|toml|ya?ml|txt|env)$/i.test(name) ||
    /\.(?:pem|pfx|key|p12|keystore|sqlite3?|kdbx|env)$/i.test(name)
}
const invalid = /[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/
const reserved = /^(?:con|aux|prn|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i
const forbidden = name => invalid.test(name) || sensitive(name) || reserved.test(name) ||
  /[:*?"<>|]|[. ]$|~\d+(?:\.|$)/.test(name)

function inside(parent, target) {
  const rel = relative(parent, target)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export function canonicalRoot(input) {
  if (typeof input !== 'string' || !isAbsolute(input) || invalid.test(input) ||
      /^[\\/]{2}/.test(input) || (windows && !/^[a-z]:[\\/]/i.test(input))) {
    throw new Error('請指定本機專案資料夾的完整路徑。')
  }
  let root
  try {
    root = realpathSync.native(input)
    if (!lstatSync(root).isDirectory()) throw new Error()
  } catch { throw new Error('找不到專案資料夾或無法存取。') }
  const restricted = windows
    ? [system, process.env.ProgramData, process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
       process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'RelayChat')]
    : ['/etc','/var','/bin','/lib','/usr','/sys','/dev','/proc','/root']
  const parts = root.slice(parse(root).root.length).split(sep)
  if (root === parse(root).root || /^[\\/]{2}/.test(root) || relative(root, input) !== '' || inside(root, homedir()) ||
      parts.some(sensitive) ||
      restricted.filter(Boolean).some(path => inside(path, root)) ||
      [process.env.APPDATA, process.env.LOCALAPPDATA].some(path => path && inside(root, path))) {
    throw new Error('請指定一般專案子資料夾，避免連結、磁碟根目錄、家目錄或系統與敏感位置。')
  }
  return root
}

function components(path, list) {
  if (typeof path !== 'string' || !path || /^[\\/]/.test(path)) throw new Error('請指定專案內相對路徑。')
  const parts = path.split(/[\\/]/).filter(part => part && part !== '.')
  if ((!parts.length && !list) || parts.some(forbidden)) throw new Error('路徑無效、越界或涉及敏感檔案。')
  return parts
}

function checkEntry(path) {
  const info = lstatSync(path, {throwIfNoEntry: false})
  if (!info) return
  if (info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) ||
      relative(path, realpathSync.native(path)) !== '') {
    throw new Error('不允許連結或特殊檔案。')
  }
  return info
}

function locate(root, parts, create = false) {
  let path = root
  for (const [index, name] of parts.entries()) {
    path = join(path, name)
    if (!inside(root, path)) throw new Error('超出專案範圍。')
    const entry = checkEntry(path)
    if (index < parts.length - 1) {
      if (entry && !entry.isDirectory()) throw new Error('上層路徑不是資料夾。')
      if (!entry && create) mkdirSync(path)
    }
  }
  return path
}

function list(path) {
  if (!checkEntry(path)?.isDirectory()) throw new Error('找不到資料夾。')
  const dir = opendirSync(path)
  const names = []
  try {
    for (let entry; (entry = dir.readSync());) {
      if (forbidden(entry.name) || entry.isSymbolicLink()) continue
      if (names.length >= 200) return names.sort().join('\n') + '\n（只列前 200 筆）'
      try {
        const info = checkEntry(join(path, entry.name))
        if (info) names.push(entry.name + (info.isDirectory() ? '/' : ''))
      } catch { /* Skip inaccessible or linked items. */ }
    }
  } finally { dir.closeSync() }
  return names.sort().join('\n') || '（沒有可列出的檔案）'
}

function validateText(content) {
  if (typeof content !== 'string' || !content.isWellFormed() || content.includes('\0'))
    throw new Error('只支援 UTF-8 文字檔。')
  if (Buffer.byteLength(content) > maxFile) throw new Error('檔案超過 128 KiB。')
}

function snapshot(path) {
  const entry = checkEntry(path)
  if (!entry) return null
  if (!entry.isFile()) throw new Error('請指定文字檔。')
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (stat.nlink !== 1 || stat.dev !== entry.dev || stat.ino !== entry.ino)
      throw new Error('檔案已變更，請重新讀取。')
    if (stat.size > maxFile) throw new Error('檔案超過 128 KiB。')
    const bytes = Buffer.alloc(stat.size)
    if (readSync(fd, bytes) !== stat.size) throw new Error('檔案已變更，請重新讀取。')
    let text
    try { text = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(bytes) }
    catch { throw new Error('只支援 UTF-8 文字檔。') }
    validateText(text)
    return {text, version:[stat.dev,stat.ino,stat.ctimeMs,stat.mtimeMs].join('/'),mode:stat.mode}
  } finally { closeSync(fd) }
}

function save(root, parts, before, content) {
  const path = locate(root, parts, true)
  if (!before) {
    writeFileSync(path, content, {flag:'wx'})
    return
  }
  const tmp = join(dirname(path), '.relay-' + randomUUID() + '.tmp')
  const fd = openSync(tmp, 'wx', before.mode)
  try {
    try { writeFileSync(fd, content) } finally { closeSync(fd) }
    const current = snapshot(locate(root, parts))
    if (current?.version !== before.version || current.text !== before.text)
      throw new Error('檔案在等待核准時已變更，請重新讀取後再提出修改。')
    renameSync(tmp, path)
  } catch (e) {
    try { unlinkSync(tmp) } catch { /* Preserve the original error. */ }
    throw e
  }
}

// The approved command runs as the current Windows user. cwd is not a sandbox.
function powershell(root, command, signal) {
  const bin = join(system, 'System32')
  const env = {}
  for (const key of ['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','SystemDrive','TEMP','TMP',
    'USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','ProgramData']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const options = {cwd:root,env,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']}
  return new Promise((resolve, reject) => {
    const child = spawn(join(bin,'WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoLogo','-NoProfile','-NonInteractive','-Command',
        '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n' + command +
        '\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }'], options)
    const chunks = []
    let length = 0, failure
    function stop(error) {
      if (failure) return
      failure = error
      if (!child.pid || child.exitCode !== null) return
      const killer = spawn(join(bin,'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
        {...options, cwd:bin, stdio:'ignore'})
      const fallback = () => { if (child.exitCode === null) child.kill('SIGKILL') }
      killer.once('error', fallback)
      killer.once('exit', code => { if (code) fallback() })
    }
    const abort = () => stop(signal.reason)
    const timer = setTimeout(()=>stop(new Error('指令逾時（120 秒），已要求停止。')),120000)
    signal?.addEventListener('abort',abort,{once:true})
    for (const stream of [child.stdout,child.stderr]) stream.on('data', chunk => {
      length += chunk.length
      if (length > maxOutput) stop(new Error('指令輸出超過 64 KiB，已要求停止。'))
      else chunks.push(chunk)
    })
    child.once('error',()=>stop(new Error('PowerShell 無法啟動。')))
    child.once('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if (failure) return reject(failure)
      const output = stripVTControlCharacters(Buffer.concat(chunks).toString('utf8')).trim()
      const result = ('exit code ' + code + '\n' + output).trim()
      if (code !== 0) reject(new Error(result))
      else resolve(result)
    })
  })
}

export async function executeTool(input, action, {signal, approve} = {}) {
  signal?.throwIfAborted()
  const root = canonicalRoot(input)
  const original = checkEntry(root)
  const {tool,command} = action
  let {content} = action
  async function confirm(request) {
    if (!approve || await approve(request) !== true) throw new Error('使用者未核准此操作。')
    signal?.throwIfAborted()
    const current = checkEntry(root)
    if (!current || current.dev !== original.dev || current.ino !== original.ino)
      throw new Error('核准期間專案資料夾已變更。')
  }
  if (tool === 'run') {
    if (!windows) throw new Error('此指令工具需要 Windows PowerShell。')
    if (typeof command !== 'string' || !command.isWellFormed() || !command.trim() || command.length > 4096 || invalid.test(command))
      throw new Error('請提供 4096 字以內的單行 PowerShell 指令。')
    await confirm({tool, command})
    return powershell(root, command, signal)
  }
  if (!['read','list','write','replace'].includes(tool)) throw new Error('不支援此專案工具。')
  const parts = components(action.path ?? (tool === 'list' ? '.' : ''), tool === 'list')
  const path = locate(root, parts)
  if (tool === 'list') return list(path)
  const before = snapshot(path)
  if (tool === 'read') {
    if (!before) throw new Error('找不到指定檔案。')
    if (action.limit) {
      const start=action.offset??0
      if (!Number.isSafeInteger(start) || start<0 || start>before.text.length) throw new Error('讀取起點超出範圍')
      const chunk=before.text.slice(start,start+action.limit)
      const next=start+chunk.length
      return next<before.text.length ? chunk+'\n（後續內容請用 read 加上 "offset":'+next+'）' : chunk
    }
    return before.text
  }
  if (tool==='replace') {
    if (!before || !action.find || typeof action.find!=='string') throw new Error('請先讀取原檔並提供要替換的片段。')
    const pos=before.text.indexOf(action.find)
    if (pos<0 || pos!==before.text.lastIndexOf(action.find)) throw new Error('原文片段必須存在且只出現一次。')
    validateText(content)
    content=before.text.slice(0,pos)+content+before.text.slice(pos+action.find.length)
  }
  if (tool==='write' && before && before.text.length>action.limit)
    throw new Error('原檔過長，請改用 replace 精準替換片段。')
  validateText(content)
  await confirm({tool:'write',path:parts.join('/'),content,before:before?.text ?? null})
  save(root, parts, before, content)
  return '已寫入 ' + parts.join('/') + '（' + Buffer.byteLength(content) + ' bytes）'
}
