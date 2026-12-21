const $=id=>document.getElementById(id)
const names='mugi sora yuzu nagi haru kiri rune void kiku'.split(' ')
const sessions=[]
const roster=Object.keys(themes)
const labels=Object.fromEntries(names.map(n=>[n,n]))
function assign(name,id){
  const owner=names.find(n=>labels[n]===id)
  labels[owner]=labels[name]
  labels[name]=id
}
function unused(){
  return roster.filter(id=>!sessions.some(a=>labels[a.name]===id))
}
function restore(){
  let saved
  try{saved=JSON.parse(localStorage.workspace)}catch{}
  if(saved && names.every(n=>names.includes(saved.labels?.[n])) &&
      new Set(names.map(n=>saved.labels[n])).size===names.length &&
      Array.isArray(saved.order)&&saved.order.length&&saved.order.every(n=>names.includes(n))&&
      new Set(saved.order).size===saved.order.length){
    Object.assign(labels,saved.labels)
    return saved.order
  }
  if(!localStorage.count)return [undefined]
  return names.slice(0,Math.max(1,Number(localStorage.count)||1))
}
let revision=null, dirty=false, syncing=false, again=false
function save(){
  if(revision===null)return
  dirty=true
  check()
}
function applyWorkspace(state){
  const selected=active?.name||localStorage.tab
  if($('picker').open)$('picker').close()
  Object.assign(labels,state.labels)
  for(const s of [...sessions])if(!state.order.includes(s.name))removeTab(s)
  for(const name of state.order){
    const s=sessions.find(a=>a.name===name)
    if(s)paint(s)
    else add(name)
  }
  sessions.sort((a,b)=>state.order.indexOf(a.name)-state.order.indexOf(b.name))
  for(const s of sessions)$('tabs').append(s.button)
  select(sessions.find(s=>s.name===selected)||sessions[0])
  $('plus').disabled=!unused().length
  revision=state.revision
}
async function check(){
  if(syncing){again=true;return}
  syncing=true
  let writing=false
  try{
    writing=dirty
    const opts={cache:'no-store',signal:AbortSignal.timeout(8000)}
    if(writing){
      opts.method='PUT'
      opts.headers={'Content-Type':'application/json'}
      opts.body=JSON.stringify({revision,labels,order:sessions.map(s=>s.name)})
      opts.keepalive=true
      dirty=false
    }
    const r=await fetch('/workspace',opts)
    if(r.status===401){
      dirty=dirty||writing
      if(!$('login').open)$('login').showModal()
      return
    }
    if(!r.ok&&r.status!==409)throw Error('HTTP '+r.status)
    const state=await r.json()
    if(!writing&&$('notice').textContent.endsWith('再試行中'))$('notice').textContent=''
    if(r.status===409){
      dirty=false
      applyWorkspace(state)
      $('notice').textContent='他の端末の変更を反映しました。もう一度操作してください。'
    }else if(writing){
      revision=state.revision
      $('notice').textContent=''
    }else if(!dirty&&revision!==state.revision){
      if(revision===null&&(!state.revision||(state.provisional&&(localStorage.workspace||localStorage.count)))){
        const selected=localStorage.tab
        for(const id of restore())add(id)
        select(sessions.find(a=>a.name===selected)||sessions[0])
        revision=state.revision
        save()
      }else applyWorkspace(state)
    }
    sessions.filter(a=>a.ws?.readyState>=2).forEach(connect)
  }catch(error){
    dirty=dirty||writing
    console.error(error)
    $('notice').textContent=dirty?'タブの保存を再試行中':'タブの同期を再試行中'
  }finally{
    syncing=false
    if(again){again=false;check()}
    else if(updateDue)checkFrontendUpdate()
  }
}
setInterval(()=>{if(!document.hidden&&!$('login').open)check()},2000)
function paint(s){
  const id=labels[s.name], {ui,xterm}=(themes[id]||themes.mugi).theme
  s.ui=ui
  s.t.options.theme=xterm
  s.el.style.background=xterm.background
  const title=themes[id]?.name||'Void'
  s.label.textContent=title
  s.face.title=title+' · tmux: '+s.name
  s.close.title=title+' を閉じる'
  s.button.style.cssText='--bg:'+ui.tabBackground+';--selected:'+ui.activeTabBackground+';--muted:'+ui.mutedText+';--text:'+ui.tabText+';--accent:'+ui.activeTabBorder+';--hover:'+ui.tabHoverBackground
  sprite(s.face,id,s.waiting)
}
function sprite(node,id,waiting){
  const still=id==='haru'&&!waiting
  const file=id+(waiting?'-wait':still?'':'-idle')
  node.innerHTML='<i aria-hidden="true" class="character-icon sprite-icon '+(still?'':waiting?'sprite-needs_you':'sprite-not_now')+'" style="--sprite-url:url(/'+file+'.png)"></i>'
}
function attention(s){
  clearTimeout(s.timer)
  const delay=s.lastOutput+5000-Date.now()
  const waiting=!!s.lastOutput&&s!==active&&delay<=0
  if(waiting!==s.waiting){
    s.waiting=waiting
    sprite(s.face,labels[s.name],waiting)
  }
  if(s!==active&&delay>0)s.timer=setTimeout(()=>attention(s),delay)
}
function flash(s){
  document.querySelector('.tab-switch-overlay')?.remove()
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
  const layer=document.createElement('div')
  layer.className='tab-switch-overlay'
  layer.innerHTML='<img class="character-still-icon" alt="" src="/'+labels[s.name]+'.png">'
  layer.onanimationend=()=>layer.remove()
  $('screenArea').append(layer)
}
function modal(title,closing=false){
  const d=$('picker')
  d.className='character-picker'+(closing?' close-confirm':'')
  d.innerHTML='<div class="picker-header"><div class="picker-title">'+title+'</div><button class="picker-close" aria-label="閉じる">x</button></div>'
  d.querySelector('button').onclick=()=>d.close()
  d.onclick=e=>{
    const r=d.getBoundingClientRect()
    if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close()
  }
  return d
}
function choose(s){
  const d=modal('CHANGE CHARACTER')
  const list=document.createElement('div')
  list.className='picker-list';d.append(list)
  let index=Math.max(0,roster.indexOf(labels[s.name]))
  const rows=[]
  function highlight(i){
    index=(i+rows.length)%rows.length
    rows.forEach((b,k)=>{
      b.classList.toggle('picker-highlighted',k===index)
      b.firstChild.textContent=roster[k]===labels[s.name]?'>':k===index?'.':''
    })
    rows[index].scrollIntoView({block:'nearest'})
  }
  roster.forEach((id,i)=>{
    const b=document.createElement('button')
    b.disabled=sessions.some(a=>a!==s&&labels[a.name]===id)
    b.className='picker-row'+(b.disabled?' picker-disabled':'')
    b.innerHTML='<span class="picker-cursor"></span><span class="picker-number">'+(i+1)+'</span><i></i><span class="picker-name">'+themes[id].name+'</span><span class="picker-unavailable">'+(b.disabled?'USED':'')+'</span>'
    sprite(b.children[2],id,s.waiting)
    b.onmouseenter=()=>highlight(i)
    b.onclick=()=>{
      assign(s.name,id)
      d.close();paint(s);save();select(s);$('plus').disabled=!unused().length
    }
    list.append(b);rows.push(b)
  })
  d.onkeydown=e=>{
    if(e.key==='ArrowDown')highlight(index+1)
    else if(e.key==='ArrowUp')highlight(index-1)
    else if(e.key==='Enter')rows[index].click()
    else if(/^[1-9]$/.test(e.key))rows[Number(e.key)-1]?.click()
    else return
    e.preventDefault()
  }
  d.showModal();highlight(index)
}
function positionCloseDialog(d){
  const bounds=$('screenArea').getBoundingClientRect()
  d.style.setProperty('--close-x',bounds.left+bounds.width/2+'px')
  d.style.setProperty('--close-y',bounds.top+bounds.height/2+'px')
  d.style.setProperty('--close-max-width',Math.max(0,bounds.width-40)+'px')
  d.style.setProperty('--close-max-height',Math.max(0,bounds.height-40)+'px')
}
function requestClose(s){
  const d=modal('CLOSE TAB',true)
  d.insertAdjacentHTML('beforeend','<div class="close-confirm-body"><i></i><div class="close-confirm-copy"><div class="close-confirm-name">'+s.label.textContent+' · '+s.name+'</div><div class="close-confirm-message">全端末でこのタブを閉じ、シェルと実行中の処理を終了しますか？</div></div></div><div class="close-confirm-actions"><button class="close-confirm-action close-confirm-cancel picker-highlighted">CANCEL</button><button class="close-confirm-action close-confirm-danger">CLOSE</button></div>')
  const iconSlot=d.querySelector('i')
  sprite(iconSlot,labels[s.name],s.waiting)
  iconSlot.replaceWith(iconSlot.firstElementChild)
  d.querySelector('.close-confirm-cancel').onclick=()=>d.close()
  const ok=d.querySelector('.close-confirm-danger')
  ok.onclick=async()=>{
    if(ok.disabled)return
    if(syncing||dirty||revision===null){
      alert('同期が完了してからもう一度お試しください。')
      return
    }
    ok.disabled=true
    syncing=true
    try{
      const response=await fetch('/workspace',{
        method:'PUT',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision,close:s.name})
      })
      if(!response.ok&&response.status!==409)throw Error('HTTP '+response.status)
      applyWorkspace(await response.json())
      if(response.status===409)alert('別の端末でタブが変更されたため終了を中止しました。')
    }catch{
      alert('終了を確認できません。接続とタブの状態を確認してください。')
    }finally{
      ok.disabled=false
      syncing=false
      check()
    }
  }
  d.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();ok.click()}}
  positionCloseDialog(d)
  d.showModal()
}
function removeTab(s){
  const i=sessions.indexOf(s)
  sessions.splice(i,1)
  const ws=s.ws;s.ws=null;ws?.close()
  clearTimeout(s.timer);s.t.dispose();s.button.remove();s.el.remove()
  return i
}
function buildTab(s){
  const {button}=s
  button.className='tab'
  for(const key of ['face','label','close']){
    const b=s[key]=document.createElement('button')
    b.className=key;button.append(b)
  }
  s.close.textContent='x';s.close.onclick=()=>requestClose(s)
  function activate(){
    const editing=document.activeElement===active?.t.textarea
    select(s);reportFocus();flash(s)
    if(editing||matchMedia('(pointer:fine)').matches)s.t.focus()
  }
  s.face.onclick=()=>{if(active===s){flash(s);choose(s)}else activate()}
  const b=s.label
  for(const target of [s.face,b])target.onmousedown=e=>e.preventDefault()
  let start,drag=false
  b.onclick=()=>{if(!drag)activate()}
  b.onpointerdown=e=>{
    drag=false;start=e.clientX;b.setPointerCapture(e.pointerId)
  }
  b.onpointermove=e=>{
    if(!b.hasPointerCapture(e.pointerId)||(!drag&&Math.abs(e.clientX-start)<7))return
    drag=true;button.classList.add('drag')
    const nav=$('tabs'),bounds=nav.getBoundingClientRect()
    if(e.clientX>bounds.right-18)nav.scrollLeft+=12
    if(e.clientX<bounds.left+18)nav.scrollLeft-=12
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.tab')
    const i=sessions.indexOf(s),j=sessions.findIndex(a=>a.button===target)
    if(j<0||i===j)return
    sessions.splice(i,1);sessions.splice(j,0,s)
    nav.insertBefore(button,i<j?target.nextSibling:target)
    b.setPointerCapture(e.pointerId);save()
  }
  b.onpointerup=b.onpointercancel=()=>button.classList.remove('drag')
  paint(s)
}
let active
function fit(){
  if(!active)return
  active.fit.fit()
  if(active.ws?.readyState===1)active.ws.send(JSON.stringify({cols:active.t.cols,rows:active.t.rows}))
}
// FocusIn makes tmux use this client even if its PTY dimensions did not change.
function reportFocus(){
  if(!document.hidden && active?.ws?.readyState===1){
    active.ws.send(JSON.stringify({data:'\x1b[I'}))
  }
}
function showConnection(ws){
  const button=$('status')
  const state=ws?.readyState===1?'online':ws?.readyState===0?'connecting':'offline'
  button.dataset.connection=state
  button.disabled=state!=='offline'
  const label={online:'接続中',connecting:'接続しています',offline:'切断中。再接続する'}[state]
  button.setAttribute('aria-label',label)
  button.title=label
}
function select(s){
  const prev=active
  if(prev&&prev!==s)prev.shortcutPending=undefined
  active=s
  if(prev&&prev!==s&&sessions.includes(prev))attention(prev)
  attention(s)
  const ui=s.ui
  for(const [key,color] of Object.entries({app:ui.appBackground,panel:ui.tabBackground,ink:ui.tabText,focus:ui.focusRing}))
    document.body.style.setProperty('--'+key,color)
  const vars={'app-bg':'appBackground','panel-bg':'panelBackground','overlay-bg':'overlayBackground','overlay-text':'overlayText','overlay-border':'overlayBorder','overlay-disabled-text':'overlayDisabledText','tab-hover-bg':'tabHoverBackground','muted-text':'mutedText','focus-ring':'focusRing'}
  for(const [key,prop] of Object.entries(vars))document.body.style.setProperty('--poke-'+key,ui[prop])
  localStorage.tab=s.name
  for(const a of sessions){
    a.el.style.visibility=a===s?'visible':'hidden'
    a.button.classList.toggle('active',a===s)
  }
  showConnection(s.ws)
  const nav=$('tabs')
  const visible=nav.getBoundingClientRect()
  const tab=s.button.getBoundingClientRect()
  if(tab.left<visible.left)nav.scrollLeft+=tab.left-visible.left
  if(tab.right>visible.right)nav.scrollLeft+=tab.right-visible.right
  fit()
}
function connect(s){
  if(s.ws)s.ws.close()
  const ws=s.ws=new WebSocket('wss://'+location.host+'/term?tab='+s.name)
  ws.binaryType='arraybuffer'
  if(active===s)showConnection(ws)
  ws.onopen=()=>{
    if(s.ws!==ws)return
    s.t.reset()
    if(active===s)select(s)
    else ws.send(JSON.stringify({cols:s.t.cols,rows:s.t.rows}))
  }
  ws.onmessage=e=>{
    if(s.ws!==ws)return
    s.t.write(new Uint8Array(e.data))
    s.lastOutput=Date.now()
    attention(s)
  }
  ws.onclose=()=>{
    if(s.ws!==ws)return
    if(active===s)showConnection()
    if(!document.hidden)setTimeout(()=>{if(s.ws===ws&&!document.hidden)check()},2500)
  }
}
const compact=()=>Math.min(innerWidth,globalThis.innerHeight||innerWidth)<600
let fontSize=Math.max(10,Math.min(32,Number(localStorage.fontSize)||(compact()?12:18)))
function resizeFont(delta){
  fontSize=Math.min(32,Math.max(10,fontSize+delta))
  localStorage.fontSize=fontSize
  for(const s of sessions)s.t.options.fontSize=fontSize
  fit()
}
document.addEventListener('keydown',e=>{
  if(!active||!e.metaKey||e.ctrlKey||e.altKey||$('picker').open||$('login').open)return
  if(e.key.toLowerCase()==='c'&&active.t.hasSelection())navigator.clipboard.writeText(active.t.getSelection())
  else if(e.key==='+'||e.key==='='||e.code==='Semicolon')resizeFont(1)
  else if(e.key==='-')resizeFont(-1)
  else return
  e.preventDefault()
},true)
function enableWheelScroll(s){
  let remainder=0
  s.el.addEventListener('wheel',event=>{
    if(active!==s||s.ws?.readyState!==1||event.ctrlKey||event.metaKey||
      Math.abs(event.deltaY)<=Math.abs(event.deltaX))return
    event.preventDefault()
    event.stopPropagation()
    const delta=event.deltaMode===1?event.deltaY*24:
      event.deltaMode===2?event.deltaY*s.t.rows*24:event.deltaY
    if(Math.sign(remainder)!==Math.sign(delta))remainder=0
    remainder+=delta
    const steps=Math.min(12,Math.floor(Math.abs(remainder)/24))
    if(!steps)return
    const sequence=remainder<0?'\x1b[993~':'\x1b[994~'
    remainder=Math.sign(remainder)*(Math.abs(remainder)%24)
    s.ws.send(JSON.stringify({data:sequence.repeat(steps)}))
  },{capture:true,passive:false})
}
function cursorRowBounds(terminal){
  const screen=terminal.element.querySelector('.xterm-screen').getBoundingClientRect()
  const {baseY,cursorY,viewportY}=terminal.buffer.active
  const row=baseY+cursorY-viewportY
  if(row<0||row>=terminal.rows||!screen.height)return
  const height=screen.height/terminal.rows
  return {screen,height,offset:row*height}
}
function isCursorRow(terminal,finger){
  const bounds=cursorRowBounds(terminal)
  if(!bounds)return false
  const {screen,height,offset}=bounds
  const top=screen.top+offset
  return finger.clientX>=screen.left&&finger.clientX<screen.right&&
    finger.clientY>=top&&finger.clientY<top+height
}
// Local-only input diagnostics. Never display or store typed text.
function observeSpace(s){
  if(!globalThis.navigator?.maxTouchPoints)return
  const area=s.t.textarea
  const mark=document.createElement('span')
  mark.className='space-check'
  mark.style.cssText='position:fixed;right:4px;top:48px;z-index:9999;background:#18212e;color:#edc476;padding:4px;font:12px system-ui;pointer-events:none'
  const mode=navigator.standalone||matchMedia('(display-mode: standalone)').matches?'単独':'Web'
  const kind=value=>value===' '?'半角':value==='　'?'全角':value==='\u00a0'?'NBSP':'他'
  let steps=[]
  function show(step){
    if(document.activeElement!==area)return
    steps.push(step)
    mark.textContent='v32 '+mode+' '+steps.slice(-6).join(' → ')
  }
  area.addEventListener('focus',()=>{
    document.body.append(mark)
    steps=[]
    show('待機')
  })
  area.addEventListener('blur',()=>mark.remove())
  for(const type of ['keydown','beforeinput','input']){
    s.el.addEventListener(type,event=>{
      if(event.target!==area)return
      if(type==='keydown'){
        steps=[]
      }else if(type==='beforeinput'&&!steps.at(-1)?.startsWith('キー'))steps=[]
      show((type==='keydown'?'キー'+(event.keyCode===229?'229':'他'):type==='beforeinput'?'前':'後')+
        kind(event.key??event.data)+(event.isComposing?'変換中':''))
    },true)
  }
  return data=>show((s.ws?.readyState===1?'送信':'未接続')+kind(data))
}
// Japanese iOS keyboards emit U+3000 for a standalone space.
// Send a normal terminal space and preserve text from composition or paste.
function enableImeSpace(terminal){
  const textarea=terminal.textarea
  let imeKey=false
  let composing=false
  let pending
  textarea.addEventListener('keydown',event=>{
    imeKey=event.keyCode===229&&!event.isComposing&&!composing
    pending=undefined
  })
  textarea.addEventListener('keyup',()=>{imeKey=false})
  textarea.addEventListener('compositionstart',()=>{
    composing=true
    imeKey=false
    pending=undefined
  })
  textarea.addEventListener('compositionend',()=>{composing=false})
  textarea.addEventListener('blur',()=>{
    imeKey=false
    composing=false
    pending=undefined
  })
  textarea.addEventListener('beforeinput',event=>{
    const space=imeKey&&!composing&&!event.isComposing&&
      event.inputType==='insertText'&&(event.data===' '||event.data==='　')
    imeKey=false
    if(!space)return
    if(event.cancelable){
      event.preventDefault()
      terminal.input(' ',true)
    }else{
      pending={value:textarea.value,start:textarea.selectionStart,end:textarea.selectionEnd,data:event.data}
    }
  })
  // Capture before xterm reads the changed textarea, so its delayed IME handler
  // sees the original value and cannot send the same space twice.
  terminal.element.addEventListener('input',event=>{
    if(event.target!==textarea||!pending)return
    const previous=pending
    pending=undefined
    if(event.inputType!=='insertText'||event.isComposing||event.data!==previous.data)return
    event.stopImmediatePropagation()
    textarea.value=previous.value
    textarea.setSelectionRange(previous.start,previous.end)
    terminal.input(' ',true)
  },true)
}
function enableNativePaste(terminal){
  const textarea=terminal.textarea
  function positionInput(){
    const bounds=cursorRowBounds(terminal)
    textarea.classList.toggle('touch-paste-target',!!bounds)
    if(!bounds)return
    const {screen,height,offset}=bounds
    textarea.style.setProperty('--poke-input-top',offset+'px')
    textarea.style.setProperty('--poke-input-width',screen.width+'px')
    textarea.style.setProperty('--poke-input-height',height+'px')
  }
  terminal.onRender(positionInput)
  terminal.onCursorMove(positionInput)
  positionInput()
}
function enableTouchScroll(s){
  let gesture
  s.el.addEventListener('touchstart',event=>{
    const [finger]=event.touches
    gesture=event.touches.length===1 ? {x:finger.clientX,y:finger.clientY,scrolling:false,sent:false} : undefined
  },{passive:true})
  s.el.addEventListener('touchmove',event=>{
    if(!gesture||event.touches.length!==1||active!==s||s.ws?.readyState!==1){
      gesture=undefined
      return
    }
    const [finger]=event.touches
    const delta=finger.clientY-gesture.y
    if(!gesture.scrolling){
      const dx=Math.abs(finger.clientX-gesture.x)
      if(dx>=12&&dx>Math.abs(delta)){gesture=undefined;return}
      if(Math.abs(delta)<12)return
      gesture.scrolling=true
    }
    event.preventDefault()
    event.stopPropagation()
    const steps=Math.min(10,Math.floor(Math.abs(delta)/24))
    if(!steps)return
    gesture.y+=Math.sign(delta)*steps*24
    const start=delta>0?'\x1b[997~':'\x1b[998~'
    const more=delta>0?'\x1b[995~':'\x1b[996~'
    const data=gesture.sent ? more.repeat(steps) : start+more.repeat(steps-1)
    gesture.sent=true
    s.ws.send(JSON.stringify({data}))
  },{capture:true,passive:false})
  s.el.addEventListener('touchend',event=>{
    const tap=gesture
    gesture=undefined
    if(!tap||tap.scrolling||event.touches.length||active!==s||!s.t.textarea)return
    const [finger]=event.changedTouches
    if(Math.abs(finger.clientX-tap.x)>=12||Math.abs(finger.clientY-tap.y)>=12)return
    if(isCursorRow(s.t,finger)){
      s.t.focus()
    }else{
      // Cancel the synthetic mouse event that would focus xterm again.
      event.preventDefault()
      s.t.blur()
    }
  },{passive:false})
  s.el.addEventListener('touchcancel',()=>{gesture=undefined})
}
function add(name){
  if(!name){
    const pool=unused()
    if(!pool.length)return
    name=names.find(n=>!sessions.some(a=>a.name===n))
    if(!name)return
    assign(name,pool[Math.floor(Math.random()*pool.length)])
  }
  const el=document.createElement('section'),button=document.createElement('div')
  const t=new Terminal({allowProposedApi:true,fontSize,lineHeight:1.2,fontFamily:'Menlo, Monaco, Consolas, "Liberation Mono", monospace',theme:(themes[labels[name]]||themes.mugi).theme.xterm,cursorBlink:true})
  const fitAddon=new FitAddon.FitAddon()
  try{
    t.loadAddon(fitAddon)
    t.loadAddon(new WebLinksAddon.WebLinksAddon((_,url)=>window.open(url,'_blank','noopener,noreferrer')))
    t.loadAddon(new Unicode11Addon.Unicode11Addon())
    t.unicode.activeVersion='11'
    $('screenArea').append(el)
    t.open(el)
  }catch(error){
    el.remove()
    t.dispose()
    throw error
  }
  const s={name,t,el,button,fit:fitAddon}
  enableWheelScroll(s)
  if(globalThis.navigator?.maxTouchPoints>0){
    enableTouchScroll(s)
    enableNativePaste(t)
    const navigatorInfo=globalThis.navigator
    if(navigatorInfo.standalone===true||/iPhone|iPad|iPod/.test(navigatorInfo.userAgent)||
      (navigatorInfo.platform==='MacIntel'&&navigatorInfo.maxTouchPoints>1))enableImeSpace(t)
  }
  buildTab(s)
  $('tabs').append(button)
  sessions.push(s)
  const reportInput=observeSpace(s)
  t.onData(data=>{
    s.shortcutPending=undefined
    if(s.ws?.readyState===1)for(const part of data.match(/[\s\S]{1,4000}/gu)||[])s.ws.send(JSON.stringify({data:part}))
    reportInput?.(data)
  })
  select(s);connect(s)
  $('plus').disabled=!unused().length
}
// Let Codex finish interpreting the command text before submitting it.
function runShortcut(s,command){
  const ws=s.ws
  if(ws?.readyState!==1||s.shortcutPending)return
  s.t.input(command,true)
  const pending={}
  s.shortcutPending=pending
  setTimeout(()=>{
    if(s.shortcutPending!==pending)return
    s.shortcutPending=undefined
    if(active===s&&s.ws===ws&&ws.readyState===1)s.t.input('\r',true)
  },220)
}
const keys={Esc:'\x1b','^C':'\x03','Shift+←':'\x1b[1;2D','/status':'/status','/model':'/model','↑':'\x1b[A','↓':'\x1b[B','←':'\x1b[D','→':'\x1b[C',Enter:'\r','−':-1,'＋':1}
for(const [key,value] of Object.entries(keys)){
  const b=document.createElement('button');b.textContent=key
  b.onpointerdown=e=>e.preventDefault()
  b.onclick=()=>{
    if(!active)return
    if(typeof value==='number')resizeFont(value)
    else if(value.startsWith('/'))runShortcut(active,value)
    else active.t.input(value,true)
    if(globalThis.navigator?.maxTouchPoints>0)active.t.blur()
    else active.t.focus()
  }
  $('keys').append(b)
}
$('plus').onclick=()=>{if(revision!==null){add();save()}}
$('status').onclick=()=>active&&connect(active)
$('auth').onsubmit=async e=>{
  e.preventDefault()
  const r=await fetch('/login',{method:'POST',body:$('pw').value})
  if(!r.ok){$('error').textContent='パスワードを確認してください';return}
  $('pw').value='';$('login').close();check()
}
let layoutFrame
function layout(){
  if(layoutFrame!==undefined)return
  layoutFrame=requestAnimationFrame(()=>{
    layoutFrame=undefined
    const viewport=globalThis.visualViewport
    const height=viewport?.height||window.innerHeight
    const editing=document.activeElement?.matches('input,textarea')
    const keyboardVisible=viewport&&editing&&height<document.documentElement.clientHeight-1
    document.body.style.height=height+'px'
    document.body.style.top=(keyboardVisible ? viewport.offsetTop : 0)+'px'
    const picker=$('picker')
    if(picker.open&&picker.classList.contains('close-confirm'))positionCloseDialog(picker)
    fit()
  })
}
// A Home Screen web app can resume the previous document without navigating.
function frontendVersion(page){
  const script=page.querySelector?.('script[src^="/app.js"]')?.getAttribute('src')
  const style=page.querySelector?.('link[href^="/tabs.css"]')?.getAttribute('href')
  return script&&style ? script+'|'+style : null
}
const loadedFrontend=frontendVersion(document)
let checkingFrontend=false,updateDue=false
const build=$('build')
if(build)build.textContent+='/J32'
async function checkFrontendUpdate(){
  if(!loadedFrontend||checkingFrontend)return
  updateDue=true
  if(document.hidden||dirty||syncing||
    $('picker').open||$('login').open||document.activeElement===active?.t.textarea)return
  updateDue=false
  checkingFrontend=true
  try{
    // A unique URL also avoids relying on the standalone WebKit cache.
    const response=await fetch('/?frontend-check='+Date.now(),{
      cache:'no-store',signal:AbortSignal.timeout(8000)
    })
    if(!response.ok)return
    const latest=frontendVersion(new DOMParser().parseFromString(await response.text(),'text/html'))
    if(!latest||latest===loadedFrontend)return
    updateDue=true
    if(dirty||syncing||document.hidden||
      $('picker').open||$('login').open||document.activeElement===active?.t.textarea)return
    updateDue=false
    location.replace('/?frontend='+encodeURIComponent(latest))
  }catch{
    // Offline clients will retry on foreground/back on the next interval.
  }finally{
    checkingFrontend=false
  }
}
if(globalThis.visualViewport)visualViewport.onresize=visualViewport.onscroll=layout
globalThis.addEventListener?.('pageshow',()=>{layout();checkFrontendUpdate()})
globalThis.addEventListener?.('resize',layout)
document.addEventListener('focusin',layout)
document.addEventListener('focusout',layout)
globalThis.onfocus=reportFocus
document.addEventListener('pointerdown',event=>{
  if(active?.el.contains(event.target))reportFocus()
})
document.addEventListener('click',event=>{
  if(!globalThis.navigator?.maxTouchPoints||document.activeElement!==active?.t.textarea)return
  if(event.target.closest('#screenArea'))return
  active.t.textarea.blur()
})
document.onvisibilitychange=()=>{if(!document.hidden){layout();checkFrontendUpdate();check();reportFocus()}}
setInterval(checkFrontendUpdate,30000)
layout();checkFrontendUpdate();check()
