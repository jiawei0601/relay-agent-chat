import { avatar, icon } from './art.js'

const accessLabels = {off:'不參與',read:'唯讀',write:'讀寫',run:'讀寫及指令'}
export function projectUI({$,esc,dialog,load,request,report,notify,option}) {
  function settings(room,agents) {
    if(room.busy) return notify('請先等候工作結束，或按停止')
    const saved=room.project
    dialog('專案資料夾',`
      <label>本機路徑
        <span class="folder-row">
          <input autofocus required id="root" maxlength="1024" name="root" placeholder="請選擇資料夾或貼上絕對路徑" value="${esc(saved?.root||'')}">
          <button type="button" id="browse">${icon('folder')} 瀏覽</button>
        </span>
      </label>
      <div class="project-roles">
        <h3>本聊天室的專案權限</h3>
        ${agents.map(a=>`<label>${avatar(a.color)}<span>${esc(a.name)}<small>${esc(a.role)}</small></span>
          <select name="${a.id}" aria-label="${esc(a.name)} 專案權限">${Object.entries(accessLabels).map(([id,label])=>
            option(id,label,saved?.access[a.id]??(saved?'off':'run'))).join('')}</select></label>`).join('')}
      </div>
      <p class="note">啟用的成員可以讀取專案、互相委派。每次寫入與執行都會先請你核准。PowerShell 使用你的 Windows 權限，可能存取專案外的資料或連網。</p>
      <p class="note">切換回接力討論或獨立回答，就會停用專案工具。</p>`,
      '啟用專案協作',async ({root,...access})=>{
        if(!agents.some(a=>room.members.includes(a.id)&&access[a.id]!=='off')) throw new Error('請至少啟用一位有權限的成員')
        await load({type:'project',root,access})
        notify('已啟用專案協作')
      },{extra:saved?'<button type="button" id="unlink" class="danger">解除連結</button>':''})
    if(saved) $('unlink').onclick=async()=>{
      try {await load({type:'project',root:''});$('modal').close();notify('已解除連結，專案檔案保留原狀')}
      catch(e){report(e)}
    }
    $('browse').onclick=async e=>{
      const button=e.currentTarget, input=$('root')
      button.disabled=true
      try {
        const result=await request({type:'chooseFolder'})
        if(result.path)input.value=result.path
      } catch(error){ report(error) }
      finally{button.disabled=false}
    }
  }
  function review(room,p) {
    const write=p.tool==='write'
    let difference=''
    if(write && p.before!==null) {
      const old=p.before.split('\n'), next=p.content.split('\n')
      let start=0,end=0
      while(start<old.length && old[start]===next[start]) start++
      while(end<Math.min(old.length,next.length)-start && old[old.length-end-1]===next[next.length-end-1]) end++
      const removed=old.slice(start,old.length-end)
      const added=next.slice(start,next.length-end)
      difference=removed.length+added.length?`<h3>變更範圍從第 ${start+1} 行開始</h3>
        <pre class="diff"><del>${esc(removed.map(s=>'- '+s+'\n').join(''))}</del><ins>${esc(added.map(s=>'+ '+s).join('\n'))}</ins></pre>`:'<p>內容相同</p>'
    }
    const content=write?`
      <b>${p.before===null?'新增':'覆寫'} · ${esc(p.path)}</b>
      ${difference}
      ${p.before!==null?'<details><summary>查看原始內容</summary><pre>'+esc(p.before)+'</pre></details>':''}
      <h3>預計寫入的完整內容</h3><pre>${esc(p.content)||'（空白檔案）'}</pre>`:`
      <h3>PowerShell 指令</h3><pre dir="ltr">${esc(p.command)}</pre>
      <p class="danger">會以目前 Windows 帳號直接執行，可能變更其他資料夾、讀取私密資訊或連網。請完整檢查指令與它呼叫的程式。</p>`
    const decide=allow=>load({type:'decide',pending:p.id,allow},room.id)
    dialog('確認'+(write?'寫入檔案':'執行指令'),`
      <section class="review">
        <p>${esc(p.name)} · ${esc(room.project.root)}</p>
        ${content}
        <small>只適用於這一次操作。拒絕或逾時後，這項任務會停止。</small>
      </section>`,'核准一次',()=>decide(true),
      {extra:'<button id="deny" type="button" class="danger">拒絕</button>'})
    $('deny').onclick=async()=>{
      try {await decide(false);$('modal').close()} catch(e){report(e)}
    }
    $('back').focus()
  }
  function draw(room,job) {
    const enabled=room.mode==='project'
    const root=room.project?.root
    const title=root?root.split(/[\\/]/).at(-1):'選擇專案'
    $('project').innerHTML=icon('folder',17)+'<span>'+esc(title)+'</span>'
    $('project').classList.toggle('linked',enabled)
    $('project').title=root?(enabled?'專案協作 · ':'僅文字 · ')+root:'專案資料夾與權限'
    $('mode').disabled=!!job
    $('text').placeholder=enabled?'描述專案工作，或用 @ 指派給成員…':'輸入訊息，或用 @ 指定 Agent…'
    const pending=job?.pending
    const banner=$('approval')
    banner.hidden=!pending
    if(!pending) { banner.dataset.id='';return }
    if(banner.dataset.id===pending.id) return
    banner.dataset.id=pending.id
    banner.innerHTML=`${icon('review',20)}<span>${esc(pending.name)} 正在等候${pending.tool==='write'?'寫入檔案':'執行指令'}的核准</span>
      <button id="inspect" class="primary">檢視操作</button>`
    $('inspect').onclick=()=>review(room,pending)
  }
  function activity(m) {
    const symbol={search:'search',web:'globe',click:'globe',scroll:'globe',back:'globe',read:'folder',write:'edit',run:'terminal',list:'folder',delegate:'relay',approval:'check',summary:'review'}[m.kind]
    const label=`${icon(symbol||'cube',16)}<b>${esc(m.name)}</b><span>${esc(m.text)}</span>`
    return m.detail?`<details id="log-${m.id}" class="activity ${m.error?'danger':''}"><summary>${label}${icon('down',14)}</summary><pre>${esc(m.detail)}</pre></details>`:
      `<div class="activity ${m.error?'danger':''}">${label}</div>`
  }
  return {settings, draw, activity}
}
