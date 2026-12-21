import {createHash,randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,open,rm,statfs,stat,copyFile} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {join,dirname,resolve} from 'node:path'
import {spawn,execFile} from 'node:child_process'
import {once} from 'node:events'
import {promisify} from 'node:util'
import {tmpdir,release} from 'node:os'
import {fileURLToPath} from 'node:url'
import tls from 'node:tls'

export const VERSION='3.1.0'
const root=dirname(fileURLToPath(import.meta.url))
const repo='jiawei0601/relay-agent-chat'
const api='https://api.github.com/repos/'+repo+'/releases/latest'
const MiB=1024*1024
const maxSize=300*MiB
const hosts=new Set(['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','api.github.com'])
const exec=promisify(execFile)
if(process.platform==='win32')tls.setDefaultCACertificates([...tls.getCACertificates('default'),...tls.getCACertificates('system')])

export function newer(a,b) {
  const ver=/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
  if(!ver.test(a)||!ver.test(b))throw new Error('版本格式無效')
  const parts=b.split('.').map(Number)
  for(const [i,num] of a.split('.').map(Number).entries())if(num!==parts[i])return num>parts[i]
  return false
}

export function parseRelease(r) {
  if(r.draft!==false||r.prerelease!==false||!r.tag_name?.startsWith('v'))throw new Error('找不到正式版本')
  const version=r.tag_name.slice(1)
  const available=newer(version,VERSION)
  const name='Relay-Agent-Chat-'+version+'-Windows-x64-Setup.exe'
  const url='https://github.com/'+repo+'/releases/download/v'+version+'/'+name
  const asset=r.assets?.find(a=>a.name===name && a.state==='uploaded' && a.browser_download_url===url)
  if(!asset||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>maxSize||!/^sha256:[a-f0-9]{64}$/.test(asset.digest))
    throw new Error('正式版缺少可驗證的 Windows x64 安裝檔')
  return {version,available,size:asset.size,url,hash:asset.digest.slice(7)}
}

async function github(url,signal) {
  for(let n=0;n<5;n++){
    const u=new URL(url)
    if(u.protocol!=='https:'||!hosts.has(u.hostname)||u.username||u.password||u.port)throw new Error('非預期的下載來源')
    const response=await fetch(u,{signal,redirect:'manual',headers:{'User-Agent':'RelayChat/'+VERSION}})
    if(response.status===200)return response
    await response.body?.cancel()
    if([301,302,303,307,308].includes(response.status)&&response.headers.has('location')){
      url=new URL(response.headers.get('location'),u)
      continue
    }
    throw new Error('GitHub 回應 '+response.status+'，請稍後再試')
  }
  throw new Error('下載重新導向過多')
}

export async function latest(){
  const response=await github(api,AbortSignal.timeout(15000))
  return parseRelease(await response.json())
}

export async function download(asset,path,request=github){
  const response=await request(asset.url,AbortSignal.timeout(300000))
  const file=await open(path,'wx')
  const hash=createHash('sha256')
  let size=0
  try {
    for await(const part of response.body){
      size+=part.length
      if(size>asset.size)throw new Error('安裝檔超出預期大小')
      hash.update(part)
      await file.writeFile(part)
    }
    if(size!==asset.size||hash.digest('hex')!==asset.hash)throw new Error('安裝檔大小或 SHA-256 驗證失敗')
    await file.sync()
  }finally{await file.close()}
}

function integrity(db){
  const rows=db.prepare('PRAGMA quick_check').all()
  return rows.length===1&&rows[0].quick_check==='ok'
}

export async function snapshot(db,dir){
  if(!integrity(db))throw new Error('資料庫檢查未通過，已取消更新')
  const folder=join(dir,'backups')
  await mkdir(folder,{recursive:true})
  const file=join(folder,'relay-'+VERSION+'-'+Date.now()+'.sqlite')
  db.prepare('VACUUM INTO ?').run(file)
  const copy=new DatabaseSync(file,{readOnly:true})
  try{if(!integrity(copy))throw new Error('備份驗證失敗')}finally{copy.close()}
  return file
}

