import { icon, avatar, hero } from './art.js'
import { route } from './routing.js'
import { projectUI } from './project.js'

const $ = id => document.getElementById(id)
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const html = (id, markup) => { $(id).innerHTML = markup }
const on = (id, fn) => { $(id).onclick = fn }
const box = $('text'), modal = $('modal'), body = document.body
const modes = {
  project:['專案協作','folder','讀寫專案、執行指令、互相委派'],
  relay:['接力討論','relay','依序回覆，接續前面成員的意見'],
  independent:['獨立回答','split','各自回答，不看本輪其他人的意見']
}
const netLevels={off:'關閉',search:'搜尋',read:'搜尋與閱讀',browser:'瀏覽器操作'}
const ideas = [
  ['bulb','腦力激盪','請從不同角度提出三個創意方向，並推薦一個最值得嘗試的方案。主題是'],
  ['steps','拆解任務','請將以下目標拆成可執行的任務，列出分工、順序和驗收方式。目標是'],
  ['review','檢視方案','請協助檢視以下方案的盲點、潛在風險和改進方法。\n']
]
const projectIdeas=[
  ['search','了解專案','請列出專案根目錄並讀取說明文件，整理主要功能與啟動方式，這輪只讀取。'],
  ['steps','協作開發','請依成員專長委派具體任務，再整合並驗證成果。這次要實作的功能是'],
  ['terminal','執行測試','請先查看專案說明，找出正確的測試指令，執行測試並回報結果。']
]
const marks = {
  agy:'<path d="M2 18Q7 18 10 7Q12 1 14 7Q17 18 22 18" stroke="#407bf0" stroke-width="3"/><path d="M3 18Q7 18 9 12" stroke="#21b57d" stroke-width="3"/><path d="M15 11Q17 17 21 18" stroke="#f9903e" stroke-width="3"/>',
  ollama:'<path d="M6 13Q2 12 5 8L4 2Q8 1 9 6Q12 5 15 6Q16 1 20 2L19 8Q22 12 18 13Q21 21 12 21Q3 21 6 13ZM8 12h.2M16 12h.2M9 17a3 2 0 1 1 6 0a3 2 0 1 1-6 0M11 16h2"/>',
  codex:'<rect x="2" y="3" width="20" height="18" rx="6" fill="#3b89f3" stroke="none"/><path stroke="white" d="m7 9 3 3-3 3m5 0h5"/>',
  claude:Array.from({length:13},(_,i)=>'<path stroke="#dc734b" stroke-width="2.6" transform="rotate('+i*360/13+' 12 12)" d="M12 12V'+(i%3?2:4)+'"/>').join('')
}
const cfg = localStorage
const drafts = new Map()
let state, room, seq = 0, timer, toastTimer, sending = false
const eligible = a => room.mode!=='project' || ['read','write','run'].includes(room.project?.access[a.id])
const active = () => state.agents.filter(a => room.members.includes(a.id) && eligible(a))
const modelOf = a => a.model || '預設模型'
const provider = id => state.providers.find(p => p.id === id)
const option = (value, label, selected) => `<option value="${esc(value)}" ${selected===value?'selected':''}>${esc(label)}</option>`
const projectUIController=projectUI({$,esc,dialog,load,request,report,notify,option})
on('project',()=>projectUIController.settings(room,state.agents))

