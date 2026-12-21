import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { stripVTControlCharacters, promisify } from 'node:util'

const localHost = 'http://127.0.0.1:11434'
const modelPattern = /^[a-z0-9][a-z0-9._:/+\[\]-]{0,127}$/i
const providers = [
  { id: 'ollama', name: 'Ollama', models: [] },
  { id: 'codex', name: 'Codex', models: [] },
  { id: 'claude', name: 'Claude Code', models: ['fable', 'opus', 'sonnet', 'haiku'] },
  { id: 'agy', name: 'Antigravity', models: [
    ...['gemini-4-neon','gemini-4-carbon','gemini-helium','gemini-4-hydrogen','claude-opus-5-5','claude-sonnet-5-5']
      .flatMap(name=>(['gemini-4-neon','gemini-helium','gemini-4-hydrogen'].includes(name)?
        ['high','xhigh','medium','low']:['high','medium','low']).map(e=>name+'-'+e)),
    'gemini-pro-orchestrator-neon','gemini-pro-orchestrator'
  ] }
]

async function agyModels(file) {
  const {stdout}=await promisify(execFile)(file,['models'],{windowsHide:true,timeout:15000,cwd:tmpdir()})
  const models=stripVTControlCharacters(stdout).split(/\r?\n/).filter(line=>line.includes('\t'))
    .map(line=>line.split('\t')[0].trim()).filter(name=>modelPattern.test(name))
  if(!models.length) throw new Error('無法取得模型')
  return models
}

function agyResponse(output) {
  for (const line of output.split(/\r?\n/).reverse()) {
    let frame
    try { frame=JSON.parse(line) } catch { continue }
    if(frame.event!=='result') continue
    if(frame.result?.status!=='ERROR' && frame.result?.response?.trim()) return frame.result.response.trim()
    break
  }
  throw new Error('Antigravity 未傳回有效結果，請確認登入、模型與額度。')
}

async function codexSuggestions() {
  try {
    const home = process.env.CODEX_HOME || join(homedir(), '.codex')
    const { models } = JSON.parse(await readFile(join(home, 'models_cache.json'), 'utf8'))
    return models.filter(m => m.visibility === 'list' && typeof m.slug === 'string' && modelPattern.test(m.slug))
      .map(m => m.slug)
  } catch { return [] }
}

function executable(id) {
  const windows = process.platform === 'win32'
  for (const dir of (process.env.PATH || '').split(delimiter).filter(isAbsolute)) {
    const paths = [join(dir, windows ? id + '.exe' : id)]
    // Use npm's native Codex binary directly, never a .cmd or PowerShell wrapper.
    if (windows && id === 'codex') {
      const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
      const vendor = join(dir, 'node_modules/@openai/codex/node_modules/@openai',
        'codex-win32-' + process.arch, 'vendor', arch + '-pc-windows-msvc')
      paths.push(join(vendor, 'bin/codex.exe'), join(vendor, 'codex/codex.exe'))
    }
    for (const candidate of paths) {
      try {
        if (statSync(candidate).isFile()) return candidate
      } catch { /* Skip missing or inaccessible PATH entries. */ }
    }
  }
}

async function installedModels(signal) {
  const timeout = AbortSignal.timeout(4000)
  try {
    const response = await fetch(localHost + '/api/tags', {
      redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (response.ok) {
      const { models } = await response.json()
      return models.filter(m => typeof m.name === 'string' && modelPattern.test(m.name) &&
        !/cloud/i.test(m.name) && !m.remote_model && !m.remote_host && m.size > 0 &&
        m.details?.format === 'gguf' && (!m.capabilities || m.capabilities.includes('completion')))
        .map(m => m.name)
    }
  } catch {
    signal?.throwIfAborted()
  }
  throw new Error('無法連線到本機 Ollama，請啟動 Ollama 後重試。')
}

function invoke(file, args, { cwd, env, signal, prompt }) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, {
      cwd, env, signal, windowsHide: true, shell: false, killSignal: 'SIGKILL',
      encoding: 'utf8', maxBuffer: 4 * 1024 * 1024
    }, (error, stdout, stderr) => {
      // CLI diagnostics may echo prompts, file paths or credentials.
      if (error) {
        const message = /not logged in|unauthorized|authentication|login required|401/i.test(stderr)
          ? '請先在終端機登入此 CLI。'
          : /rate limit|quota|429/i.test(stderr)
            ? '模型服務額度已用完或請求過於頻繁，請稍後再試。'
            : 'CLI 執行失敗，請檢查版本、登入狀態及模型名稱。'
        return reject(new Error(message))
      }
      const result = stripVTControlCharacters(stdout).trim()
      if (!result) return reject(new Error('CLI 沒有傳回文字，請確認模型支援文字對話。'))
      resolve(result)
    })
    // If startup fails, the stdin pipe can close before the execFile callback.
    child.stdin?.on('error', () => {})
    child.stdin?.end(prompt, 'utf8')
  })
}