async function writable(path){
  const probe=await mkdtemp(join(path,'.relay-test-'))
  await rm(probe,{recursive:true})
}

export async function environment(chat,folder){
  const checks=[]
  const add=(label,pass,optional=false)=>checks.push({label,pass:!!pass,optional})
  const installed=resolve(process.execPath).toLowerCase()===join(root,'node.exe').toLowerCase() &&
    ['Relay.exe','Uninstall.exe'].every(f=>existsSync(join(root,f)))
  add('Windows 10 以上 · x64',process.platform==='win32'&&process.arch==='x64'&&Number(release().split('.')[0])>=10)
  add('Relay 安裝版',installed)
  add('沒有進行中的任務',!chat.jobs.size)
  add('SQLite 資料完整',integrity(chat.db))
  try{
    const dbSize=(await stat(join(folder,'relay.sqlite'))).size
    for(const path of new Set([root,folder,tmpdir()])){
      const disk=await statfs(path)
      if(disk.bavail*disk.bsize < 900*MiB+dbSize)throw new Error()
      await writable(path)
    }
    add('可寫入且有足夠空間備份與安裝',true)
  }catch {add('需可寫入及 900 MiB 加上資料庫大小的可用空間',false)}
  const win=process.env.SystemRoot||'C:\\Windows'
  add('.NET Framework 與 PowerShell',existsSync(join(win,'Microsoft.NET/Framework64/v4.0.30319/clr.dll'))&&
    existsSync(join(win,'System32/WindowsPowerShell/v1.0/powershell.exe')))
  try{
    await exec(installed?join(root,'runtime/python.exe'):'python',['-B','-c','import playwright.sync_api,ssl'],{windowsHide:true,timeout:10000})
    add('Python 與 Playwright',true,true)
  }catch{add('Python 與 Playwright 需修復',false,true)}
  add('Chrome 或 Edge',[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)
    .some(dir=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].some(p=>existsSync(join(dir,p)))),true)
  add('已偵測到模型 CLI',chat.providers.some(p=>p.available),true)
  return checks
}

export function updater(chat,folder,services={latest,environment,download,snapshot,launch}){
  let offer=null,busy=false
  return {
    get busy(){return busy},
    async check(){
      if(busy)throw new Error('更新正在進行')
      const checks=await services.environment(chat,folder)
      const asset=await services.latest()
      if(!busy&&asset.available)offer={...asset,id:randomUUID(),at:Date.now()}
      else offer=null
      return {current:VERSION,latest:asset.version,available:asset.available,size:asset.size,checks,id:offer?.id,
        installed:checks.find(c=>c.label==='Relay 安裝版')?.pass}
    },
    async install(id){
      if(busy||!offer||id!==offer.id||Date.now()-offer.at>900000)throw new Error('請重新檢查版本')
      if(chat.jobs.size)throw new Error('仍有工作進行中，請完成後再試')
      busy=true
      const asset=offer
      let dir
      try{
        const checks=await services.environment(chat,folder)
        if(checks.some(c=>!c.pass&&!c.optional))throw new Error('必要環境檢查未通過，請重新檢查')
        dir=await mkdtemp(join(tmpdir(),'relay-upgrade-'))
        await services.download(asset,join(dir,'Setup.exe'))
        await services.snapshot(chat.db,folder)
        await services.launch(dir,asset.hash)
        return {restarting:true,version:asset.version}
      }catch(e){
        busy=false
        if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{})
        throw e
      }
    }
  }
}

async function launch(dir,hash){
  const exe=join(dir,'Apply.exe')
  await copyFile(join(root,'Relay.exe'),exe)
  const child=spawn(exe,['--apply',String(process.pid),root,hash],{cwd:dir,detached:true,windowsHide:true,stdio:'ignore'})
  await once(child,'spawn')
  child.unref()
}
