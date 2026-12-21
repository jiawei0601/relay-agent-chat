import {Chat} from './chat.mjs'
import {discover,generate} from './providers.mjs'
import assert from 'node:assert/strict'
const chat=new Chat(':memory:',await discover(),async input=>{
  assert.equal(input.provider,'ollama')
  const result=await generate(input)
  console.log(result.slice(0,230))
  return result
})
const {current:room,agents:[a]}=chat.state()
chat.action({type:'saveAgent',room,agent:{...a,network:'browser'}})
chat.action({type:'send',room,text:'@Nova 請先搜尋「台灣高鐵」，再閱讀搜尋結果中的官方網站，簡短介紹它並以 [1] 等標記引用實際來源。',targets:[a.id]})
await chat.jobs.get(room).done
const messages=chat.messages(room)
console.log(messages.map(m=>m.text))
const reply=messages.find(m=>m.sources)
assert.ok(reply.sources.length)
assert.ok(messages.some(m=>m.kind==='search'&&!m.error))
assert.ok(reply.sources.some(s=>s.kind==='網頁'))
chat.db.close()
