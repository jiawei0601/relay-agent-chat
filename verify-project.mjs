// Opt-in real Ollama check. No model-supplied command other than this fixed probe can run.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Chat } from './chat.mjs'
import { discover, generate } from './providers.mjs'
const root=mkdtempSync(join(tmpdir(),'relay-local-'))
const providers=await discover()
const chat=new Chat(':memory:',providers,async input=>{
  assert.equal(input.provider,'ollama')
  const text=await generate(input)
  console.log(input.model,text.slice(0,220))
  return text
})
const {current:room,agents:[nova,atlas]}=chat.state()
const command='Get-Content result.txt'
try {
  writeFileSync(join(root,'source.txt'),'RIVER-572')
  chat.action({room,type:'project',root,access:{[nova.id]:'run',[atlas.id]:'write'}})
  const {project}=chat.rooms()[0]
  const text='@Nova 請先用 delegate 把以下工作交給 Atlas：讀取 source.txt，將讀到的原文寫入 result.txt。等 Atlas 回報後，請逐字使用以下 JSON 驗收，不得加管線或參數。\n'+JSON.stringify({tool:'run',command})+'\n最後回報實際輸出。'
  chat.action({room,type:'send',text,targets:[nova.id],project:project.version})
  const job=chat.jobs.get(room)
  const timer=setInterval(()=>{
    const p=job.progress.pending
    if(p) chat.action({room,type:'decide',pending:p.id,allow:
      (p.tool==='write' && p.path==='result.txt' && p.content.trim()==='RIVER-572') ||
      (p.tool==='run' && p.command===command)})
  },100)
  try { await job.done } finally { clearInterval(timer) }
  const ms=chat.messages(room)
  console.log(ms.map(m=>[m.name,m.text,m.detail].join(' ')))
  assert.ok(ms.some(m=>m.kind==='delegate'&&m.name==='Nova'))
  assert.ok(ms.some(m=>m.kind==='read'&&m.name==='Atlas'&&!m.error))
  assert.equal(readFileSync(join(root,'result.txt'),'utf8').trim(),'RIVER-572')
  assert.ok(ms.some(m=>m.kind==='run' && !m.error && m.detail.includes('RIVER-572')))
} finally {
  chat.db.close()
  rmSync(root,{recursive:true})
}
