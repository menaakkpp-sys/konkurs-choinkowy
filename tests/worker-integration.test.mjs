import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';
const request=(path,options)=>new Request('https://example.test'+path,options);
test('worker routes anonymous requests without database access',async()=>{
 const env={};
 for(const [path,method,status] of [
 ['/api/admin/status','GET',200],
 ['/api/admin/news','GET',401],
 ['/api/admin/trees','GET',401],
 ['/api/radio/bans','GET',401],
 ['/api/admin/login','POST',400]
 ]){
 const r=await worker.fetch(request(path,method==='POST'?{method,body:'{}'}:{method}),env);
 assert.equal(r.status,status,path);
 }
 const r=await worker.fetch(request('/radio-banned.html'),env);
 assert.equal(r.status,302);
 assert.equal(r.headers.get('location'),'https://example.test/');
});
test('worker preserves static asset fallback and blocks retired admin routes',async()=>{
 const calls=[];
 const env={ASSETS:{fetch:async r=>{const path=new URL(r.url).pathname;calls.push(path);return new Response(path);}}};
 const assets=['/','/css/boss-week.css','/js/boss-week-admin.js','/boss-week/Scurrius.png'];
 for(const path of assets){
  const r=await worker.fetch(request(path),env);
  assert.equal(r.status,200);
  assert.equal(await r.text(),path);
 }
 for(const path of ['/admin','/admin.html']){
  const r=await worker.fetch(request(path),env);
  assert.equal(r.status,404);
  assert.equal(r.headers.get('cache-control'),'no-store');
 }
 for(const path of ['/radio-banned.html','/admin/boss-tygodnia']){
  const r=await worker.fetch(request(path),env);
  assert.equal(r.status,302);
  assert.equal(r.headers.get('location'),'https://example.test/');
 }
 assert.deepEqual(calls,assets);
});
test('worker dispatches public contest and news to their own queries',async()=>{
 const env={DB:{prepare(q){return {all:async()=>({results:[{source:q.includes('FROM trees')?'trees':q.includes('FROM news_posts')?'news':'unexpected'}]})}}}};
 for(const source of ['trees','news']){
 const r=await worker.fetch(request('/api/'+source),env);
 assert.deepEqual(await r.json(),[{source}]);
 }
});
