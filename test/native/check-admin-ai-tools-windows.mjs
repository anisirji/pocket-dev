// Native Windows Edge check of single-page AI sharing and Admin navigation.
// node test/native/check-admin-ai-tools-windows.mjs <package-root> <result.json>
// Uses isolated state and browser profiles; no model requests or owner settings are changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {isolatedEnv} from '../isolated-env.mjs';
const [pkg,resultFile]=process.argv.slice(2), require=createRequire(path.join(pkg,'package.json')), WebSocket=require('ws');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){const end=Date.now()+25000;while(Date.now()<end){if(await fn())return;await pause(100)}throw Error('Timed out: '+label)}
async function port(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p}
const work=fs.mkdtempSync(path.join(os.tmpdir(),'pd-admin-edge-')),home=path.join(work,'home'),state=path.join(work,'state'),profile=path.join(work,'edge');
fs.mkdirSync(home);fs.mkdirSync(state);
const report={platform:process.platform,node:process.version,checks:[],error:null};let server,edge,ws,log;
try{
 assert.equal(process.platform,'win32');const main=await port(),admin=await port(),base=`http://127.0.0.1:${main}`,adminBase=`http://127.0.0.1:${admin}`;
 const password=crypto.randomBytes(24).toString('hex'),config=path.join(work,'config.json');
 fs.writeFileSync(config,JSON.stringify({password,awake:'off',fileRoots:[home],network:{wifi:false,internet:{kind:'off'}}}));
 log=fs.openSync(path.join(work,'server.log'),'a');
 server=spawn(process.execPath,[path.join(pkg,'server.js')],{cwd:pkg,env:isolatedEnv(home,{PORT:String(main),POCKET_DEV_ADMIN_PORT:String(admin),POCKET_DEV_CONFIG:config,POCKET_DEV_STATE_DIR:state,POCKET_DEV_NO_OPEN:'1',POCKET_DEV_CLAUDE:'/none',POCKET_DEV_CODEX:'/none',POCKET_DEV_AGY:'/none',POCKET_DEV_COPILOT:'/none'}),windowsHide:true,stdio:['ignore',log,log]});
 await until(async()=>{try{return(await fetch(base+'/api/status')).ok}catch{return false}},'test server');
 await fetch(adminBase+'/api/permissions/setup',{method:'POST',headers:{'content-type':'application/json','x-pocket-admin':'1'},body:JSON.stringify({status:'skipped'})});
 const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json','x-pocket-dev':'1'},body:JSON.stringify({password})});assert.ok(login.ok);const cookie=login.headers.getSetCookie()[0].split(';')[0];
 const exe=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean).map(root=>path.join(root,'Microsoft','Edge','Application','msedge.exe')).find(fs.existsSync);assert.ok(exe);
 edge=spawn(exe,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{windowsHide:true,stdio:'ignore'});
 await until(()=>fs.existsSync(path.join(profile,'DevToolsActivePort')),'Edge');const debugPort=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];
 const target=await(await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`,{method:'PUT'})).json();ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j)});
 let id=0;const pending=new Map(),errors=[];
 ws.on('message',raw=>{const m=JSON.parse(String(raw));if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text)});
 function send(method,params={}){const n=++id;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP timeout: '+method))},15000);pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}))})}
 async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 const exists=selector=>evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`);
 const wait=selector=>until(()=>exists(selector),selector);
 async function click(selector){await wait(selector);await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)}
 async function textButton(text){await until(()=>evaluate(`[...document.querySelectorAll('.cc button')].some(n=>n.textContent===${JSON.stringify(text)})`),text);await evaluate(`[...document.querySelectorAll('.cc button')].find(n=>n.textContent===${JSON.stringify(text)}).click()`)}
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Page.addScriptToEvaluateOnNewDocument',{source:"localStorage.setItem('pd-welcome-shown','1')"});
 await send('Network.setCookie',{name:cookie.slice(0,cookie.indexOf('=')),value:cookie.slice(cookie.indexOf('=')+1),url:base,httpOnly:true});
 for(const width of [390,1280]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<700});
  await send('Page.navigate',{url:adminBase+'/#devices'});await click('#connectedComputersBtn');await wait('.cc-computer');
  const background=await evaluate("getComputedStyle(document.querySelector('.cc-computer')).backgroundColor");assert.ok(background.match(/[\d.]+/g).slice(0,3).map(Number).every(n=>n<80),'dark computer rows');
  await click('.cc-computer');await textButton('Manage AI Tools');await wait('.cc .sx-providers');
  assert.equal(await evaluate("document.querySelectorAll('.cc .sx-tool').length"),4);
  assert.equal(await evaluate("document.querySelectorAll('.cc .sx-tool input[role=switch]').length"),4);
  await until(()=>evaluate("getComputedStyle(document.querySelector('.cc .sx-tool label')).display==='flex'"),'AI tools stylesheet');
  assert.equal(await evaluate("document.querySelector('.cc .rs-head h2').textContent"),'AI Tools');
  const screenshot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(path.dirname(resultFile),`admin-ai-tools-windows-${width}.png`),Buffer.from(screenshot.data,'base64'));
  await click('.cc .rs-back');await until(()=>evaluate("[...document.querySelectorAll('.cc button')].some(n=>n.textContent==='Manage AI Tools')"),'back to computer');await pause(3200);assert.equal(await evaluate("document.querySelectorAll('.cc .sx-providers').length"),0);
  await send('Page.navigate',{url:base});await until(()=>evaluate("document.readyState==='complete' && typeof window.pocketDevSettings?.open==='function'"),'Settings ready');await click('#settingsBtn');await click('[data-category=computers]');await click('.cc-computer');await textButton('Manage AI Tools');await wait('.sx-providers');assert.equal(await evaluate("document.querySelector('.st-sheet').dataset.page"),'tools');
  assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth'),false);report.checks.push({width,adminTools:true,back:true,darkRows:true,settingsTools:true});
 }
 assert.deepEqual(errors,[]);report.browser=await evaluate('navigator.userAgent');
}catch(error){report.error=error.stack||String(error);process.exitCode=1}
finally{
 ws?.close();if(edge?.pid){try{execFileSync('taskkill.exe',['/PID',String(edge.pid),'/T','/F'],{stdio:'ignore',windowsHide:true})}catch{}}
 if(server?.pid){try{execFileSync('taskkill.exe',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true})}catch{}}
 if(log!==undefined)fs.closeSync(log);fs.writeFileSync(resultFile,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
