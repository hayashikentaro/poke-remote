const {chromium}=require('playwright-core'),assert=require('node:assert/strict')
;(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME})
try{
const page=await browser.newPage({viewport:{width:1024,height:768},hasTouch:true})
const errors=[]
page.on('pageerror',e=>{errors.push(e);console.log(e.message)})
await page.addInitScript(()=>{Object.defineProperty(navigator,'platform',{value:'Unknown'});Object.defineProperty(navigator,'standalone',{value:true});Object.defineProperty(navigator,'maxTouchPoints',{value:5});Math.random=()=>0;window.terminalInputs=[];window.WebSocket=class{readyState=1;send(message){const {data}=JSON.parse(message);if(data)terminalInputs.push(data)}close(){}}})
let state={revision:0},serverVersion='111111111111111111111111'
await page.route('**/workspace',r=>{
 if(r.request().method()==='PUT'){
   const update=r.request().postDataJSON()
   if(update.close){
     assert.equal(update.revision,state.revision)
     assert.ok(state.order.includes(update.close))
     update.order=state.order.filter(name=>name!==update.close)
     if(!update.order.length)update.order=[update.close]
     update.labels=state.labels
   }
   state={...update,revision:state.revision+1}
 }
 return r.fulfill({json:state,headers:{'X-Poke-Frontend':serverVersion}})
})
await page.route('https://poke.test/**', route => {
  const path = new URL(route.request().url()).pathname
  if (path === '/workspace') return route.fallback()
  if (path !== '/' && !/^\/[A-Za-z0-9_./-]+$/.test(path)) return route.abort()
  const file = require('path').join(__dirname, '../web', path === '/' ? 'index.html' : path)
  if(path==='/')return route.fulfill({contentType:'text/html',body:require('fs').readFileSync(file,'utf8').replace('content="frontend-version"', 'content="'+serverVersion+'"')})
  return require('fs').existsSync(file) ? route.fulfill({path:file}) : route.abort()
})
await page.goto('https://poke.test/')
page.setDefaultTimeout(15000)
assert.equal(await page.locator('meta[name="poke-frontend"]').getAttribute('content'),'111111111111111111111111')
await page.tap('#plus')
const status=page.locator('#status')
assert.equal(await status.getAttribute('data-connection'),'online')
assert.equal(await status.textContent(),'')
assert.equal(await status.evaluate(button=>getComputedStyle(button,'::after').animationDuration),'3.6s')
await page.evaluate(()=>{active.ws.readyState=0;select(active)})
assert.equal(await status.getAttribute('data-connection'),'connecting')
assert.equal(await status.evaluate(button=>getComputedStyle(button,'::after').animationName),'none')
// The two-second sync reconnects by itself. Hold it while checking the offline state.
await page.waitForFunction(()=>!syncing)
await page.evaluate(()=>{window.realCheck=check;check=()=>{};active.ws.readyState=3;active.ws.onclose()})
assert.equal(await status.getAttribute('data-connection'),'offline')
assert.equal(await status.evaluate(button=>getComputedStyle(button,'::after').backgroundColor),'rgb(164, 96, 49)')
assert.equal(await status.evaluate(button=>getComputedStyle(button,'::after').animationName),'none')
await status.tap()
assert.equal(await status.getAttribute('data-connection'),'online')
await page.evaluate(()=>{check=realCheck})

assert.deepEqual(await page.evaluate(()=>{
  terminalInputs.length=0
  for(const deltaY of [-12,-12,48]){
    active.el.dispatchEvent(new WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true}))
  }
  active.el.dispatchEvent(new WheelEvent('wheel',{deltaY:60,ctrlKey:true,bubbles:true,cancelable:true}))
  const sent=terminalInputs.slice()
  terminalInputs.length=0
  return sent
}),['\x1b[993~','\x1b[994~\x1b[994~'])
const key=text=>page.locator('#keys button').getByText(text,{exact:true})
assert.deepEqual(await page.locator('#keys button').allTextContents(),['Esc','^C','Shift+←','/status','/usage','/model','↑','↓','←','→','Tab','Enter','−','＋'])
await key('^C').tap()
await key('Shift+←').tap()
await key('Tab').tap()
await key('Enter').tap()
assert.deepEqual(await page.evaluate(()=>terminalInputs.filter(data=>data!=='\x1b[I')),['\x03','\x1b[1;2D','\t','\r'])
for(const command of ['/status','/usage','/model']){
  await page.evaluate(()=>{terminalInputs.length=0})
  await key(command).tap()
  await page.waitForFunction(()=>terminalInputs.includes('\r'))
  assert.deepEqual(await page.evaluate(()=>terminalInputs.filter(data=>data!=='\x1b[I')),[command,'\r'])
}

