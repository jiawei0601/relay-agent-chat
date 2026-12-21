import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,rmSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {Chat} from './chat.mjs'
import {parseRelease,newer,VERSION,updater,download,snapshot} from './updates.mjs'

const name='Relay-Agent-Chat-3.10.0-Windows-x64-Setup.exe'
const digest='sha256:'+createHash('sha256').update('test').digest('hex')
const asset={name,digest,state:'uploaded',size:4,browser_download_url:'https://github.com/jiawei0601/relay-agent-chat/releases/download/v3.10.0/'+name}
const release={tag_name:'v3.10.0',prerelease:false,draft:false,assets:[asset]}
function fixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'relay-test-update-'))
  const chat=new Chat(join(folder,'relay.sqlite'),[{id:'ollama',available:true,models:['demo']}],async()=>'測試回覆')
  t.after(()=>{chat.db.close();rmSync(folder,{recursive:true,force:true,maxRetries:4})})
  return {chat,folder}
}
test('numeric versions, release identity, no drafts or unofficial assets',()=>{
  assert.equal(newer('3.10.0','3.9.9'),true)
  assert.equal(newer(VERSION,VERSION),false)
  assert.equal(newer('3.0.0',VERSION),false)
  assert.equal(parseRelease(release).available,true)
  for(const patch of [{tag_name:'v3.10.0-rc1'},{draft:true},{prerelease:true},{assets:[]},
    {assets:[{...asset,digest:null}]},{assets:[{...asset,browser_download_url:'https://example.com/setup.exe'}]}]){
    assert.throws(()=>parseRelease({...release,...patch}))
  }
})
test('download verifies both SHA-256 and length',async t=>{
  const {folder}=fixture(t)
  const info=parseRelease(release)
  for(const text of ['fail','t','tests']){
    await assert.rejects(download(info,join(folder,text),async()=>new Response(text)))
  }
  await download(info,join(folder,'ok'),async()=>new Response('test'))
})
test('SQLite backup contains complete settings, conversation and project permissions',async t=>{
  const {chat,folder}=fixture(t)
  const {current:room,agents:[agent]}=chat.state()
  chat.action({type:'saveAgent',room,agent:{...agent,name:'小星'}})
  chat.action({type:'send',room,text:'@小星 請保留',targets:[agent.id]})
  await chat.jobs.get(room).done
  chat.action({type:'project',room,root:folder,access:{[agent.id]:'read'}})
  const copy=new DatabaseSync(await snapshot(chat.db,folder),{readOnly:true})
  try{
    for(const table of ['agents','rooms','messages','projects']){
      const sql='SELECT * FROM '+table+' ORDER BY rowid'
      assert.deepEqual(copy.prepare(sql).all(),chat.db.prepare(sql).all())
    }
  }finally{copy.close()}
})
test('one-time offer checks conditions again and refuses busy rooms or backup failures',async t=>{
  const {chat,folder}=fixture(t)
  const events=[]
  let ready=true
  const u=updater(chat,folder,{
    latest:async()=>parseRelease(release),
    environment:async()=>[{label:'Relay 安裝版',pass:ready}],
    download:async()=>events.push('download'),
    snapshot:async()=>{events.push('backup');throw Error('backup failure')},
    launch:async()=>events.push('launch')
  })
  const offer=await u.check()
  await assert.rejects(u.install('bad'))
  chat.jobs.set('room',{})
  await assert.rejects(u.install(offer.id))
  chat.jobs.clear()
  ready=false
  await assert.rejects(u.install(offer.id))
  assert.deepEqual(events,[])
  ready=true
  await assert.rejects(u.install(offer.id),/backup failure/)
  assert.deepEqual(events,['download','backup'])
  assert.equal(u.busy,false)
})