document.querySelectorAll('[data-i]').forEach(el => {
  el.insertAdjacentHTML('afterbegin',icon(el.dataset.i))
  if (el.title) el.setAttribute('aria-label',el.title)
})
function notify(text) {
  clearTimeout(toastTimer)
  $('toast').textContent = text
  $('toast').hidden = false
  toastTimer = setTimeout(()=> $('toast').hidden = true, 3400)
}
function report(e) {
  if (modal.open) $('problem').textContent = e.message
  else notify(e.message)
}
function closePopups() {
  document.querySelectorAll('.popup').forEach(el => el.hidden = true)
}
function togglePopup(id) {
  const open = $(id).hidden
  closePopups()
  $(id).hidden = !open
}
function closeRails() { body.classList.remove('showleft','showteam') }
on('menu',()=>body.classList.toggle(matchMedia('(max-width:760px)').matches?'showleft':'noleft'))
on('teamBtn',()=>{body.classList.remove('noright');if(matchMedia('(max-width:1100px)').matches) body.classList.add('showteam')})
on('closeTeam',()=>{closeRails();if(!matchMedia('(max-width:1100px)').matches) body.classList.add('noright')})
on('shade',closeRails)
on('options',()=>togglePopup('optionsList'))
document.addEventListener('click',e=>{
  if (!e.target.closest('#options,#mention,#mode,#text')) closePopups()
})
document.addEventListener('keydown',e=>{
  if (modal.open) return
  if (e.key==='Escape') { closePopups(); closeRails() }
  if (e.key==='/' && !e.target.matches('input,textarea,select') && !e.ctrlKey) {
    e.preventDefault()
    body.classList.remove('noleft')
    if(matchMedia('(max-width:760px)').matches) body.classList.add('showleft')
    $('search').focus()
  }
})

