import http from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Chat, Invalid } from './chat.mjs'
import { discover, generate } from './providers.mjs'
import { VERSION, updater } from './updates.mjs'

const assets = new Map([
  ['/', ['index.html','text/html']], ['/style.css', ['style.css','text/css']],
  ['/app.js', ['app.js','text/javascript']], ['/art.js', ['art.js','text/javascript']],
  ['/routing.js', ['routing.js','text/javascript']],
  ['/project.js', ['project.js','text/javascript']], ['/project.css',['project.css','text/css']],
  ['/logo.svg', ['logo.svg','image/svg+xml']]
])

let choosing=false
async function chooseFolder() {
  if(process.platform!=='win32') throw new Invalid('請直接貼上資料夾路徑')
  if(choosing) throw new Invalid('請先完成已開啟的資料夾選擇')
  choosing=true
  try {
    const binary=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const script=`
      [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
      Add-Type -AssemblyName System.Windows.Forms
      $form=New-Object System.Windows.Forms.Form
      $form.TopMost=$true
      $dialog=New-Object System.Windows.Forms.FolderBrowserDialog
      $dialog.Description="Relay - 選取專案資料夾"
      $dialog.ShowNewFolderButton=$false
      if ($dialog.ShowDialog($form) -eq 'OK') { [Console]::Write($dialog.SelectedPath) }
      $dialog.Dispose()
      $form.Dispose()
    `
    const {stdout}=await promisify(execFile)(binary,['-STA','-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:120000})
    return {path:stdout}
  } catch { throw new Invalid('無法開啟選擇器或已逾時，請貼上本機路徑') }
  finally { choosing=false }
}

export function makeServer(chat, scan = discover, updates = null) {
  const server = http.createServer(async (req, res) => {
    const reply = (status, body, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      })
      res.end(type === 'application/json' ? JSON.stringify(body) : body)
    }
    try {
      const host = '127.0.0.1:' + req.socket.localPort
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
        return reply(403, {error:'僅限本機存取'})
      const url = new URL(req.url, 'http://' + host)
      const asset = assets.get(url.pathname)
      if (asset && req.method === 'GET') {
        const [file, type] = asset
        return reply(200, await readFile(new URL('./public/' + file, import.meta.url)), type)
      }
      if (req.method === 'GET' && url.pathname === '/health') return reply(200, {app:'RelayChat',version:3,release:VERSION})
      if (req.headers['x-relay'] !== '1') return reply(403, {error:'拒絕跨站存取'})
      if (req.method === 'GET' && url.pathname === '/api/state')
        return reply(200, chat.state(url.searchParams.get('room')))
      if (req.method === 'POST' && req.headers['content-type'] === 'application/json' && url.pathname === '/api/action') {
        const parts = []
        let size = 0
        for await (const part of req) {
          size += part.length
          if (size > 128000) return reply(413, {error:'請縮短訊息'})
          parts.push(part)
        }
        let data
        try { data = JSON.parse(Buffer.concat(parts).toString()) }
        catch { throw new Invalid('資料格式錯誤') }
        if(updates?.busy) return reply(409,{error:'更新中，請稍後再操作'})
        if(updates && data?.type==='checkUpdate'){
          try {return reply(200,await updates.check())}
          catch(e){return reply(503,{error:'檢查失敗，請確認 GitHub 連線並稍後重試。'+e.message})}
        }
        if(updates && data?.type==='installUpdate'){
          if(req.headers.origin!=='http://'+host || choosing)return reply(403,{error:'請關閉資料夾選擇器並從本機聊天室操作'})
          try {
            const result=await updates.install(data.id)
            reply(200,result)
            server.close()
            chat.db.close()
            return
          } catch(e){return reply(409,{error:'更新未完成。'+e.message})}
        }
        if(data?.type==='chooseFolder') return reply(200,await chooseFolder())
        if (data?.type === 'shutdown') {
          if (chat.jobs.size) throw new Invalid('仍有進行中的討論，請先停止或等候完成')
          reply(200, {stopped:true})
          server.close()
          return
        }
        if (data?.type === 'refresh') {
          chat.providers = await scan(true)
          return reply(200, chat.state(data.room))
        }
        return reply(200, chat.state(chat.action(data)))
      }
      reply(404, {error:'找不到頁面'})
    } catch (e) {
      if (e instanceof Invalid) return reply(400, {error:e.message})
      console.error(e.message)
      reply(500, {error:'本機服務異常，請檢查終端機'})
    }
  })
  return server
}

async function main() {
  const port = Number(process.env.RELAY_PORT || 4317)
  const base = 'http://127.0.0.1:' + port
  function open() {
    console.log('Relay  ' + base + '    Ctrl+C 可停止服務')
    if (process.argv.includes('--open') && process.platform === 'win32')
      spawn('rundll32.exe', ['url.dll,FileProtocolHandler', base], {windowsHide:true, stdio:'ignore'}).unref()
  }
  const folder = process.env.RELAY_DATA || join(process.env.LOCALAPPDATA || homedir(), 'RelayChat')
  await mkdir(folder, {recursive: true})
  const chat = new Chat(join(folder, 'relay.sqlite'), await discover(), generate)
  const server = makeServer(chat, discover, updater(chat,folder))
  server.on('error', async err => {
    if (err.code === 'EADDRINUSE') {
      const health = await fetch(base + '/health',{signal:AbortSignal.timeout(2000),redirect:'error'})
        .then(r => r.json()).catch(() => null)
      if (health?.app === 'RelayChat') return open()
    }
    console.error('Relay 啟動失敗', err.message)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', open)
  process.on('SIGINT', () => {
    server.close()
    for (const job of chat.jobs.values()) job.controller.abort()
  })
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main()
