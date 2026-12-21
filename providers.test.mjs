import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createProviders } from './providers.mjs'

const locate = id => id + '.exe'
const prompt = '討論 A & B "quoted" $HOME | test\n第二行'
const local = { name: 'qwen3.5:4b', size: 100, details: { format: 'gguf' } }

test('Claude Code offers Fable and forwards the selected alias unchanged',async t=>{
  mockModels(t,[local])
  const claude=createProviders({locate,run:async (_,args)=>{
    assert.equal(args[args.indexOf('--model')+1],'fable')
    return 'ok'
  }})
  assert.ok((await claude.discover()).find(p=>p.id==='claude').models.includes('fable'))
  assert.equal(await claude.generate({provider:'claude',model:'fable',prompt}),'ok')
})

function mockModels(t, models) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/tags')
    assert.equal(options.redirect, 'error')
    return Response.json({ models })
  })
}

test('discovery hides missing CLIs, remote aliases and non-chat models', async t => {
  mockModels(t, [
    local, { ...local, name: 'other:cloud' }, { ...local, name: 'remote', remote_host: 'example' },
    { ...local, name: 'alias', remote_model: 'llm' }, { ...local, name: 'empty', size: 0 },
    { ...local, name: 'encoder', capabilities: ['embedding'] }
  ])
  const { discover } = createProviders({ locate: id => id !== 'claude' })
  const [ollama, codex, claude] = await discover()
  assert.deepEqual(ollama.models, [local.name])
  assert.equal(codex.available, true)
  assert.equal(claude.available, false)
})

test('Ollama pins localhost, checks model again and never runs an uninstalled name', async t => {
  mockModels(t, [local])
  const run = t.mock.fn(async (file, args, options) => {
    assert.equal(file, 'ollama.exe')
    assert.equal(options.env.OLLAMA_HOST, 'http://127.0.0.1:11434')
    assert.equal(options.prompt, prompt)
    assert.deepEqual(args.slice(0, 2), ['run', local.name])
    assert.ok(args.includes('--think=false'))
    return '文字'
  })
  const { generate } = createProviders({ locate, run })
  const input = { provider: 'ollama', model: local.name, prompt }
  assert.equal(await generate(input), '文字')
  await assert.rejects(generate({ ...input, model: 'new:latest' }), /已安裝/)
  assert.equal(run.mock.callCount(), 1)
})

test('cloud invocations use restricted options, temporary cwd and separate stdin', async () => {
  const directories = new Set()
  const { generate } = createProviders({ locate, run: async (file, args, options) => {
    assert.equal(options.prompt, prompt)
    assert.ok(!args.includes(prompt))
    assert.ok(existsSync(options.cwd))
    directories.add(options.cwd)
    if (file === 'claude.exe') {
      assert.ok(args.includes('--strict-mcp-config'))
      assert.ok(args.includes('--restricted'))
      assert.equal(args[args.indexOf('--tools') + 1], '')
      assert.equal(args[args.indexOf('--model') + 1], 'sonnet')
    } else {
      assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only')
      assert.ok(args.includes('--ignore-user-config'))
      assert.ok(args.includes('shell_tool'))
      assert.equal(args.at(-1), '-')
      assert.ok(!args.includes('--model'))
    }
    return '完成'
  } })
  await generate({ provider: 'claude', model: 'sonnet', prompt })
  await generate({ provider: 'codex', prompt })
  assert.equal(directories.size, 2)
  for (const dir of directories) assert.ok(!existsSync(dir))
})

test('reject command overrides, invalid prompts and pre-cancelled requests before startup', async () => {
  const { generate } = createProviders({ locate: () => assert.fail('should not start') })
  await assert.rejects(generate({ provider: 'cmd', prompt }), /不支援/)
  await assert.rejects(generate({ provider: 'codex', model: '--cloud', prompt }), /格式/)
  await assert.rejects(generate({ provider: 'claude', prompt: ' ' }), /空白/)
  await assert.rejects(generate({ provider: 'ollama', prompt, signal: AbortSignal.abort() }),
    { name: 'AbortError' })
})

test('timeout aborts the invocation and cleans up its workspace', async () => {
  let cwd
  const { generate } = createProviders({ locate, timeoutMs: 20, run: (file, args, options) => {
    cwd = options.cwd
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 2000)
      options.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(options.signal.reason)
      })
    })
  } })
  await assert.rejects(generate({ provider: 'codex', prompt }), /逾時/)
  assert.ok(!existsSync(cwd))
})
