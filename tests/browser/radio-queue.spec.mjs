import {test,expect} from '@playwright/test';
test.beforeEach(async({page})=>{
 await page.goto('http://127.0.0.1:4173/radio-banned.html');
 await page.addScriptTag({url:'/js/clan-ranks.js'});
 await page.addScriptTag({url:'/js/radio-queue.js'});
 await page.evaluate(()=>{
  const list=document.createElement('div');list.id='queue-fixture';list.style.cssText='position:fixed;top:10px;left:10px;width:300px;z-index:999999;background:white';document.body.append(list);
  window.calls=[];
  window.renderFixture=(admin=true,balance=1,count=2)=>{
   const state={listenerCount:2,queue:Array.from({length:count},(_,i)=>({id:7+i,title:'Fixture '+i,requestedBy:'Player',videoId:'vid'+i,skipVoteCount:1}))};
   OSRS_RADIO_QUEUE.render(list,{state,userEnabled:true,clueSkipBalance:balance,isAdmin:admin,voteQueueSong:id=>calls.push(['vote',id]),useClueSkip:(a,id)=>calls.push([a,id]),removeSong:id=>calls.push(['delete',id]),banTrack:(id,title)=>calls.push([id,title]),reorderSongs:(before,order)=>calls.push(['reorder',before,order])});
  };
 });
});
test('administrator controls and callbacks',async({page})=>{
 const result=await page.evaluate(()=>{renderFixture(true,1,1);const list=document.querySelector('#queue-fixture');list.querySelectorAll('button').forEach(b=>b.click());return {buttons:list.querySelectorAll('button').length,calls};});
 expect(result).toEqual({buttons:7,calls:[['vote',7],['remove',7],['delete',7],['vid0','Fixture 0']]});
});
test('listener controls and earned skip balance',async({page})=>{
 await page.evaluate(()=>renderFixture(false,1,1));
 const list=page.locator('#queue-fixture');
 await expect(list.locator('button')).toHaveCount(2);
 await expect(list.locator('.mennica-radio-queue-earned')).toBeVisible();
 await page.evaluate(()=>renderFixture(false,0,1));
 await expect(list.locator('.mennica-radio-queue-earned')).toBeHidden();
 await expect(list.locator('.mennica-radio-queue-earned')).toBeDisabled();
});
test('arrow controls reorder and respect boundaries',async({page})=>{
 await page.evaluate(()=>renderFixture());
 const rows=page.locator('#queue-fixture .mennica-radio-queue-row');
 await expect(rows.first().locator('.mennica-radio-queue-arrows button').first()).toBeDisabled();
 await rows.first().locator('.mennica-radio-queue-arrows button').last().click();
 expect(await page.evaluate(()=>calls)).toEqual([['reorder',[7,8],[8,7]]]);
});
test('keyboard grip reorders accessibly',async({page})=>{
 await page.evaluate(()=>renderFixture());
 await page.locator('#queue-fixture .mennica-radio-queue-grip').first().press('ArrowDown');
 expect(await page.evaluate(()=>calls)).toEqual([['reorder',[7,8],[8,7]]]);
});
test('pointer drag commits changed order',async({page})=>{
 await page.evaluate(()=>renderFixture());
 const grip=page.locator('#queue-fixture .mennica-radio-queue-grip').first();
 const target=page.locator('#queue-fixture .mennica-radio-queue-row').last();
 const a=await grip.boundingBox(),b=await target.boundingBox();
 await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();
 await page.mouse.move(b.x+b.width/2,b.y+b.height*0.8,{steps:5});await page.mouse.up();
 expect(await page.evaluate(()=>calls)).toEqual([['reorder',[7,8],[8,7]]]);
});
test('cancelled drag reports unchanged order and active drag blocks arrows',async({page})=>{
 await page.evaluate(()=>renderFixture());
 const grip=page.locator('#queue-fixture .mennica-radio-queue-grip').first();
 const a=await grip.boundingBox(),b=await page.locator('#queue-fixture .mennica-radio-queue-row').last().boundingBox();
 await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();
 await page.evaluate(()=>document.querySelector('#queue-fixture .mennica-radio-queue-arrows button:last-child').click());
 expect(await page.evaluate(()=>calls)).toEqual([]);
 await grip.press('ArrowDown');
 expect(await page.evaluate(()=>calls)).toEqual([]);
 await page.mouse.move(b.x+b.width/2,b.y+b.height*0.8,{steps:5});
 await expect(page.locator('#queue-fixture .mennica-radio-queue-row').first()).toHaveAttribute('data-queue-id','8');
 await page.evaluate(()=>document.querySelector('#queue-fixture').dispatchEvent(new PointerEvent('pointercancel',{pointerId:1})));
 await expect(page.locator('#queue-fixture .mennica-radio-queue-row').first()).toHaveAttribute('data-queue-id','7');
 await page.mouse.up();
 expect(await page.evaluate(()=>calls)).toEqual([['reorder',[7,8],[7,8]]]);
});
