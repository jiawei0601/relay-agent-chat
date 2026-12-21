import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {existsSync} from 'node:fs'
const embedded=fileURLToPath(new URL('./runtime/python.exe',import.meta.url))

export const levels=['off','search','read','browser']
export function networkTools(level) {
  const rank=levels.indexOf(level)
  return {
    ...(rank>=1?{search:{query:'公開搜尋關鍵字'}}:{}),
    ...(rank>=2?{web:{url:'完整 https 網址'}}:{}),
    ...(rank>=3?{click:{index:'可見連結或按鈕編號'},scroll:{},back:{}}:{})
  }
}

export class Network {
  constructor(level,signal) {
    this.level=level
    this.signal=signal
    this.sources=[]
  }
  start() {
    const child=this.child=spawn(existsSync(embedded)?embedded:'python',['-B','-X','utf8','-u',fileURLToPath(new URL('web_worker.py',import.meta.url)),this.level],
      {windowsHide:true,stdio:['pipe','pipe','ignore']})
    const fail=()=>this.child===child && this.pending?.reject(new Error('網路工具無法啟動或已結束，請確認 Python、Playwright 和 Chrome'))
    child.on('error',fail)
    child.stdin.on('error',fail)
    child.on('close',fail)
    createInterface({input:child.stdout}).on('line',line=>{
      if(this.child!==child)return
      try { this.pending?.resolve(JSON.parse(line)) } catch { fail() }
    })
  }
  async run(action) {
    if(!Object.hasOwn(networkTools(this.level),action.tool)) throw new Error('網路權限不足')
    this.signal.throwIfAborted()
    if(!this.child)this.start()
    const abort=()=>this.pending?.reject(this.signal.reason)
    this.signal.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(()=>this.pending?.reject(new Error('網路操作逾時')),40000)
    try {
      const response=await new Promise((resolve,reject)=>{
        this.pending={resolve,reject}
        this.child.stdin.write(JSON.stringify(action)+'\n')
      })
      if(response.error)throw new Error(response.error)
      return response.items.map(item=>{
        const u=new URL(item.url)
        if(u.protocol!=='https:'||u.username||u.password)throw new Error('不支援的來源')
        const previous=this.sources.find(s=>s.url===u.href)
        const source=previous||{id:this.sources.length+1,url:u.href}
        if(!previous)this.sources.push(source)
        if(!previous || action.tool!=='search')Object.assign(source,{
          title:item.title.slice(0,170),time:Date.now(),kind:action.tool==='search'?'搜尋摘要':'網頁',
          excerpt:item.snippet.slice(0,240)})
        return {ref:'['+source.id+']',url:source.url,title:source.title,controls:item.controls,
          text:item.snippet.slice(0,action.tool==='search'?180:1800)}
      })
    } catch(e) {
      this.close()
      throw e
    } finally {
      clearTimeout(timer)
      this.signal.removeEventListener('abort',abort)
      this.pending=null
    }
  }
  close() {
    const child=this.child
    if(!child)return
    this.child=null
    child.stdin.end()
    const stop=setTimeout(()=>child.kill(),2500)
    stop.unref()
    child.once('close',()=>clearTimeout(stop))
  }
}