assert.deepEqual(await page.evaluate(()=>{
  terminalInputs.length=0
  const swipe=(start,end)=>{
    for(const [type,point] of [['touchstart',start],['touchmove',end]]){
      const touch=new Touch({identifier:1,target:active.el,clientX:point[0],clientY:point[1]})
      active.el.dispatchEvent(new TouchEvent(type,{touches:[touch],bubbles:true,cancelable:true}))
    }
  }
  swipe([100,100],[100,104])
  swipe([100,100],[175,110])
  swipe([100,100],[100,150])
  swipe([100,150],[100,120])
  return terminalInputs
}),['\x1b[997~\x1b[995~','\x1b[998~'])


await page.tap('.tab:first-child .label')
assert.equal(await page.locator('.tab-switch-overlay').count(),1)
await page.waitForTimeout(650)
assert.equal(await page.locator('.tab-switch-overlay').count(),0)
await page.tap('.active .face')
await page.keyboard.press('2')
assert.equal(await page.locator('#picker[open]').count(),1)
await page.keyboard.press('ArrowDown')
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Enter')
assert.equal(await page.textContent('.active .label'),'Kiku')
await page.evaluate(()=>{sessions[1].lastOutput=Date.now()-5100;attention(sessions[1])})
assert.equal(await page.locator('.sprite-needs_you').count(),1)
await page.reload()
await page.waitForSelector('.tab')
assert.equal(await page.textContent('.active .label'),'Kiku')
const a=await page.locator(".label").first().boundingBox()
await page.mouse.move(a.x+10,25);await page.mouse.down();await page.mouse.move(a.x+165,25,{steps:12});await page.mouse.up()
assert.equal(await page.locator(".label").last().textContent(),"Kiku")
await page.reload();await page.waitForSelector(".tab")
assert.equal(await page.locator(".label").last().textContent(),"Kiku")
await page.keyboard.press('Meta+Equal')
assert.deepEqual(await page.evaluate(()=>sessions.map(s=>s.t.options.fontSize)),[19,19])
await page.reload();await page.waitForSelector('.tab')
assert.equal(await page.evaluate(()=>active.t.options.fontSize),19)
await page.setViewportSize({width:390,height:844})
page.on('dialog',d=>d.accept())
await page.tap('.active .close')
for(const [width,height] of [[390,844],[1024,768],[844,390]]){
  await page.setViewportSize({width,height})
  await page.waitForFunction(()=>{
    const pane=document.querySelector('#screenArea').getBoundingClientRect()
    const dialog=document.querySelector('#picker').getBoundingClientRect()
    return Math.abs((pane.left+pane.right)-(dialog.left+dialog.right))<2 &&
      Math.abs((pane.top+pane.bottom)-(dialog.top+dialog.bottom))<2 &&
      dialog.top>=pane.top && dialog.bottom<=pane.bottom
  })
}
assert.equal(await page.locator('.close-confirm-body > .character-icon').count(),1)
assert.equal(await page.textContent('.close-confirm-name'),await page.textContent('.active .label'))
assert.equal(await page.locator('.close-confirm-danger').evaluate(b=>getComputedStyle(b).textAlign),'center')
await page.keyboard.press('Escape')
assert.equal(await page.locator('.tab').count(),2)
await page.tap('.active .close')
await page.tap('.close-confirm-danger')
await page.waitForSelector('#picker[open]',{state:'hidden'})
assert.ok(state.close)
assert.equal(await page.locator('.tab').count(),1)
await page.evaluate(async()=>{for(let i=0;i<20;i++)await check()})
assert.equal(await page.locator('.tab').count(),1)
const viewportState=await page.evaluate(async()=>{
  const viewport=visualViewport
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
  Object.defineProperty(viewport,'offsetTop',{value:50})
  Object.defineProperty(viewport,'height',{value:document.documentElement.clientHeight-150})
  active.t.textarea.blur()
  viewport.dispatchEvent(new Event('resize'))
  await frame()
  const startupTop=document.body.style.top
  function tapRow(row){
    const terminal=active.t
    const screen=terminal.element.querySelector('.xterm-screen').getBoundingClientRect()
    const touch=new Touch({identifier:1,target:active.el,clientX:screen.left+5,clientY:screen.top+(row+.5)*screen.height/terminal.rows})
    active.el.dispatchEvent(new TouchEvent('touchstart',{touches:[touch],bubbles:true,cancelable:true}))
    return active.el.dispatchEvent(new TouchEvent('touchend',{changedTouches:[touch],bubbles:true,cancelable:true}))
  }
  const {baseY,cursorY,viewportY}=active.t.buffer.active
  const inputRow=baseY+cursorY-viewportY
  tapRow(inputRow)
  await frame()
  const focusedTop=document.body.style.top
  const inputFocused=document.activeElement===active.t.textarea
  const outputTapAllowsMouse=tapRow(inputRow===0?1:0)
  const outputKeepsFocus=document.activeElement===active.t.textarea
  tapRow(inputRow)
  document.querySelector('#keys button').click()
  const shortcutKeepsFocus=document.activeElement===active.t.textarea
  tapRow(inputRow)
  document.querySelector('header').click()
  return [startupTop,focusedTop,inputFocused,outputTapAllowsMouse,outputKeepsFocus,
    shortcutKeepsFocus,document.activeElement===active.t.textarea]
})
assert.deepEqual(viewportState,['0px','50px',true,false,false,false,false])
// A tap reaches the terminal as a click on the character under the finger.
assert.deepEqual(await page.evaluate(async()=>{
  const terminal=active.t
  const touch=(x,y)=>new Touch({identifier:1,target:active.el,clientX:x,clientY:y})
  const fire=(type,point,ended)=>active.el.dispatchEvent(new TouchEvent(type,
    {touches:ended?[]:[point],changedTouches:[point],bubbles:true,cancelable:true}))
  const tap=(x,y)=>{
    terminalInputs.length=0
    fire('touchstart',touch(x,y));fire('touchend',touch(x,y),true)
    return terminalInputs.slice()
  }
  await new Promise(resolve=>terminal.write('\x1b[2J\x1b[5;12H日本Z\x1b[1;1H',resolve))
  await new Promise(resolve=>setTimeout(resolve,100))
  const walker=document.createTreeWalker(terminal.element.querySelector('.xterm-rows'),NodeFilter.SHOW_TEXT)
  let marker
  while(walker.nextNode()){
    const index=walker.currentNode.data.indexOf('Z')
    if(index<0)continue
    const range=document.createRange()
    range.setStart(walker.currentNode,index);range.setEnd(walker.currentNode,index+1)
    marker=range.getBoundingClientRect()
  }
  const x=(marker.left+marker.right)/2,y=(marker.top+marker.bottom)/2
  const clicked=tap(x,y)
  const screen=terminal.element.querySelector('.xterm-screen').getBoundingClientRect()
  const cursorRow=tap(screen.left+5,screen.top+screen.height/terminal.rows/2)
  const outside=tap(screen.left-3,y)
  terminalInputs.length=0
  fire('touchstart',touch(x,y));fire('touchmove',touch(x,y+30));fire('touchend',touch(x,y+30),true)
  const swiped=terminalInputs.slice()
  terminal.blur()
  return {clicked,cursorRow:cursorRow.filter(data=>data.includes('[<')),outside,swiped}
}),{clicked:['\x1b[<0;16;5M\x1b[<0;16;5m'],cursorRow:[],outside:[],swiped:['\x1b[997~']})