async function request(data, id=room?.id || cfg.room || '') {
  const response = await fetch(data?'/api/action':'/api/state?room='+encodeURIComponent(id), {
    method:data?'POST':'GET',headers:{'X-Relay':'1','Content-Type':'application/json'},
    body:data?JSON.stringify({...data,room:id}):undefined
  })
  const result = await response.json()
  if(!response.ok) throw new Error(result.error)
  return result
}
async function load(data, id) {
  const ticket = ++seq
  clearTimeout(timer)
  try {
    const next = await request(data,id)
    if (ticket !== seq) return
    const changed = next.current !== room?.id
    const end = $('feed').scrollHeight - $('feed').clientHeight - $('feed').scrollTop < 100
    if (changed && room) drafts.set(room.id,box.value)
    state = next
    room = state.rooms.find(r=>r.id===state.current)
    if (changed) {
      cfg.room = room.id
      box.value = drafts.get(room.id) || ''
      fit()
      closePopups()
    }
    draw(changed || end || data?.type==='send')
    if(state.rooms.some(r=>r.busy)) timer = setTimeout(poll, 900)
  } catch(e) {
    if (ticket===seq && (!data || state?.rooms.some(r=>r.busy))) timer = setTimeout(poll, 2800)
    if (e instanceof TypeError) {
      document.querySelector('.status').classList.add('off')
      document.querySelector('.status span').textContent='本機服務離線'
      throw new Error('無法連上本機服務，請重新啟動聊天室')
    }
    throw e
  }
}
function poll(){ load().catch(report) }
function action(type, params={}) {return load({type,...params}).catch(report)}
function rooms() {
  const q = $('search').value.trim().toLowerCase()
  html('rooms', state.rooms.filter(r=>r.name.toLowerCase().includes(q)).map(r=>`
    <button data-room="${r.id}" class="${r.id===room.id?'active':''}">
      ${icon(r.mode==='project'?'folder':'chat',17)}<span>${esc(r.name)}</span>${r.waiting?'<i class="waiting" title="有操作等待核准"></i>':r.busy?'<i></i>':''}
    </button>`).join('') || '<p class="sys">找不到聊天室</p>')
}
$('search').oninput = rooms
on('rooms', e=>{
  const btn = e.target.closest('[data-room]')
  if(btn && !sending){ closeRails(); load(null,btn.dataset.room).catch(report) }
})
function draw(scroll) {
  projectUIController.draw(room,state.job)
  document.querySelector('.status').classList.remove('off')
  document.querySelector('.status span').textContent='本機服務已連線'
  rooms()
  html('roomName','<span>'+esc(room.name)+'</span>'+icon('down',15))
  $('count').textContent=active().length
  $('count').title='本輪預設參與人數'
  html('members',state.agents.map(a=>{
    const checked=room.members.includes(a.id) && eligible(a)
    return `<div class="member">
      <button class="identity" data-agent="${a.id}" title="編輯 ${esc(a.name)} · ${esc(a.scope)}">${avatar(a.color)}
        <span><b>${esc(a.name)}<em>${esc(a.role)}</em></b><small>${eligible(a)?esc(provider(a.provider).name)+' · '+esc(modelOf(a)):'未授予專案權限'}</small>${a.network && a.network!=='off'?'<span class="web-tag">'+icon('globe',13)+netLevels[a.network]+'</span>':''}</span>
      </button>
      <button class="switch" role="switch" aria-checked="${checked}" data-toggle="${a.id}"
       aria-label="${esc(a.name)} 參與討論" title="${checked?'暫停參與':'加入討論'}"></button>
    </div>`
  }).join(''))
  html('providers',state.providers.map(p=>`<div class="provider ${p.available?'':'off'}" title="${esc(p.detail)}">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${marks[p.id]}</svg>
    ${esc(p.name)}<div class="spacer"></div><small><i></i>${p.available?(p.id==='ollama'?'本機可用':'已偵測'):'無法使用'}</small></div>`).join(''))
  const [name,symbol]=modes[room.mode]
  html('mode',icon(symbol,17)+name+icon('down',14))
  html('send',icon(state.job?'stop':'arrow',21))
  $('send').title=state.job?'停止討論':'傳送訊息'
  $('send').setAttribute('aria-label',$('send').title)
  $('export').disabled=!state.messages.length
  updateTip()
  const key = [room.id,room.mode,room.project?.version,state.messages.at(-1)?.id,state.job?.index,state.job?.worker?.calls,state.job?.pending?.id,active().length].join('/')
  if ($('log').dataset.key === key) return
  $('log').dataset.key=key
  const job=state.job, current=job?.worker || job?.team[job.index]
  const openLog=[...$('log').querySelectorAll('details[open]')].map(el=>el.id)
  const projectMode=room.mode==='project'
  const progress=job?.worker?(job.pending?' 等待核准':' 正在處理第 '+job.worker.step+' 步…'):' 正在回覆…'
  html('log',state.messages.length?state.messages.map(message).join('')+(current?`
    <article class="thinking">${avatar(current.color)}<i></i>${esc(current.name)}${progress}（${job.index+1} / ${job.team.length}）</article>`:''):`
    <div class="empty">${hero()}
      <h1>${projectMode?'今天想完成什麼工作？':'今天想和團隊討論什麼？'}</h1>
      <p>${active().length?(projectMode?active().length+' 位 Agent 可協作，寫檔與指令需經你核准。':'傳送訊息給 '+active().length+' 位 Agent，或用 @ 指定討論對象。'):'請先啟用成員並確認專案權限。'}</p>
      <div class="starters">${(projectMode?projectIdeas:ideas).map(([i,t],n)=>'<button data-idea="'+n+'">'+icon(i,17)+t+'</button>').join('')}</div>
    </div>`)
  for(const id of openLog) if($(id)) $(id).open=true
  if(scroll) $('feed').scrollTop=$('feed').scrollHeight
}
function updateTip() {
  let tip=cfg.enter==='ctrl'?'Ctrl + Enter 傳送　·　Enter 換行':'Enter 傳送　·　Shift + Enter 換行'
  if (state && box.value.includes('@')) {
    const {team,split,error}=route(box.value,active())
    tip=error || (split?'逐行分工':'傳送給')+' · '+team.map(a=>a.name).join(' → ')
  }
  if (state && box.value.length>2200 && active().some(a=>a.provider==='ollama')) tip='訊息較長，本機模型可能無法讀取全部內容。建議拆開傳送。'
  $('tip').textContent=tip
  document.documentElement.classList.toggle('dark',cfg.theme==='dark')
}
function format(text) {
  return text.split('```').map((s,i)=>i%2?'<pre>'+esc(s.trim())+'</pre>':
    esc(s).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/^#{1,4} (.*)$/gm,'<b>$1</b>')).join('')
}
function message(m) {
  if(m.activity)return projectUIController.activity(m)
  if(m.system) return '<p class="sys">'+esc(m.text)+'</p>'
  const time=new Date(m.time).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})
  const meta=m.user?m.targets.join('、')+' · '+modes[m.mode][0]:provider(m.provider).name+' · '+modelOf(m)
  const sources=(m.sources||[]).filter(s=>/^https:\/\//i.test(s.url))
  const link=(s,label)=>`<a href="${esc(s.url)}" rel="noopener noreferrer" target="_blank" title="${esc(s.title)}">${label}</a>`
  const content=format(m.text).replace(/\[(\d+)\]/g,(label,n)=>{
    const found=sources.find(s=>s.id===Number(n))
    return found?link(found,label):label
  })
  const refs=sources.length?`<details class="refs" id="refs-${m.id}"><summary>${icon('globe',15)} 查閱來源 · ${sources.length} ${icon('down',14)}</summary>
    ${sources.map(s=>`<div>${link(s,'['+s.id+'] '+esc(s.title))}<small>${esc(new URL(s.url).hostname)} · ${esc(s.kind)} · ${new Date(s.time).toLocaleString('zh-TW')}</small><p>${esc(s.excerpt)}</p></div>`).join('')}</details>`:''
  return `<article class="${m.user?'user':''}">${m.user?'':avatar(m.color)}
    <section><div class="byline"><strong>${esc(m.name)}</strong><span class="meta">${esc(meta)}</span>
      <small>${time}</small><button title="複製訊息" data-copy="${m.id}">${icon('copy',14)}</button></div>
      <div class="body ${m.error?'danger':''}">${content}</div>${refs}</section></article>`
}
on('log',e=>{
  const el=e.target.closest('button')
  if(!el)return
  if(el.dataset.idea) insert((room.mode==='project'?projectIdeas:ideas)[Number(el.dataset.idea)][2])
  if(el.dataset.copy) navigator.clipboard.writeText(state.messages.find(m=>m.id===el.dataset.copy).text)
    .then(()=>notify('已複製訊息')).catch(report)
})

