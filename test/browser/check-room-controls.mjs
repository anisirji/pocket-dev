// Real HTTP LAN camera restrictions and room lifecycle. No physical media or owner state.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import QRCode from 'qrcode';
import { startServer, lanAddress, until } from '../helpers/server.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const cleanup=[],t={after:fn=>cleanup.push(fn)};let browser;
try {
  const a=await startServer(t,{env:{POCKET_DEV_ROOM_PING_MS:'200'}}),b=await startServer(t,{network:{wifi:true,internet:{kind:'off'}},env:{POCKET_DEV_ROOM_PING_MS:'200'}});
  const ip=lanAddress();assert.ok(ip,'LAN interface for real HTTP test');const lan=`http://${ip}:${b.port}`;
  fs.writeFileSync(b.lanIp,ip);
  const login=await b.login();browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  const context=await browser.newContext({viewport:{width:390,height:844}});const[name,value]=login.cookie.split('=');await context.addCookies([{name,value,url:lan}]);
  await context.addInitScript(()=>localStorage.setItem('pd-welcome-shown','1'));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(lan);assert.equal(await page.evaluate(()=>isSecureContext),false);
  await page.locator('#settingsBtn').click();await page.locator('[data-category=computers]').click();
  await page.getByRole('heading',{name:'Not in a room',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create room',exact:true}).click();
  await page.getByText(/You host this room/).waitFor();
  await page.getByRole('button',{name:'Leave room',exact:true}).click();await page.locator('dialog.st-confirm').getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await b.local('GET','/api/connections')).data.room.memberCount,1);
  await page.getByRole('button',{name:'Leave room',exact:true}).click();await page.locator('dialog.st-confirm').getByRole('button',{name:/^(Leave room|End room)$/}).click();
  await page.getByRole('heading',{name:'Not in a room',exact:true}).waitFor();
  const invite=(await a.local('POST','/api/connections/invite',{})).data;
  await page.getByRole('button',{name:'Join room',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Use camera',exact:true}).count(),0,'no unusable disabled camera button');
  assert.equal(await page.getByRole('button',{name:'Take QR photo',exact:true}).isEnabled(),true);
  const capture=page.locator('.cc input[capture=environment]');assert.equal(await capture.count(),1);
  await page.screenshot({path:'/tmp/pocket-room-http-scanner.png'});
  await capture.setInputFiles({name:'room.png',mimeType:'image/png',buffer:await QRCode.toBuffer(invite.invite)});
  await page.getByText(/You joined this room/).waitFor();
  for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);assert.equal(await page.locator('.cc .rs-body').evaluate(n=>n.scrollWidth>n.clientWidth+1),false);}
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Join another room',exact:true}).click();
  await page.getByRole('button',{name:'Leave room and continue',exact:true}).first().waitFor();
  assert.equal(await page.locator('.cc input[type=file]').count(),0,'existing-room guidance appears before scanning');
  await page.getByRole('button',{name:'Leave room and continue',exact:true}).first().click();await page.locator('dialog.st-confirm').getByRole('button',{name:/^(Leave room|End room)$/}).click();
  await page.getByRole('button',{name:'Take QR photo',exact:true}).waitFor();
  assert.equal((await b.local('GET','/api/connections')).data.room,null);
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'Not in a room',exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  // The host's explicit End room action also uses confirmation and retains the room on Cancel.
  await page.getByRole('button',{name:'Create room',exact:true}).click();
  const bInvite=(await b.local('POST','/api/connections/invite',{})).data;
  assert.equal((await a.local('POST','/api/connections/leave',{})).status,200);
  await a.local('POST','/api/connections/join',{host:b.base,code:bInvite.code});
  await until(async()=>(await page.locator('.cc-computer').count())===2,15000);
  await page.getByRole('button',{name:'Leave room',exact:true}).click();
  await page.getByRole('button',{name:'End room and leave',exact:true}).click();await page.locator('dialog.st-confirm').getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal((await b.local('GET','/api/connections')).data.room.memberCount,2);
  await page.getByRole('button',{name:'End room and leave',exact:true}).click();await page.locator('dialog.st-confirm').getByRole('button',{name:/^(Leave room|End room)$/}).click();
  await page.getByRole('heading',{name:'Not in a room',exact:true}).waitFor();
  assert.equal((await a.local('GET','/api/connections')).data.room,null);
  await page.screenshot({path:'/tmp/pocket-room-status.png'});
  console.log('PASS actual HTTP photo capture fallback, room create/join/leave/end, cancellation, populated-room guidance, and layout at 320/390/1280px');
}finally{await browser?.close();for(const fn of cleanup.reverse())await fn();}
