import {test,expect} from '@playwright/test';
test('RuneLite telemetry reports only matching valid tracks',async({page})=>{
 await page.goto('http://127.0.0.1:4173/radio-banned.html');
 await page.addScriptTag({url:'/js/radio-telemetry.js'});
 expect(await page.evaluate(()=>{
 const calls=[],player={getVideoData:()=>({video_id:'v'}),getDuration:()=>100,getCurrentTime:()=>20,getPlayerState:()=>1};
 const opts={player,track:{video_id:'v',started_at:123},playingState:()=>1,send:(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return Promise.resolve()}};
 OSRS_RADIO_TELEMETRY.report({...opts,track:{video_id:'other'}});
 OSRS_RADIO_TELEMETRY.report(opts);
 return calls;
 })).toEqual([{url:'/api/radio/plugin/track-progress',body:{videoId:'v',startedAt:123,duration:100,currentTime:20,playing:true}}]);
});


test('playing heartbeat is limited to four sends per minute; paused and disabled tabs are quiet',async({page})=>{
 await page.route('**/*',route=>{
  const u=new URL(route.request().url());
  return u.origin==='http://127.0.0.1:4173'&&!u.pathname.startsWith('/api/')?route.continue():route.abort();
 });
 await page.goto('/radio-banned.html');
 await page.addScriptTag({url:'/js/radio-telemetry.js'});
 const result=await page.evaluate(async()=>{
  let now=0,position=10,state=1,enabled=true;
  const calls=[],telemetry=OSRS_RADIO_TELEMETRY.create({now:()=>now});
  const player={getVideoData:()=>({video_id:'abcdefghijk'}),getDuration:()=>300,getCurrentTime:()=>position,getPlayerState:()=>state};
  const tick=async()=>{
   telemetry.report({player,track:{video_id:'abcdefghijk',started_at:123},enabled,playingState:()=>1,send:(url,init)=>{calls.push(JSON.parse(init.body));return Promise.resolve({ok:true});}});
   await Promise.resolve();await Promise.resolve();await Promise.resolve();
  };
  for(let i=0;i<60;i++){now=i*1000;position=10+i;await tick();}
  const playing=calls.length;
  state=2;await tick();
  const afterPause=calls.length;
  for(let i=0;i<60;i++){now+=1000;await tick();}
  const afterIdle=calls.length;
  state=1;await tick();
  const afterResume=calls.length;
  enabled=false;state=2;await tick();
  const afterDisabled=calls.length;
  return {playing,afterPause,afterIdle,afterResume,afterDisabled,flags:calls.map(x=>x.playing)};
 });
 expect(result).toEqual({playing:4,afterPause:5,afterIdle:5,afterResume:6,afterDisabled:6,flags:[true,true,true,true,false,true]});
});