function dialog(title, content, submit, handler, {extra='',destructive=false}={}) {
  if(modal.open) modal.close()
  modal.innerHTML=`<form>
    <h2 id="heading">${esc(title)}<button type="button" id="dismiss" class="square" aria-label="關閉">${icon('close')}</button></h2>
    ${content}<p id="problem" class="danger" role="alert"></p>
    <div class="actions">${extra}<div class="spacer"></div>
    <button type="button" id="back">取消</button>
    <button id="confirm" class="primary ${destructive?'destructive':''}">${submit}</button></div></form>`
  modal.setAttribute('aria-labelledby','heading')
  on('back',()=>modal.close())
  on('dismiss',()=>modal.close())
  modal.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    const button=$('confirm')
    button.disabled=true
    try {
      await handler(Object.fromEntries(new FormData(e.target)))
      if(button===$('confirm')) modal.close()
    } catch(err){report(err)}
    finally{button.disabled=false}
  }
  modal.showModal()
}
function roomDialog(create) {
  dialog(create?'新增聊天室':'重新命名',`<label>聊天室名稱<input name="name" required autofocus maxlength="40" value="${create?'':esc(room.name)}" placeholder="例如：產品企劃"></label>`,create?'建立':'儲存',
    async ({name})=>{ $('search').value=''; await load({type:create?'create':'rename',name});closeRails() })
}
on('new',()=>roomDialog(true))
on('rename',()=>roomDialog(false))
on('roomName',()=>roomDialog(false))
on('delete',()=>dialog('刪除聊天室',`<p>確定永久刪除「${esc(room.name)}」與全部訊息？團隊設定會保留。</p>`,'刪除',()=>load({type:'delete'}),{destructive:true}))
const releasePage='https://github.com/jiawei0601/relay-agent-chat/releases/latest'
async function checkUpdate(quiet=false){
  const button=$('updates'), label=button.querySelector('span')
  if(button.disabled)return
  button.disabled=true
  if(!quiet) label.textContent='檢查版本與環境中…'
  try {
    const result=await request({type:'checkUpdate'})
    const {available,checks,current,latest,id,size,installed}=result
    label.textContent=available?'有新版本 '+latest:'檢查更新'
    button.classList.toggle('available',available)
    cfg.lastCheck=String(Date.now())
    if(quiet)return
    const ready=available && !checks.some(c=>!c.pass&&!c.optional)
    const status=available?'可更新至 v'+latest+' · '+(size/1048576).toFixed(1)+' MiB':'已是最新版本'
    dialog('軟體更新',`
      <div class="release"><strong>${esc(status)}</strong><p>目前版本 v${esc(current)}　<a href="${releasePage}" target="_blank" rel="noopener noreferrer">GitHub 版本說明 ↗</a></p></div>
      <h3>安裝前環境檢查</h3>
      <div class="checks">${checks.map(c=>`<div class="${c.pass?'pass':c.optional?'warn':'fail'}"><span>${esc(c.label)}</span><b>${c.pass?'通過':c.optional?'選用功能未就緒':'未通過'}</b></div>`).join('')}</div>
      <label class="autoCheck"><input type="checkbox" id="autoCheck" ${cfg.autoCheck==='yes'?'checked':''}>啟動時自動向 GitHub 檢查更新（每天一次）</label>
      <p id="updateNote">${!installed?'目前從原始碼啟動，請透過 Git 更新，或從 GitHub 下載安裝版。':ready?'將驗證下載、備份聊天資料與 Agent 設定，再停止服務並重新啟動。未傳送的草稿不會保留。':available?'請先處理未通過的必要項目，再按檢查更新。':'只會提示新版本，安裝由你決定。'}</p>`,
      ready?'下載並安裝更新':'完成',async()=>{
        if(!ready)return
        const prevent=e=>e.preventDefault()
        modal.addEventListener('cancel',prevent)
        $('dismiss').disabled=$('back').disabled=true
        const note=$('updateNote')
        try{
          note.textContent='正在重新檢查環境、下載、驗證 SHA-256 並備份資料，請勿關閉…'
          const result=await request({type:'installUpdate',id})
          note.textContent='正在安裝，請稍候。服務重啟後將自動重新整理。'
          for(let i=0;i<180;i++){
            await new Promise(resolve=>setTimeout(resolve,2500))
            const health=await fetch('/health',{cache:'no-store',signal:AbortSignal.timeout(2000)}).then(r=>r.json()).catch(()=>null)
            if(health?.release===result.version){location.reload();return}
            if(i>5 && health?.release===current)throw new Error('仍為原版本，請查看安裝提示並重新檢查。')
          }
          throw new Error('未能確認重啟，請從開始功能表開啟 Relay。')
        }catch(e){note.textContent='請確認安裝狀態。';throw e}
        finally{
          modal.removeEventListener('cancel',prevent)
          $('dismiss').disabled=$('back').disabled=false
        }
      })
    $('back').hidden=!ready
    $('autoCheck').onchange=e=>{cfg.autoCheck=e.target.checked?'yes':'no'}
  }catch(e){
    label.textContent='檢查更新'
    if(!quiet)report(e)
  }finally{button.disabled=false}
}
on('updates',()=>checkUpdate())
if(cfg.autoCheck==='yes' && Date.now()-Number(cfg.lastCheck||0)>86400000)checkUpdate(true)
on('prefs',()=>{
  dialog('偏好設定',`<label>外觀<select name="theme">${option('light','淺色',cfg.theme)+option('dark','深色',cfg.theme)}</select></label>
  <label>傳送快捷鍵<select name="enter">${option('enter','Enter',cfg.enter)+option('ctrl','Ctrl + Enter',cfg.enter)}</select></label>
  <p>偏好設定儲存在這個瀏覽器。聊天與 Agent 設定儲存在本機 SQLite。選用雲端 CLI 時，送出前會請你確認。</p>`,'儲存',({theme,enter})=>{cfg.theme=theme;cfg.enter=enter;updateTip();closeRails()},
    {extra:'<button type="button" id="shutdown" class="danger">停止本機服務</button>'})
  on('shutdown',()=>dialog('停止本機服務','<p>所有分頁都會中斷連線。聊天紀錄會保留，執行「啟動聊天室.cmd」即可重新開啟。</p>','停止服務',async()=>{
    await request({type:'shutdown'})
    clearTimeout(timer)
    closeRails()
    document.querySelector('.status').classList.add('off')
    document.querySelector('.status span').textContent='本機服務已停止'
    notify('本機服務已停止，可以關閉分頁。')
  },{destructive:true}))
})
on('refresh',async()=>{
  $('refresh').disabled=true
  try{await load({type:'refresh'});notify('已更新 CLI 狀態')}
  catch(e){report(e)}
  finally{$('refresh').disabled=false}
})
on('members',e=>{
  const btn=e.target.closest('button')
  if(!btn)return
  if(btn.dataset.agent) edit(state.agents.find(a=>a.id===btn.dataset.agent))
  else if (!eligible({id:btn.dataset.toggle})) projectUIController.settings(room,state.agents)
  else action('toggle',{id:btn.dataset.toggle,enabled:btn.getAttribute('aria-checked')!=='true'})
})
on('add',()=>edit())
function edit(a={}) {
  let color=a.color??state.agents.length%6
  const order=state.agents.filter(x=>x.id!==a.id)
  const pos=a.id?state.agents.findIndex(x=>x.id===a.id):order.length
  dialog(a.id?'編輯 Agent':'新增 Agent',`
    <div class="colors">${Array.from({length:6},(_,i)=>`<button type="button" aria-label="頭像 ${i+1}" data-color="${i}" class="${color===i?'selected':''}">${avatar(i)}</button>`).join('')}</div>
    <div class="pair"><label>名稱<input autofocus required name="name" maxlength="24" placeholder="例如：Milo" value="${esc(a.name||'')}"></label>
    <label>職稱<input required maxlength="20" name="role" placeholder="例如：產品經理" value="${esc(a.role||'')}"></label></div>
    <label>工作範疇<textarea rows="2" required maxlength="1500" name="scope" placeholder="負責哪些工作？需要交付哪些成果？">${esc(a.scope||'')}</textarea></label>
    <label>思考特性<textarea rows="2" required maxlength="1500" name="traits" placeholder="例如：重視數據，主動質疑假設，條列重點。">${esc(a.traits||'')}</textarea></label>
    <div class="pair"><label>模型 CLI<select id="provider" name="provider">${state.providers.map(p=>option(p.id,p.name+(p.available?'':'（無法使用）'),a.provider)).join('')}</select></label>
    <label>調用模型<span id="modelBox"></span></label></div>
    <small id="detail"></small>
    <div class="pair"><label>網路權限<select name="network" id="network">${Object.entries(netLevels).map(([k,v])=>option(k,v,a.network||'off')).join('')}</select></label>
    <label>發言順序<select name="position">${[0,...order.map((_,i)=>i+1)].map(i=>option(i,i===0?'第一位':'第 '+(i+1)+' 位 · 在 '+order[i-1].name+' 之後',pos)).join('')}</select></label></div>
    <small id="netHint"></small>
    <small>設定套用至所有聊天室，下一輪生效。網路權限僅管理 Relay 網路工具，不限制模型服務或已核准的 PowerShell。</small>`,
    a.id?'儲存變更':'新增 Agent',async data=>{
      await load({type:'saveAgent',agent:{...data,id:a.id,color,position:Number(data.position)}})
      notify(a.id?'Agent 已更新':'已加入本聊天室')
    },{extra:a.id?'<button id="remove" class="danger" type="button">'+icon('trash',16)+'刪除</button>':''})
  document.querySelectorAll('[data-color]').forEach(btn=>btn.onclick=()=>{
    color=Number(btn.dataset.color)
    document.querySelector('.colors .selected').classList.remove('selected')
    btn.classList.add('selected')
  })
  const setModel=()=>{
    const p=provider($('provider').value)
    const model=p.id===a.provider?a.model:''
    const custom=model && !p.models.includes(model)
    const local=p.id==='ollama'
    const choices=p.models.map(m=>option(m,p.id==='claude'?m[0].toUpperCase()+m.slice(1):m,model)).join('')
    html('modelBox',local?`<select name="model" required>${choices || '<option value="">無可用模型</option>'}</select>`:
      `<select id="modelChoice" name="model">${option('','CLI 預設',model)}${choices}${option('custom','自訂模型 ID',custom?'custom':'')}</select>
       <input id="customModel" maxlength="100" placeholder="輸入完整模型名稱" value="${esc(custom?model:'')}" required>`)
    if(!local){
      const select=$('modelChoice'), input=$('customModel')
      select.onchange=()=>{
        const show=select.value==='custom'
        input.hidden=input.disabled=!show
        input.name=show?'model':''
        select.name=show?'':'model'
      }
      select.onchange()
    }
    $('detail').textContent=p.detail
  }
  $('provider').onchange=setModel
  setModel()
  $('network').onchange=()=>{
    $('netHint').textContent=({off:'不使用搜尋或網頁工具。',search:'自主向 Bing 或維基百科查詢，引用搜尋摘要。',read:'可搜尋並讀取公開 HTTPS 網頁，自動記錄來源。',browser:'可搜尋、讀取、點擊、捲動和返回。使用獨立 Chrome，不沿用你的登入。'})[$('network').value]+($('network').value==='off'?'':' 查詢與網址會送往外部服務，請勿包含機密。')
  }
  $('network').onchange()
  if(a.id)on('remove',()=>dialog('刪除 Agent','<p>確定從所有聊天室移除 '+esc(a.name)+'？歷史發言會保留。</p>','刪除',()=>load({type:'removeAgent',id:a.id}),{destructive:true}))
}
function fit() {
  box.style.height='auto'
  box.style.height=box.scrollHeight+'px'
  if (room) updateTip()
}
function insert(value,start=box.selectionStart,end=box.selectionEnd) {
  if(box.value.length+value.length-(end-start)>12000) return notify('訊息最多 12,000 字')
  box.setRangeText(value,start,end,'end')
  fit()
  box.focus()
}
function mentions() {
  const team=active()
  html('mentions',team.map(a=>`<button data-id="${a.id}">${avatar(a.color)}${esc(a.name)} <small>${esc(a.role)}</small></button>`).join('') + '<p class="sys">每行用 @ 開頭，可分別指派任務</p>')
  togglePopup('mentions')
}
on('mention',mentions)
on('mentions',e=>{
  const btn=e.target.closest('button')
  if(!btn)return
  const a=state.agents.find(x=>x.id===btn.dataset.id)
  const before=box.value.slice(0,box.selectionStart)
  const at=before.endsWith('@')
  insert((!at&&before&&!/\s$/.test(before)?' ':'')+'@'+a.name+' ',box.selectionStart-(at?1:0))
})
on('mode',()=>{
  html('modes',Object.entries(modes).map(([key,[name,sym,desc]])=>`<button data-mode="${key}">${icon(sym)}<span>${name}<small>${desc}</small></span>${room.mode===key?icon('check',15):''}</button>`).join(''))
  togglePopup('modes')
})
on('modes',e=>{
  const btn=e.target.closest('button')
  if(btn?.dataset.mode==='project' && !room.project) projectUIController.settings(room,state.agents)
  else if(btn)action('mode',{mode:btn.dataset.mode})
})
box.oninput=()=>{
  fit()
  if (box.value.slice(0,box.selectionStart).endsWith('@')) {closePopups(); mentions()}
  else closePopups()
}
box.onkeydown=e=>{
  if(e.key==='Enter' && !e.shiftKey && !e.isComposing && !e.repeat && (cfg.enter!=='ctrl' || e.ctrlKey || e.metaKey)){
    e.preventDefault()
    if(!state.job) send()
  }
}
on('attach',()=>$('file').click())
$('file').onchange=async()=>{
  const file=$('file').files[0]
  $('file').value=''
  if(!file)return
  if(file.size>48000)return notify('請選擇 12,000 字以內的文字檔')
  try {
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    if(text.includes('\0'))throw new Error()
    insert('\n【'+file.name+'】\n'+text+'\n')
  } catch {notify('只支援 UTF-8 純文字檔')}
}
on('export',()=>{
  const link=document.createElement('a')
  const content='# '+room.name+'\n\n'+state.messages.map(m=>'## '+m.name+(m.provider?' · '+provider(m.provider).name+' · '+modelOf(m):'')+
    ' · '+new Date(m.time).toLocaleString('zh-TW')+'\n\n'+m.text+(m.detail?'\n\n'+m.detail:'')+
    (m.sources||[]).map(s=>'\n\n['+s.id+'] '+s.title+' · '+s.kind+' · '+new Date(s.time).toLocaleString('zh-TW')+'\n'+s.url).join('')).join('\n\n')
  link.href=URL.createObjectURL(new Blob([content],{type:'text/markdown;charset=utf-8'}))
  link.download=room.name.replace(/[\\/:*?"<>|]/g,'-')+'.md'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),2000)
})
function send() {
  closePopups()
  if(sending || state.job)return
  const text=box.value.trim()
  if(!text)return box.focus()
  const {team,error}=route(text,active())
  if(error)return notify(error)
  if(!team.length)return notify('請先新增或啟用 Agent')
  if(team.some(a=>!provider(a.provider).available || (a.provider==='ollama' && !provider(a.provider).models.includes(a.model))))
    return notify('請先安裝並啟動 Ollama、下載文字模型，或點成員改用已登入的 CLI。設定後請重新偵測。')
  const project=room.mode==='project'?room.project:null
  const remote=(project?active():team).filter(a=>a.provider!=='ollama')
  const submit=async()=>{
    sending=true
    box.readOnly=true
    try {
      await load({type:'send',text,project:project?.version,targets:team.map(a=>a.id),cloud:remote.map(a=>[a.id,a.provider,a.model])})
      box.value=''
      fit()
    } finally {sending=false;box.readOnly=false}
  }
  if(remote.length)dialog('確認傳送至雲端',`<p>${remote.map(a=>esc(a.name+' · '+provider(a.provider).name+' · '+modelOf(a))).join('<br>')}<br><br>${project?'本輪包含可能受委派的雲端成員，可能多次呼叫 CLI。它們可接收任務、近期討論、專案檔案內容、同事回報及指令輸出。請確認這個專案可交給以上服務。':'以上 CLI 會收到角色設定、近期對話、本次訊息及其中的檔案文字。接力討論也會包含前面成員的回覆。'}可能消耗訂閱額度或產生費用。</p>`,'確認傳送',submit)
  else submit().catch(report)
}
on('send',()=>state.job?action('cancel'):send())
updateTip()
poll()
