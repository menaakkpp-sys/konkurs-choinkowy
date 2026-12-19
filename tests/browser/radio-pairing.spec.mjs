import {test,expect} from '@playwright/test';
test('RuneLite pairing works independently of radio and coalesces confirmation',async({page})=>{
 let requests=0, dialogs=0;
 await page.route('**/api/radio/plugin/pair/confirm',async r=>{requests++;await r.fulfill({json:{ok:true}});});
 page.on('dialog',async d=>{dialogs++;await d.accept();});
 await page.goto('http://127.0.0.1:4173/radio-banned.html?mennicaPair=fixture');
 await page.addScriptTag({url:'/js/radio-pairing.js'});
 expect(await page.evaluate(async()=>{
 const messages=[];
 const p=OSRS_RADIO_PAIRING.create({isEnabled:()=>false,listenerClientId:'fixture-client',readApi:r=>r.json(),feedback:m=>messages.push(m)});
 const confirmed=await Promise.all([p.confirmPendingPair(),p.confirmPendingPair()]);
 return {confirmed,clean:!new URL(location.href).searchParams.has('mennicaPair'),messages};
 })).toEqual({confirmed:[true,true],clean:true,messages:['RuneLite połączony ze stroną Mennicy.']});
 expect(requests).toBe(1);
 expect(dialogs).toBe(1);
});
