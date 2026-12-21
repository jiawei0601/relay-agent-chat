import test from 'node:test'
import assert from 'node:assert/strict'
import {Chat,Invalid} from './chat.mjs'
import {Network,networkTools} from './network.mjs'

test('network permissions are cumulative and default closed',async()=>{
  assert.deepEqual(networkTools(undefined),{})
  assert.deepEqual(Object.keys(networkTools('search')),['search'])
  assert.deepEqual(Object.keys(networkTools('read')),['search','web'])
  assert.ok(networkTools('browser').click)
  const reader=new Network('read',new AbortController().signal)
  await assert.rejects(reader.run({tool:'click',index:1}),/權限/)
  assert.equal(reader.child,undefined)
})

test('room routes web tools per agent, preserves independent mode and rejects invalid permissions',async t=>{
  const calls=[]
  const chat=new Chat(':memory:',[{id:'ollama',available:true,models:['test']}],async ({prompt})=>{
    calls.push(prompt)
    return JSON.stringify({tool:'finish',text:'MODEL_ANSWER_'+calls.length})
  })
  t.after(()=>chat.db.close())
  const {current:room,agents}=chat.state()
  const update=(i,network)=>chat.action({type:'saveAgent',room,agent:{...agents[i],network}})
  assert.throws(()=>update(0,'admin'),Invalid)
  update(0,'browser')
  update(1,'search')
  chat.action({type:'mode',room,mode:'independent'})
  chat.action({type:'send',room,text:'Hello',targets:agents.map(a=>a.id)})
  await chat.jobs.get(room).done
  assert.match(calls[0],/"tool":"click"/)
  assert.doesNotMatch(calls[0],/"tool":"run"/)
  assert.match(calls[1],/"tool":"search"/)
  assert.doesNotMatch(calls[1],/"tool":"web"|MODEL_ANSWER_1/)
  assert.doesNotMatch(calls[2],/"tool":"search"/)
})