function command(id, model, structured) {
  const selected = model ? ['--model', model] : []
  switch (id) {
    case 'agy':
      return ['--mode','plan','--sandbox','--disable-slash-commands',
        '--input-format','stream-json','--output-format','stream-json',...selected,'--print','']
    case 'ollama':
      return ['run', model, '--nowordwrap', '--hidethinking',
        ...(structured ? ['--format','json'] : []),
        ...(/^qwen3\.5:/i.test(model) ? ['--think=false'] : [])]
    case 'claude':
      return ['--print', '--safe-mode', '--restricted', '--strict-mcp-config', '--tools', '',
        '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
        '--no-session-persistence', '--output-format', 'text', ...selected]
    case 'codex':
      return ['--ask-for-approval', 'never', 'exec', '--sandbox', 'read-only',
        '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check',
        '--color', 'never', '-c', 'web_search="disabled"', '-c', 'project_doc_max_bytes=0',
        '--enable', 'skip_host_skill_discovery',
        ...['shell_tool', 'unified_exec', 'plugins', 'hooks', 'apps', 'memories',
          'multi_agent', 'view_image', 'image_generation'].flatMap(key => ['--disable', key]),
        ...selected, '-']
  }
}

// Dependency injection keeps the test suite offline, including on signed-in machines.
export function createProviders({ locate = executable, run = invoke, timeoutMs = 180_000 } = {}) {
  async function discover(refresh = false) {
    return Promise.all(providers.map(async item => {
      const missing = { ...item, available: false, detail: '找不到 ' + item.name + ' CLI。' }
      if (!locate(item.id)) return missing
      if (item.id === 'agy') {
        let models=item.models
        let detail='預設清單，按重新偵測可向 Antigravity 更新。使用雲端額度。'
        if(refresh) {
          try {
            models=await agyModels(locate('agy'))
            detail='已從 agy models 更新，使用雲端額度。'
          } catch { detail='更新失敗，顯示預設清單，請確認 agy 登入狀態。' }
        }
        return {...item,models,available:true,detail}
      }
      if (item.id !== 'ollama') {
        return { ...item, models: item.id === 'codex' ? await codexSuggestions() : item.models,
          available: true, detail: '已偵測到 CLI，需登入雲端服務，可能消耗額度。' }
      }
      try {
        const models = await installedModels()
        return { ...item, available: !!models.length, models,
          detail: models.length ? '本機推論' : '未找到可用的本機文字模型。' }
      } catch (error) {
        return { ...missing, detail: error.message }
      }
    }))
  }

  async function generate({ provider, model = '', prompt, signal, structured = false }) {
    signal?.throwIfAborted()
    if (!providers.some(item => item.id === provider)) throw new Error('不支援的 CLI。')
    if (typeof model !== 'string' || (model !== '' && !modelPattern.test(model))) {
      throw new Error('模型名稱格式不正確。')
    }
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('訊息不可空白。')
    const file = locate(provider)
    if (!file) throw new Error('找不到 ' + provider + ' CLI。')
    const env = { ...process.env }
    if (provider === 'ollama') {
      const models = await installedModels(signal)
      if (!models.includes(model)) throw new Error('請選擇已安裝的 Ollama 本機模型。')
      // The Qwen 3 template can emit untagged reasoning with --think=false.
      // Keep the native reasoning parser active and request a direct answer.
      if (/^qwen3:/i.test(model)) prompt += '\n/no_think'
      Object.assign(env, { OLLAMA_HOST: localHost, OLLAMA_NOHISTORY: '1', OLLAMA_NO_CLOUD: '1' })
    }
    const cwd = await mkdtemp(join(tmpdir(), 'agent-chat-'))
    const timeout = AbortSignal.timeout(timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      combined.throwIfAborted()
      const input=provider==='agy'?JSON.stringify({event:'user',message:{role:'user',content:prompt}})+'\n':prompt
      const output=await run(file, command(provider, model, structured), { cwd, env, signal: combined, prompt:input })
      return provider==='agy'?agyResponse(output):output
    } catch (error) {
      signal?.throwIfAborted()
      if (timeout.aborted) throw new Error('CLI 回應逾時，請縮短訊息或改用其他模型。')
      throw error
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
    }
  }
  return { discover, generate }
}

export const { discover, generate } = createProviders()