await page.evaluate(()=>{active.t.focus();terminalInputs.length=0})
await page.keyboard.press('Space')
assert.deepEqual(await page.evaluate(()=>terminalInputs),[' '])
assert.deepEqual(await page.evaluate(async()=>{
  const terminal=active.t
  const textarea=terminal.textarea
  terminal.focus()
  textarea.value=''
  terminalInputs.length=0
  const tick=()=>new Promise(resolve=>setTimeout(resolve,15))
  async function typeImeSpace(data,cancelable){
    textarea.dispatchEvent(new KeyboardEvent('keydown',{key:data,code:'Unidentified',keyCode:229,bubbles:true,cancelable:true}))
    await tick()
    const inputOptions={data,inputType:'insertText',bubbles:true,composed:true}
    if(textarea.dispatchEvent(new InputEvent('beforeinput',{...inputOptions,cancelable}))){
      textarea.value+=data
      textarea.dispatchEvent(new InputEvent('input',inputOptions))
    }
    await tick()
  }
  await typeImeSpace(' ',true)
  await typeImeSpace('　',true)
  await typeImeSpace('　',false)
  const clipboard=new DataTransfer()
  clipboard.setData('text/plain','あ　い')
  textarea.dispatchEvent(new ClipboardEvent('paste',{clipboardData:clipboard,bubbles:true,cancelable:true}))
  textarea.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
  textarea.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',keyCode:229,isComposing:true,bubbles:true}))
  const conversionAllowed=textarea.dispatchEvent(new InputEvent('beforeinput',{data:' ',inputType:'insertText',isComposing:true,cancelable:true,bubbles:true}))
  return [terminalInputs,textarea.value,conversionAllowed]
}),[[' ',' ',' ','あ　い'],'',true])
// The normal workspace poll detects a release and defers while typing.
await page.evaluate(()=>active.t.focus())
serverVersion='222222222222222222222222'
await page.evaluate(()=>check())
assert.equal(await page.locator('meta[name="poke-frontend"]').getAttribute('content'),'111111111111111111111111')
await page.evaluate(()=>active.t.blur())
await page.evaluate(()=>{void check()})
await page.waitForURL('**/?frontend=222222222222222222222222&t=*')
assert.equal(await page.locator('meta[name="poke-frontend"]').getAttribute('content'),'222222222222222222222222')
assert.deepEqual(errors,[])
console.log('PASS')
}finally{await browser.close()}
})()
