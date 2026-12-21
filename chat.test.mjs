import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chat, Invalid } from './chat.mjs'
import { makeServer } from './server.mjs'

const providers = [
  {id:'ollama',available:true,models:['qwen3.5:4b','qwen3:4b']},
  {id:'codex',available:true,models:[]},
  {id:'claude',available:true,models:['sonnet']}
]
function setup(t, gen = async ()=>'回答') {
  const chat=new Chat(':memory:', providers, gen)
  t.after(()=>chat.db.close())
  const {current:room, agents}=chat.state()
  const act=(type, params={})=>chat.action({room,type,...params})
  const send=(opts={})=>{
    act('send',{text:'請規劃這個任務',targets:agents.map(a=>a.id),...opts})
    return chat.jobs.get(room).done
  }
  return {chat,room,agents,act,send}
}

test('a reopened local database preserves profiles, room membership and conversation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'relay-'))
  const file=join(dir,'test.sqlite')
  let chat=new Chat(file,providers,async ()=>'本機回答')
  t.after(()=>{chat.db.close();rmSync(dir,{recursive:true})})
  const {current:room,agents}=chat.state()
  chat.action({type:'saveAgent',room,agent:{...agents[0],name:'星星'}})
  chat.action({type:'toggle',room,id:agents[1].id,enabled:false})
  chat.action({type:'send',room,text:'@星星 早安',targets:[agents[0].id]})
  await chat.jobs.get(room).done
  const snapshot=chat.state()
  chat.db.close()
  chat=new Chat(file,providers,async ()=>'')
  assert.deepEqual(chat.state(),snapshot)
})

test('relay shares earlier replies and role instructions, independent mode isolates this round',async t=>{
  const inputs=[]
  const {chat,room,agents,act,send}=setup(t,async input=>{
    inputs.push(input)
    return '成員回報'+inputs.length
  })
  await send()
  assert.equal(inputs[1].model,agents[1].model)
  assert.ok(inputs[1].prompt.includes(agents[1].traits))
  assert.ok(inputs[1].prompt.includes(agents[1].scope))
  assert.match(inputs[1].prompt,/第2位 Atlas/)
  assert.match(inputs[1].prompt,/成員回報1/)
  assert.match(inputs[2].prompt,/成員回報2/)
  act('mode',{mode:'independent'})
  await send()
  assert.match(inputs[5].prompt,/成員回報3/)
  assert.doesNotMatch(inputs[5].prompt,/成員回報[45]/)
  assert.equal(chat.messages(room).length,8)
})

test('agent order, membership, mentions, deletion and historical snapshots',async t=>{
  const {chat,room,agents,act,send}=setup(t)
  const [first,second]=agents
  const other=act('create',{name:'空房'})
  act('toggle',{id:first.id,enabled:false})
  assert.ok(chat.state(other).rooms.find(r=>r.id===other).members.includes(first.id))
  assert.throws(()=>send({targets:[first.id]}),Invalid)
  act('saveAgent',{agent:{...second,name:'小明',position:0}})
  assert.equal(chat.agents()[0].name,'小明')
  await send({text:'@小明 提議',targets:[second.id]})
  assert.equal(chat.messages(room).length,2)
  act('removeAgent',{id:second.id})
  assert.equal(chat.messages(room)[1].name,'小明')
  assert.ok(chat.rooms().every(r=>!r.members.includes(second.id)))
  assert.equal(chat.messages(other).length,0)
  act('delete')
  assert.deepEqual(chat.messages(room),[])
  chat.action({room:other,type:'delete'})
  assert.equal(chat.rooms().length,1)
})

test('line assignments preserve the common brief, share results and exclude other instructions',async t=>{
  const prompts=[]
  const {agents,send}=setup(t,async ({prompt})=>{prompts.push(prompt);return '提案內容'})
  const targets=agents.slice(0,2).map(a=>a.id)
  await send({text:'共用目標\n@Nova 發想名稱\n@Atlas：評估難度',targets})
  assert.equal(prompts.length,2)
  assert.ok(prompts.every(p=>p.includes('共用目標')))
  assert.match(prompts[0],/發想名稱/)
  assert.doesNotMatch(prompts[0],/評估難度/)
  assert.match(prompts[1],/評估難度/)
  assert.match(prompts[1],/提案內容/)
  assert.doesNotMatch(prompts[1],/發想名稱/)
  assert.throws(()=>send({text:'@Missing 不要廣播'}),Invalid)
})

test('invalid names, models, duplicate agents and missing cloud acknowledgement are blocked',async t=>{
  const {agents,act,send,chat}=setup(t)
  const [a,b]=agents
  for (const changes of [{name:'@me'},{name:b.name},{model:'--flag'},{provider:'shell'}]) {
    assert.throws(()=>act('saveAgent',{agent:{...a,...changes}}),Invalid)
  }
  act('saveAgent',{agent:{...a,provider:'claude',model:'sonnet'}})
  assert.throws(()=>send(),/雲端/)
  assert.throws(()=>send({cloud:[[a.id,'claude','opus']]}),/雲端/)
  assert.equal(chat.state().messages.length,0)
  await send({cloud:[[a.id,'claude','sonnet']]})
  assert.equal(chat.state().messages[1].model,'sonnet')
})

test('running jobs can be stopped, prevent duplicate sends and never run later speakers',async t=>{
  let calls=0
  const {act,send,chat}=setup(t,({signal})=>new Promise((_,reject)=>{
    calls++
    signal.addEventListener('abort',()=>reject(signal.reason))
  }))
  const done=send()
  assert.throws(()=>send(),/討論中/)
  assert.throws(()=>act('delete'),Invalid)
  act('cancel')
  await done
  assert.equal(calls,1)
  assert.equal(chat.state().job,null)
  assert.equal(chat.state().messages.at(-1).system,true)
})

test('one failed CLI leaves remaining agents active and failure text out of prompts',async t=>{
  let n=0
  const {send,chat}=setup(t,async ({prompt})=>{
    if(++n===1) throw new Error('服務錯誤')
    assert.doesNotMatch(prompt,/服務錯誤/)
    return '完成'
  })
  await send()
  assert.deepEqual(chat.state().messages.map(m=>m.text),['請規劃這個任務','服務錯誤','完成','完成'])
})

test('HTTP rejects foreign origins and simple requests, accepts same-origin JSON', async t=>{
  const {chat}=setup(t)
  const server=makeServer(chat)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const base='http://127.0.0.1:'+server.address().port
  const headers={'X-Relay':'1','Content-Type':'application/json'}
  assert.equal((await fetch(base+'/api/state')).status,403)
  const send=origin=>fetch(base+'/api/action',{method:'POST',headers:{...headers,origin},
    body:JSON.stringify({type:'create',name:'新增'})})
  assert.equal((await send('https://example.com')).status,403)
  assert.equal((await send(base)).status,200)
  assert.equal(chat.rooms().length,2)
})
