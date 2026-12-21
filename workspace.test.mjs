import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { canonicalRoot, executeTool } from './workspace.mjs'

const isWindows = process.platform === 'win32'
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(),'relay-workspace-'))
  const root = join(base, '測試 project')
  mkdirSync(root)
  t.after(async()=>{
    for (let attempt=0;;attempt++) {
      try { rmSync(base,{force:true, recursive:true}); return }
      catch(err) {
        if (attempt>=8 || !['EPERM','EBUSY','ENOTEMPTY'].includes(err.code)) throw err
        await delay(150)
      }
    }
  })
  const invoke = (action, approve, signal) => executeTool(root,action,{approve,signal})
  return {base,root,invoke}
}

test('root must be an existing, local project directory',t=>{
  const {base,root}=fixture(t)
  const file = join(base,'readme')
  writeFileSync(file,'test')
  assert.equal(canonicalRoot(root),root)
  for (const path of [file,join(root,'absent'),'.',parse(root).root,homedir(),'//invalid/share']) {
    assert.throws(()=>canonicalRoot(path))
  }
  if (isWindows) assert.throws(()=>canonicalRoot(process.env.SystemRoot))
})

test('list, read, new file and overwrite honor approval and preserve UTF-8',async t=>{
  const {invoke}=fixture(t)
  const action = {tool:'write',path:'docs/筆記.md',content:'第一版\n'}
  const approvals = []
  const approve = async proposal=>{approvals.push(proposal);return true}
  await invoke(action,approve)
  assert.equal(await invoke({tool:'list',path:'.'}),'docs/')
  assert.equal(await invoke({tool:'list',path:'docs'}),'筆記.md')
  assert.equal(await invoke({tool:'read',path:action.path}),action.content)
  await invoke({...action,content:'第二版'},approve)
  assert.equal(await invoke({tool:'read',path:action.path}),'第二版')
  assert.deepEqual(approvals,[{...action,before:null},{...action,before:action.content,content:'第二版'}])
})

test('rejects unapproved writes and races while approval is pending',async t=>{
  const {root,invoke}=fixture(t)
  const action={tool:'write',path:'src/new.txt',content:'replacement'}
  await assert.rejects(invoke(action,()=>false),/未核准/)
  await assert.rejects(invoke(action),/未核准/)
  assert.deepEqual(readdirSync(root),[])
  const path=join(root,action.path)
  const change = () => {writeFileSync(path,'someone else');return true}
  mkdirSync(join(root,'src'))
  await assert.rejects(invoke(action,change))
  writeFileSync(path,'before')
  await assert.rejects(invoke(action,change),/已變更/)
  assert.equal(readFileSync(path,'utf8'),'someone else')
  assert.deepEqual(readdirSync(join(root,'src')),['new.txt'])
  const ctrl=new AbortController()
  await assert.rejects(invoke(action,()=>{ctrl.abort();return true},ctrl.signal),{name:'AbortError'})
  assert.equal(readFileSync(path,'utf8'),'someone else')
})

test('rejects traversal, device names, credential files, binary and large files',async t=>{
  const {root,invoke}=fixture(t)
  writeFileSync(join(root,'bad.bin'),Buffer.from([255,255,255]))
  writeFileSync(join(root,'big.txt'),'x'.repeat(128*1024+1))
  writeFileSync(join(root,'.env'),'dummy')
  let approvals=0
  const approve=()=>{approvals++;return true}
  for (const path of ['..','./../outside','..\\x',root,'//server','/abs','C:foo','file:stream',
    'aux','con.txt','a./z','.env','.env.local','.git/config','private.pem','credentials.json',
    'big.txt','bad.bin']) {
    await assert.rejects(invoke({tool:'write',path,content:'none'},approve))
    await assert.rejects(invoke({tool:'read',path}))
  }
  assert.doesNotMatch(await invoke({tool:'list',path:'.'}),/\.env/)
  assert.equal(approvals,0)
})

test('rejects junctions, hard links and links added while waiting',async t=>{
  const {base,root,invoke}=fixture(t)
  const external=join(base,'external')
  mkdirSync(external)
  writeFileSync(join(external,'file'),'unchanged')
  symlinkSync(external,join(root,'junction'),isWindows?'junction':'dir')
  assert.throws(()=>canonicalRoot(join(root,'junction')))
  linkSync(join(external,'file'),join(root,'hard.txt'))
  for (const path of ['junction/file','hard.txt']) {
    await assert.rejects(invoke({tool:'read',path}),/連結/)
    await assert.rejects(invoke({tool:'write',path,content:'test'},()=>true),/連結/)
  }
  await assert.rejects(invoke({tool:'write',path:'late/file',content:'test'},()=>{
    symlinkSync(external,join(root,'late'),isWindows?'junction':'dir')
    return true
  }),/連結/)
  assert.equal(readFileSync(join(external,'file'),'utf8'),'unchanged')
})

test('a project replaced with a junction cannot redirect an approved request',async t=>{
  const {base,root,invoke}=fixture(t)
  const external=join(base,'elsewhere')
  mkdirSync(external)
  await assert.rejects(invoke({tool:'write',path:'new.txt',content:'blocked'},()=>{
    renameSync(root,join(base,'original'))
    symlinkSync(external,root,isWindows?'junction':'dir')
    return true
  }),/連結|變更/)
  await assert.rejects(invoke({tool:'list',path:'.'}),/連結/)
  assert.deepEqual(readdirSync(external),[])
})

test('PowerShell receives approved command, project cwd and reports exit codes',{skip:!isWindows},async t=>{
  const {root,invoke}=fixture(t)
  const run=command=>({tool:'run',command})
  await assert.rejects(invoke(run('New-Item blocked.txt'),()=>false),/未核准/)
  await assert.rejects(invoke(run('Get-Location\nGet-Date'),()=>true),/單行/)
  assert.deepEqual(readdirSync(root),[])
  process.env.RELAY_TEST_SECRET='private-sentinel'
  t.after(()=>{delete process.env.RELAY_TEST_SECRET})
  const action=run("Write-Output '哈囉'; $env:RELAY_TEST_SECRET; (Get-Location).Path")
  const response=await invoke(action,proposal=>{assert.deepEqual(proposal,action);return true})
  assert.match(response,/exit code 0/)
  assert.ok(response.includes(root))
  assert.match(response,/哈囉/)
  assert.doesNotMatch(response,/private-sentinel/)
  await assert.rejects(invoke(run('exit 9'),()=>true),/exit code 9/)
  await assert.rejects(invoke(run("Write-Output ('a' * 70000)"),()=>true),/64 KiB/)
})

test('cancelling a running PowerShell script terminates its child process',{skip:!isWindows,timeout:18000},async t=>{
  const {root,invoke}=fixture(t)
  const ctrl=new AbortController()
  const command = "node -e \"require('node:fs').writeFileSync('child.pid',String(process.pid));setTimeout(()=>{},10000)\""
  const running=invoke({tool:'run',command},()=>true,ctrl.signal)
  const file=join(root,'child.pid')
  const cancelled=assert.rejects(running,{name:'AbortError'})
  for (let i=0;i<100 && !existsSync(file);i++) await delay(50)
  ctrl.abort()
  await cancelled
  assert.ok(existsSync(file),'fixture child was launched')
  const pid=Number(readFileSync(file,'utf8'))
  assert.ok(pid>0)
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
})
