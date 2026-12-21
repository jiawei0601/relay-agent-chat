import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as tick} from 'node:timers/promises'
import {Chat,Invalid} from './chat.mjs'
import {createProviders} from './providers.mjs'
import {executeTool} from './workspace.mjs'

function setup(t,generate) {
  const root=mkdtempSync(join(tmpdir(),'relay-scenario-'))
  const providers=['ollama','codex','claude','agy'].map(id=>({id,available:true,models:['qwen3.5:4b']}))
  const chat=new Chat(':memory:',providers,generate)
  t.after(()=>{chat.db.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const {current:room,agents:[a,b,c]}=chat.state()
  const action=(type,p={})=>chat.action({type,room,...p})
  function setupRoom(access={[a.id]:'run',[b.id]:'write'}) {
    action('project',{root,access})
    return chat.state().rooms[0].project.version
  }
  const send=(opts={})=>{
    action('send',{text:'@Nova 整合',project:chat.state(room).rooms.find(r=>r.id===room).project.version,targets:[a.id],...opts})
    return chat.jobs.get(room)
  }
  return {root,chat,room,a,b,c,action,send,setupRoom}
}

test('cross-provider collaboration runs through the selected CLI adapters with explicit approval',async t=>{
  const scripts=[
    ['claude','fable',{tool:'delegate',to:'Atlas',task:'撰寫說明'}],
    ['codex','gpt-6.3-astra',{tool:'write',path:'hello.txt',content:'hello'}],
    ['codex','gpt-6.3-astra',{tool:'finish',text:'已寫好 hello'}],
    ['claude','fable',{tool:'delegate',to:'Echo',task:'讀回文字'}],
    ['agy','gemini-4-neon-high',{tool:'read',path:'hello.txt'}],
    ['agy','gemini-4-neon-high',{tool:'finish',text:'核對完成'}],
    ['claude','fable',{tool:'finish',text:'已整合'}]
  ]
  const errors=[]
  const adapters=createProviders({locate:id=>id,run:async (file,args,{prompt})=>{
    const [id,model,response]=scripts.shift()
    try {
      assert.equal(file,id)
      assert.equal(args[args.indexOf('--model')+1],model)
      if(file==='agy') {
        assert.equal(args[args.indexOf('--mode')+1],'plan')
        assert.ok(args.includes('--sandbox'))
        const frame=JSON.parse(prompt)
        assert.equal(frame.event,'user')
        if(response.tool==='finish')assert.match(frame.message.content,/hello/)
        return JSON.stringify({event:'result',result:{status:'SUCCESS',response:JSON.stringify(response)}})
      }
      if(file==='claude' && response.tool==='finish') {
        assert.match(prompt,/核對完成/)
        assert.match(prompt,/已寫好 hello/)
      }
    } catch(e) {errors.push(e.message)}
    return JSON.stringify(response)
  }})
  const {chat,root,a,b,c,setupRoom,send,action}=setup(t,adapters.generate)
  const cloud=[[a.id,'claude','fable'],[b.id,'codex','gpt-6.3-astra'],[c.id,'agy','gemini-4-neon-high']]
  for(const [id,provider,model] of cloud)action('saveAgent',{agent:{...chat.agents().find(x=>x.id===id),provider,model}})
  setupRoom({[a.id]:'run',[b.id]:'write',[c.id]:'read'})
  assert.throws(()=>send({cloud:cloud.slice(0,1)}),/雲端/)
  const job=send({cloud})
  for(let i=0;i<150 && !job.progress.pending;i++) await new Promise(resolve=>setTimeout(resolve,10))
  t.after(()=>job.controller.abort())
  const pending=job.progress.pending
  assert.equal(pending?.name,'Atlas')
  assert.equal(pending.before,null)
  assert.ok(!existsSync(join(root,'hello.txt')))
  assert.throws(()=>action('decide',{pending:'stale',allow:true}),Invalid)
  action('decide',{pending:pending.id,allow:true})
  assert.throws(()=>action('decide',{pending:pending.id,allow:true}),Invalid)
  await job.done
  assert.deepEqual(errors,[])
  assert.equal(scripts.length,0)
  assert.equal(readFileSync(join(root,'hello.txt'),'utf8'),'hello')
  assert.match(chat.messages(chat.rooms()[0].id).at(-1).text,/委派 2 次/)
})

test('denial, stale project selection and stop prevent writes',async t=>{
  const {chat,root,setupRoom,send,action}=setup(t,async()=>JSON.stringify({tool:'write',path:'new.txt',content:'x'}))
  const version=setupRoom()
  setupRoom()
  assert.throws(()=>send({project:version}),Invalid)
  for (const allow of [false,null]) {
    const job=send()
    await tick()
    const {id}=job.progress.pending
    assert.throws(()=>setupRoom(),Invalid)
    if(allow===null)action('cancel')
    else action('decide',{pending:id,allow})
    await job.done
    assert.equal(chat.state().job,null)
    assert.ok(!existsSync(join(root,'new.txt')))
    assert.throws(()=>action('decide',{pending:id,allow:true}),Invalid)
  }
})

test('read-only agents cannot execute a write, disabled agents cannot be targeted',async t=>{
  let count=0
  const {root,a,b,chat,setupRoom,send}=setup(t,async()=>{count++;return '{"tool":"write","path":"block","content":"x"}'})
  setupRoom({[a.id]:'read',[b.id]:'off'})
  assert.throws(()=>send({text:'@Atlas 寫入',targets:[b.id]}),Invalid)
  await send().done
  assert.equal(count,3)
  assert.equal(chat.state().messages.at(-1).error,true)
  assert.ok(!existsSync(join(root,'block')))
})

test('another room cannot run an overlapping project until completion',async t=>{
  const {chat,a,setupRoom,send,action,root}=setup(t,async()=>'{ "tool":"finish","text":"完成" }')
  setupRoom()
  const room=action('create',{name:'第二間'})
  action('project',{room,root,access:{[a.id]:'run'}})
  const job=send()
  const project=chat.rooms().find(r=>r.id===room).project.version
  assert.throws(()=>send({room,project}),/同一專案/)
  await job.done
  action('send',{room,project,text:'再試一次',targets:[a.id]})
  await chat.jobs.get(room).done
})

test('paged reads and an approved exact edit preserve unrelated content',async t=>{
  const {root}=setup(t)
  const path='example.txt'
  const original='a'.repeat(2200)+'old\nlast'
  writeFileSync(join(root,path),original)
  assert.match(await executeTool(root,{tool:'read',path,limit:2000}),/offset.*2000/)
  assert.match(await executeTool(root,{tool:'read',path,offset:2000,limit:2000}),/old/)
  await assert.rejects(executeTool(root,{tool:'write',path,limit:2000,content:'oops'}),/過長/)
  await assert.rejects(executeTool(root,{tool:'replace',path,find:'a',content:''}),/一次/)
  await executeTool(root,{tool:'replace',path,find:'old',content:'new'},{
    approve:p=>p.before===original && p.content.endsWith('new\nlast')
  })
  assert.equal(readFileSync(join(root,path),'utf8'),original.replace('old','new'))
})
