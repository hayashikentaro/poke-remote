const vm=require('node:vm'),assert=require('node:assert/strict')
const {Terminal}=require('./web/xterm.js')
const nodes={},timers=[]
function element(){
  return {addEventListener(){},setAttribute(){},textContent:'',children:[],dataset:{},style:{setProperty(){}},classList:{toggle(){},remove(){}},getBoundingClientRect(){return {left:0,right:0}},
    append(e){this.children.push(e);e.remove=()=>this.children.splice(this.children.indexOf(e),1)}}
}
let fail=true,state={revision:0}
const context=vm.createContext({
  Terminal:class extends Terminal{open(){if(fail)throw Error('test failure')}},
  FitAddon:require('./web/addon-fit.js'),Unicode11Addon:require('./web/addon-unicode11.js'),
  WebLinksAddon:require("./web/addon-web-links.js"),document:{addEventListener(){},body:element(),getElementById:id=>nodes[id]??=element(),createElement:element},
  AbortSignal,setInterval(){},fetch:async(_,opts)=>{
    if(opts.body)state={...JSON.parse(opts.body),revision:state.revision+1}
    return {ok:true,json:async()=>state}
  },location:{host:'test'},WebSocket:class{readyState=1;send(){}},
  innerWidth:390,visualViewport:{},requestAnimationFrame(){},localStorage:{},
  clearTimeout,setTimeout:f=>timers.push(f)
})
vm.runInContext(require('node:fs').readFileSync('web/themes.js','utf8'),context)
vm.runInContext("Math.random=()=>0.99",context)
vm.runInContext(require('node:fs').readFileSync('web/app.js','utf8'),context)
setImmediate(async()=>{
  assert.equal(nodes.tabs?.children.length??0,0)
  assert.equal(nodes.screenArea.children.length,0)
  assert.equal(timers.length,0)
  fail=false
  for(let i=0;i<20;i++)await context.check()
  assert.equal(nodes.tabs.children.length,1)
  assert.match(nodes.tabs.children[0].children[0].innerHTML,/kiri/)
  for(let i=0;i<12;i++)context.add()
  assert.equal(nodes.tabs.children.length,8)
  assert.equal(nodes.screenArea.children.length,8)
  assert.equal(vm.runInContext('new Set(sessions.map(s=>labels[s.name])).size',context),8)
  console.log('PASS')
})
