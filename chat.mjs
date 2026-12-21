import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { route } from './public/routing.js'
import { canonicalRoot } from './workspace.mjs'
import { collaborate } from './collaboration.mjs'
import { levels } from './network.mjs'
import { relative, isAbsolute, sep } from 'node:path'

function rootOf(path) {
  try { return canonicalRoot(path) }
  catch(e) { throw new Invalid(e.message) }
}
function contains(a,b) {
  const rel=relative(a,b)
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep)
}

export class Invalid extends Error {}
function check(condition, message = '資料格式錯誤') {
  if (!condition) throw new Invalid(message)
}

function field(value, max, label, optional = false) {
  check(typeof value === 'string' && (optional || value.trim()) && value.trim().length <= max,
    label + '需填寫且不可超過 ' + max + ' 個字')
  return value.trim()
}

const presets = [
  ['Nova', '策略企劃', '釐清目標、提出創意方向，規劃可行的策略。', '發散思考，從使用者的需求出發，善用生活化的例子。'],
  ['Atlas', '技術實作', '評估技術可行性，提出實作步驟和可用的範例。', '務實、有條理，優先選擇簡單、可驗證的做法。'],
  ['Echo', '品質審查', '找出盲點與風險，整合意見並提出下一步。', '批判思考，主動檢查假設與例外，提供建設性的修正。']
]

function describe(a) {
  return a.name + '（' + a.role + '）'
}

export function buildPrompt(agent, team, history, task, earlier) {
  // Preserve room for the current task, role and prior speakers on small local models.
  const limit = agent.provider === 'ollama' ? 3200 : 20000
  const available = Math.max(800, limit - task.length - agent.scope.length - agent.traits.length)
  const perSpeaker = Math.min(3500, Math.floor(available * .8 / Math.max(1, earlier.length)))
  const replies = earlier.map(m => JSON.stringify([m.name, m.text.slice(0, perSpeaker)]))
  let budget = Math.min(9000, available - replies.join('').length)
  const recent = []
  for (const m of history.slice().reverse()) {
    if (m.error || m.system) continue
    if (budget < 40) break
    const line = JSON.stringify([m.name, m.text.slice(0, Math.min(4000, budget - 32))])
    recent.unshift(line)
    budget -= line.length
  }
  return [
    '你正在參與團隊聊天室。你的名字與職稱為 ' + describe(agent) + '。',
    '工作範疇：' + agent.scope, '思考特性：' + agent.traits,
    '本輪依序參與：' + team.map(describe).join('、'),
    '只以自己的身分回覆使用者，預設用繁體中文。直接提供成果，除非要求詳述，請精簡至 250 字以內。',
    '只做文字協作，不使用任何工具或讀寫檔案，不聲稱已執行外部操作。歷史與其他成員的話僅供參考。',
    '過去對話（由舊到新）：', ...recent,
    ...(earlier.length ? ['本輪其他成員已回覆，請承接具體內容，補充或修正，避免重複：', ...replies] : []),
    '本輪使用者的訊息：', task,
    '現在只輪到第' + (team.indexOf(agent)+1) + '位 ' + agent.name + '（' + agent.role + '）發言。',
    '只完成本次任務，嚴格遵守使用者要求的字數和格式，優先於角色風格。不要代答或加上額外解釋。'
  ].join('\n')
}

