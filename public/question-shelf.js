// Explicit opt-in local drafts. No account, analytics, API or automatic Search.
export const SHELF_KEY='vahan-question-shelf:v1';
export const MAX_SAVED=12;
export function cleanQuestion(value) {
 if(typeof value!=='string')return null;
 const text=value.trim();
 return text.length>0&&text.length<=1000&&!/[\u0000-\u001f\u007f]/.test(text)?text:null;
}
export function decodeShelf(raw){
 if(raw===null)return {version:1,questions:[]};
 if(typeof raw!=='string'||raw.length>25000)throw Error('Saved questions are unreadable.');
 const value=JSON.parse(raw);
 if(!value||value.version!==1||!Array.isArray(value.questions)||value.questions.length>MAX_SAVED||
    Object.keys(value).some(key=>!['version','questions'].includes(key)))throw Error('Saved questions are unreadable.');
 const questions=value.questions.map(cleanQuestion);
 if(questions.some((q,i)=>q===null||q!==value.questions[i])||new Set(questions).size!==questions.length)throw Error('Saved questions are unreadable.');
 return {version:1,questions};
}
export function addQuestion(shelf,raw){
 const question=cleanQuestion(raw);
 if(!question)throw Error('Enter a question of up to 1,000 characters.');
 if(shelf.questions.includes(question))return {shelf,added:false};
 if(shelf.questions.length>=MAX_SAVED)throw Error('Your shelf is full. Remove a question before saving another.');
 return {shelf:{version:1,questions:[question,...shelf.questions]},added:true};
}
export function removeQuestion(shelf,question){
 return {version:1,questions:shelf.questions.filter(q=>q!==question)};
}
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
function setup(){
 const panel=document.querySelector('#questionShelf'),input=document.querySelector('#overviewQueryInput');
 if(!panel||!input)return;
 const list=panel.querySelector('#questionShelfList'),save=panel.querySelector('#saveQuestionDraft'),status=panel.querySelector('#questionShelfStatus'),count=panel.querySelector('#questionShelfCount');
 let shelf=null;
 const read=()=>decodeShelf(window.localStorage.getItem(SHELF_KEY));
 const note=message=>{status.textContent=message||'';};
 function updateSave(){
  const q=cleanQuestion(input.value),exists=Boolean(q&&shelf?.questions.includes(q));
  save.disabled=!shelf||!q||exists||shelf.questions.length>=MAX_SAVED;
  save.textContent=exists?'Already saved':shelf?.questions.length>=MAX_SAVED?'Question shelf full':'Save current question';
 }
 function write(next){
  const serialized=JSON.stringify(next);window.localStorage.setItem(SHELF_KEY,serialized);
  // Never tell the user a draft was saved when a storage operation failed.
  if(window.localStorage.getItem(SHELF_KEY)!==serialized)throw Error('Could not save on this browser.');
  shelf=next;
 }
 function render(focusIndex=null){
  list.replaceChildren();
  count.hidden=!shelf?.questions.length;count.textContent=shelf?String(shelf.questions.length):'';
  if(!shelf){list.append(node('li','Saved questions are unavailable in this browser.','question-shelf-empty'));updateSave();return;}
  if(!shelf.questions.length)list.append(node('li','No saved questions yet. Enter or build a question above, then save it here.','question-shelf-empty'));
  for(const [index,question] of shelf.questions.entries()){
   const row=node('li',undefined,'question-shelf-row');
   const use=node('button',question,'question-shelf-use');use.type='button';use.setAttribute('aria-label','Use saved question: '+question);
   const remove=node('button','Remove','question-shelf-remove');remove.type='button';remove.setAttribute('aria-label','Remove saved question: '+question);
   use.addEventListener('click',()=>{
    input.value=question;input.dispatchEvent(new Event('input',{bubbles:true}));panel.open=false;input.focus();
   });
   remove.addEventListener('click',()=>{
    try{write(removeQuestion(read(),question));render(Math.min(index,shelf.questions.length-1));note('Question removed from this browser.');}
    catch{reload();note('Could not remove the saved question.');}
   });
   row.append(use,remove);list.append(row);
  }
  updateSave();
  if(focusIndex!==null){const target=list.querySelectorAll('.question-shelf-use')[focusIndex];(target||(!save.disabled?save:panel.querySelector('summary'))).focus();}
 }
 function reload(){
  try{shelf=read();}catch{shelf=null;}
  render();
 }
 save.addEventListener('click',()=>{
  try{
   const {shelf:next,added}=addQuestion(read(),input.value);
   if(added)write(next);else shelf=next;
   render(0);note(added?'Question saved on this browser.':'This question is already saved.');
  }catch(error){reload();note(error.message||'Could not save on this browser.');}
 });
 input.addEventListener('input',()=>{updateSave();note('');});
 panel.addEventListener('toggle',()=>{if(panel.open){reload();note('');}});
 window.addEventListener('storage',event=>{if(event.key===SHELF_KEY||event.key===null)reload();});
 reload();
}
if(typeof document!=='undefined')setup();
