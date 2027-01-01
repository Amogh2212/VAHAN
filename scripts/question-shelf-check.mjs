import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
import {createFixtureServer} from './fixtures/e-dashboard.mjs';
import {SHELF_KEY,MAX_SAVED,cleanQuestion,decodeShelf,addQuestion,removeQuestion} from '../public/question-shelf.js';
const blank=decodeShelf(null);
assert.deepEqual(blank,{version:1,questions:[]});
assert.equal(cleanQuestion('  in Delhi  '),'in Delhi');
for(const v of [null,'','a'.repeat(1001),'a\nb','a\u0000b'])assert.equal(cleanQuestion(v),null);
for(const invalid of ['{invalid','[]','{"version":2,"questions":[]}','{"version":1,"questions":["A","A"]}','{"version":1,"questions":[" A"]}','{"version":1,"questions":[],"extra":true}'])assert.throws(()=>decodeShelf(invalid));
let shelf=blank;
for(let i=0;i<MAX_SAVED;i++)shelf=addQuestion(shelf,'Question '+i).shelf;
assert.equal(shelf.questions.length,MAX_SAVED);
assert.equal(addQuestion(shelf,'Question 0').added,false);
assert.throws(()=>addQuestion(shelf,'another'),/full/);
assert.equal(removeQuestion(shelf,'Question 2').questions.length,MAX_SAVED-1);
const maxText='"'.repeat(1000);
const quoted={version:1,questions:Array.from({length:12},(_,i)=>String(i).padStart(2,'0')+maxText.slice(0,998))};
assert.deepEqual(decodeShelf(JSON.stringify(quoted)),quoted);
if(process.argv.includes('--contract-only')){console.log('Saved questions: strict storage contract, limits, duplicate and corruption checks passed.');process.exit(0);}
const server=createFixtureServer();
let browser;
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,executablePath:process.env.VAHAN_TEST_CHROMIUM});
 const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 await context.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const requests=()=>page.request.get(base+'/__requests').then(r=>r.json());
 await page.goto(base);
 await page.locator('#skipToQuery').press('Enter');
 assert.ok(await page.locator('#overviewQueryInput').evaluate(e=>document.activeElement===e));
 assert.equal(await page.locator('#queryPanel').isVisible(),false);
 const panel=page.locator('#questionShelf'),input=page.locator('#overviewQueryInput'),save=page.locator('#saveQuestionDraft');
 await panel.locator('summary').click();
 const before=await requests();
 assert.equal(await save.isDisabled(),true);
 const question='EV registrations in Delhi in November 2026';
 await input.fill(question);
 assert.equal(await page.evaluate(key=>localStorage.getItem(key),SHELF_KEY),null,'typing must not save');
 await save.click();
 assert.equal(await page.locator('#questionShelfList .question-shelf-use').count(),1);
 assert.match(await page.locator('#questionShelfStatus').innerText(),/saved on this browser/);
 assert.equal(await save.isDisabled(),true);
 assert.deepEqual(await requests(),before);
 await page.reload();await panel.locator('summary').click();
 assert.equal(await page.locator('#questionShelfCount').innerText(),'1');
 await page.locator('#questionShelfList .question-shelf-use').first().click();
 assert.equal(await input.inputValue(),question);
 assert.equal(await input.evaluate(e=>e===document.activeElement),true);
 assert.equal(await panel.evaluate(e=>e.open),false);
 assert.deepEqual(await requests(),before);
 // Existing presets dispatch input too, so the shelf stays in sync.
 await page.getByRole('button',{name:/What about two-wheelers/}).click();
 await panel.locator('summary').click();assert.equal(await save.isEnabled(),true);await save.click();
 assert.equal(await page.locator('#questionShelfList .question-shelf-use').count(),2);
 // Data stays literal, including hostile markup.
 const unsafe='<img src=x onerror="window.shelfInjected=true"> '+ 'x'.repeat(675);
 await input.fill(unsafe);await save.click();
 assert.equal(await page.locator('#questionShelfList img').count(),0);
 assert.equal(await page.evaluate(()=>window.shelfInjected),undefined);
 const second=await context.newPage();
 await second.goto(base);await second.locator('#questionShelf summary').click();
 assert.equal(await second.locator('#questionShelfList .question-shelf-use').count(),3);
 await page.locator('#questionShelfList .question-shelf-remove').first().click();
 await second.waitForFunction(()=>document.querySelectorAll('#questionShelfList .question-shelf-use').length===2);
 assert.equal(await second.locator('#questionShelfCount').innerText(),'2');
 await input.fill('x'.repeat(1000));await save.click();
 for(const width of [320,390,760]){
  await page.setViewportSize({width,height:850});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2));

 }
 await page.locator('#questionShelfList .question-shelf-remove').first().click();
 await input.fill('Vehicle registrations in Delhi in October 2026');
 if(process.env.VAHAN_TEST_SCREENSHOT_DIR){await fs.mkdir(process.env.VAHAN_TEST_SCREENSHOT_DIR,{recursive:true});await page.setViewportSize({width:390,height:850});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/saved-questions-mobile.png'});await page.setViewportSize({width:1280,height:900});await page.screenshot({path:process.env.VAHAN_TEST_SCREENSHOT_DIR+'/saved-questions.png'});}
 assert.deepEqual(await requests(),before);
 assert.deepEqual(errors,[]);
 await page.locator('#questionShelfList .question-shelf-use').last().click();
 assert.equal(await input.inputValue(),question);
 assert.deepEqual(await requests(),before);
 await page.locator('#overviewAsk').click();
 await page.waitForFunction(async()=> (await fetch('/__requests').then(r=>r.json())).length>0);
 const sent=await requests();assert.equal(sent.length,before.length+1);assert.equal(sent.at(-1).query,question);
 await page.locator('#total').waitFor();await page.locator('#skipToQuery').press('Enter');
 assert.equal(await page.locator('#queryPanel').isVisible(),true);assert.ok(await page.locator('#queryInput').evaluate(e=>document.activeElement===e));
 // A corrupted shelf cannot be silently overwritten by a new draft.
 const corrupt=await browser.newPage();await corrupt.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await corrupt.addInitScript(key=>localStorage.setItem(key,'not valid JSON'),SHELF_KEY);
 await corrupt.goto(base);await corrupt.locator('#questionShelf summary').click();await corrupt.locator('#overviewQueryInput').fill('New');
 assert.equal(await corrupt.locator('#saveQuestionDraft').isDisabled(),true);
 assert.match(await corrupt.locator('#questionShelfList').innerText(),/unavailable/);
 assert.equal(await corrupt.evaluate(key=>localStorage.getItem(key),SHELF_KEY),'not valid JSON');
 await corrupt.close();
 const denied=await browser.newPage();await denied.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await denied.addInitScript(key=>{const native=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===key)throw Error('Storage denied');return native.call(this,k,v)};},SHELF_KEY);
 await denied.goto(base);await denied.locator('#questionShelf summary').click();await denied.locator('#overviewQueryInput').fill('New question');await denied.locator('#saveQuestionDraft').click();
 assert.match(await denied.locator('#questionShelfStatus').innerText(),/Storage denied/);
 assert.equal(await denied.locator('#questionShelfList .question-shelf-use').count(),0);
 await denied.close();
 console.log('Saved questions browser: manual opt-in, no fetch, reload, cross-tab sync, remove, literal text, mobile, corruption and denied storage passed.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
