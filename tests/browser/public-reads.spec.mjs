import {test,expect} from '@playwright/test';

test('same-origin tabs share public reads, manual refresh bypasses cache, private endpoints are excluded',async({context,page})=>{
 let calls=0;
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.origin!=='http://127.0.0.1:4173')return route.abort();
  if(u.pathname==='/api/header-announcements'){
   calls++;
   return route.fulfill({json:{announcements:{left:'fixture '+calls,dragon:'',rune:''}}});
  }
  if(u.pathname.startsWith('/api/'))return route.abort();
  return route.continue();
 });
 await page.goto('/radio-banned.html');
 const second=await context.newPage();await second.goto('/radio-banned.html');
 await Promise.all([page.addScriptTag({url:'/js/public-reads.js'}),second.addScriptTag({url:'/js/public-reads.js'})]);
 const [first,other]=await Promise.all([page,second].map(p=>p.evaluate(()=>window.OSRS_PUBLIC_READS.get('/api/header-announcements'))));
 expect(first.announcements.left).toBe('fixture 1');expect(other).toEqual(first);expect(calls).toBe(1);
 const refreshed=await second.evaluate(()=>window.OSRS_PUBLIC_READS.get('/api/header-announcements',{force:true}));
 expect(refreshed.announcements.left).toBe('fixture 2');
 expect(await page.evaluate(()=>window.OSRS_PUBLIC_READS.get('/api/header-announcements'))).toEqual(refreshed);
 expect(await page.evaluate(()=>window.OSRS_PUBLIC_READS.get('/api/admin/status').then(()=>false,()=>true))).toBe(true);
 expect(calls).toBe(2);
 await second.close();
});

test('hidden idle page skips routine polls and refreshes again when visible',async({page})=>{
 const watched=['/api/radio','/api/radio/listeners','/api/chat','/api/header-announcements','/api/wom/name-changes','/api/discord/calendar','/api/discord/events','/api/boss-week'];
 const counts=new Map();
 await page.addInitScript(()=>{
  window.__fixtureHidden=true;
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__fixtureHidden});
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__fixtureHidden?'hidden':'visible'});
  const nativeInterval=window.setInterval.bind(window);
  let id=100000;
  window.__fixturePolls=[];
  window.setInterval=(callback,delay,...args)=>{
   if(typeof callback==='function'&&delay>=1000){window.__fixturePolls.push(()=>callback(...args));return ++id;}
   return nativeInterval(callback,delay,...args);
  };
 });
 await page.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.origin!=='http://127.0.0.1:4173')return route.abort();
  if(!u.pathname.startsWith('/api/'))return route.continue();
  counts.set(u.pathname,(counts.get(u.pathname)||0)+1);
  const responses={
   '/api/radio':{state:null,queue:[],listenerCount:0,serverNow:Date.now()},
   '/api/radio/listeners':{count:0},
   '/api/chat':{messages:[]},
   '/api/header-announcements':{announcements:{left:'',dragon:'',rune:''}},
   '/api/wom/name-changes':[],
   '/api/discord/calendar':{events:[]},
   '/api/discord/events':{events:[]},
   '/api/boss-week':{round:null},
   '/api/clue/balance':{balance:0,hardBalance:0},
   '/api/admin/status':{isAdmin:false,isDJ:false}
  };
  return route.fulfill({json:responses[u.pathname]??{}});
 });
 await page.goto('/',{waitUntil:'domcontentloaded'});
 await page.evaluate(async()=>{for(const poll of window.__fixturePolls)await poll();});
 await page.waitForTimeout(250);
 expect(watched.map(k=>[k,counts.get(k)||0])).toEqual(watched.map(k=>[k,0]));
 await page.evaluate(()=>{window.__fixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
 await expect.poll(()=>watched.every(k=>(counts.get(k)||0)>0),{timeout:10000}).toBe(true);
});