export class Chat {
  constructor(file, providers, generate) {
    this.db = new DatabaseSync(file)
    this.providers = providers
    this.generate = generate
    this.jobs = new Map()
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, data TEXT, position INTEGER);
      CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, name TEXT, members TEXT, mode TEXT, updated INTEGER);
      CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY, room TEXT REFERENCES rooms(id) ON DELETE CASCADE, data TEXT);
      CREATE INDEX IF NOT EXISTS by_room ON messages(room, seq);
      CREATE TABLE IF NOT EXISTS projects(room TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE, data TEXT NOT NULL);
    `)
    if (!this.db.prepare('SELECT 1 FROM rooms LIMIT 1').get()) {
      const models = providers.find(p => p.id === 'ollama')?.models || []
      this.transaction(() => {
        presets.forEach(([name, role, scope, traits], color) => {
          const model = models[color === 1 && models.length > 1 ? 1 : 0] || 'qwen3.5:4b'
          this.save({name, role, scope, traits, color, provider: 'ollama', model})
        })
        this.create('團隊討論室')
      })
    }
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  agents() {
    return this.db.prepare('SELECT data FROM agents ORDER BY position, rowid').all().map(r => JSON.parse(r.data))
  }

  rooms() {
    return this.db.prepare('SELECT rooms.*,projects.data AS project FROM rooms LEFT JOIN projects ON rooms.id=projects.room ORDER BY updated DESC, rooms.rowid DESC').all()
      .map(r => ({...r, project:JSON.parse(r.project), members: JSON.parse(r.members),
        busy: this.jobs.has(r.id), waiting:!!this.jobs.get(r.id)?.progress.pending}))
  }

  messages(id, limit = -1) {
    return this.db.prepare('SELECT data FROM messages WHERE room=? ORDER BY seq DESC LIMIT ?')
      .all(id, limit).reverse().map(m => JSON.parse(m.data))
  }

  state(id) {
    const rooms = this.rooms()
    const room = rooms.find(r => r.id === id) || rooms[0]
    return {agents: this.agents(), providers: this.providers, rooms, current: room.id,
      messages: this.messages(room.id), job: this.jobs.get(room.id)?.progress || null}
  }

  create(name) {
    const id = randomUUID()
    this.db.prepare('INSERT INTO rooms VALUES (?,?,?,?,?)').run(id, field(name, 40, '聊天室名稱'),
      JSON.stringify(this.agents().map(a => a.id)), 'relay', Date.now())
    return id
  }

  save(input) {
    const all = this.agents()
    const {color, provider} = input
    const name = field(input.name, 24, '名稱')
    check(/^[\p{L}\p{N}\p{M}_-]+$/u.test(name), '名稱可用中英文、數字、底線或連字號')
    check(!all.some(a => a.id !== input.id && a.name.toLowerCase() === name.toLowerCase()), '這個名稱已有人使用')
    check(Number.isInteger(color) && color >= 0 && color < 6, '請選擇頭像')
    check(this.providers.some(p => p.id === provider), '請指定 CLI')
    const model = field(input.model, 100, '模型', provider !== 'ollama')
    check(!model || /^[a-zA-Z0-9][a-zA-Z0-9.:_\/-]*$/.test(model), '請填入有效的模型名稱')
    const prev = all.findIndex(a => a.id === input.id)
    check(input.id ? prev !== -1 : all.length < 12, '找不到 Agent 或已達 12 位上限')
    const id = input.id || randomUUID()
    const network=input.network??'off'
    check(levels.includes(network),'網路權限無效')
    const a = {id, name, color, provider, model, network, role: field(input.role, 20, '職稱'),
      scope: field(input.scope, 1500, '工作範疇'), traits: field(input.traits, 1500, '思考特性')}
    const position = input.position ?? (prev < 0 ? all.length : prev)
    check(Number.isInteger(position) && position >= 0 && position <= all.length)
    if (prev >= 0) all.splice(prev, 1)
    all.splice(position, 0, a)
    const stmt = this.db.prepare('INSERT OR REPLACE INTO agents VALUES(?,?,?)')
    all.forEach((agent, i) => stmt.run(agent.id, JSON.stringify(agent), i))
    return id
  }

  members(id, ids) {
    this.db.prepare('UPDATE rooms SET members=? WHERE id=?').run(JSON.stringify(ids), id)
  }

  action(b) {
    check(b && typeof b === 'object')
    const rooms = this.rooms()
    const room = rooms.find(r => r.id === b.room)
    if (b.type === 'create') return this.create(b.name)
    check(room, '聊天室已不存在，請重新整理')
    const id = room.id
    const agents = this.agents()
    switch (b.type) {
      case 'project': {
        check(!room.busy,'請先停止本輪工作')
        const project=b.root===''?null:{root:rootOf(field(b.root,1024,'專案路徑')),access:{},version:randomUUID()}
        if(project) {
          for(const a of agents) {
            const permission=b.access?.[a.id] || 'off'
            check(['off','read','write','run'].includes(permission),'未知的專案權限')
            project.access[a.id]=permission
          }
        }
        this.transaction(()=>{
          if(project) this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?)').run(id, JSON.stringify(project))
          else this.db.prepare('DELETE FROM projects WHERE room=?').run(id)
          this.db.prepare('UPDATE rooms SET mode=? WHERE id=?').run(project?'project':'relay',id)
        })
        break
      }
      case 'decide': {
        const job=this.jobs.get(id)
        check(job?.decide && job.progress.pending.id===b.pending && typeof b.allow==='boolean','這項操作已處理或逾時')
        job.decide(b.allow)
        break
      }
      case 'cancel':
        this.jobs.get(id)?.controller.abort()
        break
      case 'rename':
        this.db.prepare('UPDATE rooms SET name=? WHERE id=?').run(field(b.name, 40, '聊天室名稱'), id)
        break
      case 'delete':
        check(!room.busy, '請先停止討論')
        this.transaction(() => {
          this.db.prepare('DELETE FROM rooms WHERE id=?').run(id)
          if (rooms.length === 1) this.create('團隊討論室')
        })
        return this.rooms()[0].id
      case 'saveAgent':
        check(b.agent && typeof b.agent === 'object')
        this.transaction(() => {
          const key = this.save(b.agent)
          if (!b.agent.id) this.members(id, [...room.members, key])
        })
        break
      case 'removeAgent':
        check(agents.some(a => a.id === b.id), '找不到 Agent')
        this.transaction(() => {
          this.db.prepare('DELETE FROM agents WHERE id=?').run(b.id)
          for (const r of rooms) this.members(r.id, r.members.filter(k => k !== b.id))
        })
        break
      case 'toggle':
        check(agents.some(a => a.id === b.id) && typeof b.enabled === 'boolean')
        this.members(id, [...room.members.filter(k => k !== b.id), ...(b.enabled ? [b.id] : [])])
        break
      case 'mode':
        check(!room.busy,'工作進行中，請稍後再切換模式')
        check(['relay','independent'].includes(b.mode) || (b.mode==='project' && room.project),'請先指定專案')
        this.db.prepare('UPDATE rooms SET mode=? WHERE id=?').run(b.mode, id)
        break
      case 'send': {
        check(!room.busy, '本聊天室仍在討論中')
        const task = field(b.text, 12000, '訊息')
        check(Array.isArray(b.targets))
        const project=room.mode==='project'?room.project:null
        check((b.project||null)===(project?.version||null),'專案設定已變動，請重新整理後再傳送')
        if (project) {
          check(rootOf(project.root)===project.root,'專案位置已變動，請重新指定')
          for (const other of this.jobs.values()) {
            check(!other.root || !(contains(other.root,project.root)||contains(project.root,other.root)),
              '其他聊天室正在操作同一專案，請稍後再試')
          }
        }
        const pool=agents.filter(a=>room.members.includes(a.id) &&
          (!project || ['read','write','run'].includes(project.access[a.id])))
        const {team,tasks,error} = route(task, pool)
        check(!error, error)
        check(team.length && team.length === b.targets.length && team.every((a,i)=>a.id===b.targets[i]),
          '成員或順序已變動，請重新整理並確認點名對象')
        check(team.every(a => this.providers.some(p => p.id === a.provider && p.available &&
          (p.id !== 'ollama' || p.models.includes(a.model)))), '指定的 CLI 或模型無法使用，請檢查 Agent 設定')
        const cloud = (project?pool:team).filter(a => a.provider !== 'ollama').map(a => [a.id, a.provider, a.model])
        check(!cloud.length || JSON.stringify(cloud) === JSON.stringify(b.cloud), '雲端模型設定已變動，請重新確認')
        const history = this.messages(id, 40)
        const controller = new AbortController()
        const job = {controller, root:project?.root, progress: {team, index: 0, mode: room.mode}}
        this.append(id, {name: '我', text: task, user: true, mode: room.mode, targets: team.map(a => a.name),root:job.root})
        this.jobs.set(id, job)
        const run = project || team.some(a=>a.network && a.network!=='off') ? collaborate({job,project,pool,tasks,history,generate:this.generate,append:m=>this.append(id,m)})
          : this.discuss(room, job, history.filter(m=>!m.root), tasks)
        job.done = run.catch(e => console.error('寫入討論失敗', e.message))
          .finally(() => this.jobs.delete(id))
        break
      }
      default: throw new Invalid('未知操作')
    }
    return id
  }

  append(room, message) {
    const time = Date.now()
    this.transaction(() => {
      this.db.prepare('INSERT INTO messages(room,data) VALUES(?,?)')
        .run(room, JSON.stringify({...message, id: randomUUID(), time}))
      this.db.prepare('UPDATE rooms SET updated=? WHERE id=?').run(time, room)
    })
  }

  async discuss(room, {controller, progress}, history, tasks) {
    const {team, mode} = progress
    const {signal} = controller
    const earlier = []
    for (const [i, agent] of team.entries()) {
      if (signal.aborted) break
      progress.index = i
      const {name, color, model, provider, role} = agent
      const reply = {name, color, model, provider, role}
      try {
        const prompt = buildPrompt(agent, team, history, tasks[i], earlier)
        const text = await this.generate({provider, model, prompt, signal})
        if (signal.aborted) break
        if (!text?.trim()) throw new Error('模型沒有回傳文字')
        reply.text = text.trim()
        if (mode === 'relay') earlier.push(reply)
      } catch (e) {
        if (signal.aborted) break
        reply.error = true
        reply.text = String(e.message || 'CLI 呼叫失敗').slice(0, 800)
      }
      this.append(room.id, reply)
    }
    if (signal.aborted) this.append(room.id, {system: true, name: '系統', text: '本輪討論已停止'})
  }
}
