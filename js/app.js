(function(){
'use strict';
let currentUser=null,currentProfile=null,currentChat=null,chats=[],aiClient=null,metricsManager=null,isSending=false,workspaceDoc=null;
let board, assets, scopeMode='off', queued=[], navigation=0, opening=false, creatingChat, creatingBoard;
let openDropdown=null; // Track currently open chat dropdown
const $=id=>document.getElementById(id);
const sidebar=$('sidebar'),sidebarToggle=$('sidebar-toggle'),searchToggle=$('search-toggle');
const newChatBtn=$('new-chat-btn');
const chatHistory=$('chat-history'),chatHistoryEmpty=$('chat-history-empty'),chatMessages=$('chat-messages');
const welcomeScreen=$('welcome-screen'),welcomeHeading=$('welcome-heading'),welcomeText=$('welcome-text');
const welcomePresets=$('welcome-presets'),composerInput=$('composer-input'),sendBtn=$('send-btn'),sendBtnAction=$('send-btn-action');
// Helper: set disabled state on both send buttons (standalone + action-row)
function setSendDisabled(d){if(sendBtn)sendBtn.disabled=d;if(sendBtnAction)sendBtnAction.disabled=d;}
const welcomeComposerInput=$('welcome-composer-input'),welcomeSendBtn=$('welcome-send-btn');
const attachmentLists=[$('welcome-attachments'),$('chat-attachments')];
const chatPanel=$('chat-panel');
const workspaceSplit=$('workspace-chat-split');
const workspaceBtn=$('workspace-btn'),workspacePanel=$('workspace-panel'),closeWorkspace=$('close-workspace');
const workspaceTitle=$('workspace-title'),profileAvatar=$('profile-avatar'),profileName=$('profile-name');
const profilePlan=$('profile-plan'),upgradeBtn=$('upgrade-btn');
const toastContainer=$('toast-container'),mobileMenuBtn=$('mobile-menu-btn');
const mobileSidebar=matchMedia('(max-width: 768px)');
const reopenWorkspaceBtn=$('reopen-workspace-btn'),sidebarLogoFull=$('sidebar-logo-full'),sidebarLogoSmall=$('sidebar-logo-small');
const documentsLink=$('documents-link'),documentsView=$('documents-view'),documentsList=$('documents-list'),documentsCloseBtn=$('documents-close-btn');
const settingsBtn=null,settingsPanel=$('settings-panel'),settingsOverlay=$('settings-overlay');
const settingsClose=$('settings-close'),accentColorInput=$('accent-color-input'),accentResetBtn=$('accent-reset-btn');

// Configure marked to treat single newlines as <br>
if(typeof marked!=='undefined'){
  marked.setOptions({breaks:true,gfm:true});
}

// Post-process rendered HTML to enable code-block syntax highlighting + language label.
// We do this on the rendered DOM (rather than via marked's highlight option) so that
// we can also inject the language label and reuse the same logic for streamed messages.
function enhanceCodeBlocks(container){
  if(!container)return;
  // marked outputs <pre><code class="language-python">...</code></pre>
  container.querySelectorAll('pre code').forEach(code=>{
    if(code.dataset.hljsEnhanced)return;
    code.dataset.hljsEnhanced='1';
    // Detect language from the class attribute (marked adds language-XXX)
    let lang='';
    code.classList.forEach(c=>{
      const m=c.match(/^language-(.+)$/);
      if(m)lang=m[1];
    });
    // If no class hint, ask hljs to auto-detect
    try{
      if(window.hljs){
        if(lang&&hljs.getLanguage(lang)){
          const r=hljs.highlight(code.textContent,{language:lang,ignoreIllegals:true});
          code.innerHTML=r.value;
          code.classList.add('hljs');
          if(r.language)lang=r.language;
        }else{
          const r=hljs.highlightAuto(code.textContent);
          code.innerHTML=r.value;
          code.classList.add('hljs');
          if(r.language)lang=r.language;
        }
      }
    }catch(e){/* leave code as-is on error */}
    // Add a faint language label to the right of the code block
    if(lang){
      const pre=code.parentElement;
      if(pre&&!pre.querySelector('.code-lang-label')){
        const label=document.createElement('span');
        label.className='code-lang-label';
        label.textContent=lang;
        pre.appendChild(label);
        pre.classList.add('has-lang-label');
      }
    }
  });
}

async function init(){
  if(!sb){window.location.href='/auth.html';return;}
  const{data:{session}}=await sb.auth.getSession();
  if(!session){window.location.href='/auth.html';return;}
  currentUser=session.user;
  await loadProfile();
  await loadChats();
  aiClient=new AIClient(sb);
  metricsManager=new MetricsManager(sb);
  assets=new SocraAssets(sb,currentUser.id);
  board=new SocraWhiteboard($('whiteboard-root'),{
    sb,assets,onChange:syncBoardContext,onFiles:()=>pickFiles(true),onAsk:askAboutSelection,
    onReply:jumpToReply,renderMarkdown:(node,value)=>{node.innerHTML=markdownHtml(value);enhanceCodeBlocks(node);},
    report:showToast
  });
  setupAttachments();
  setupEvents();
  setupWorkspaceResize();
  setupSettingsEvents();
  setupDocumentsEvents();
  setupPlanSelector();
  sb.auth.onAuthStateChange(e=>{if(e==='SIGNED_OUT')window.location.href='/auth.html';});
  setWelcomeMessage();
  setWelcomeMode(true);
  // Ensure textareas have correct initial height (prevents the empty-state scrollbar glitch)
  autoResizeComposer();
  checkMobile();
  mobileSidebar.addEventListener('change',checkMobile);
  window.addEventListener('resize',()=>autoResizeComposer());
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible')requestAnimationFrame(()=>autoResizeComposer());
  });
  let chatWidth=chatPanel.clientWidth;
  new ResizeObserver(()=>{
    const width=chatPanel.clientWidth;
    if(width===chatWidth)return;
    chatWidth=width;
    autoResizeComposer();
  }).observe(chatPanel);
  // Close dropdown when clicking outside
  document.addEventListener('click',e=>{
    if(openDropdown&&!openDropdown.contains(e.target)&&!e.target.closest('.chat-item-menu-btn')){
      closeChatDropdown();
    }
  });
  window.addEventListener('popstate',restoreRoute);
  const redirect=sessionStorage.getItem('socra_redirect');
  if(redirect){
    sessionStorage.removeItem('socra_redirect');
    if(redirect.startsWith('/')&&!redirect.startsWith('//'))history.replaceState({},'',redirect);
  }
  await restoreRoute();
}

const boardPath='/whiteboards';
async function restoreRoute(){
  const match=location.pathname.match(/\/(?:documents|whiteboards)(?:\/([0-9a-f-]{36}))?\/?$/i);
  if(match){
    if(match[1])await openSingleWhiteboard(match[1],true);
    else await openDocumentsView(true);
    return;
  }
  const chatId=getChatIdFromUrl();
  if(chatId&&chats.some(chat=>chat.id===chatId))await openChat(chatId,true);
  else createNewChat(true);
}

// Extract chat UUID from URL: /chat/UUID or ?chat=UUID
function getChatIdFromUrl(){
  const path=window.location.pathname;
  const pathMatch=path.match(/\/chat\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if(pathMatch)return pathMatch[1];
  const params=new URLSearchParams(window.location.search);
  return params.get('chat')||null;
}

async function loadProfile(){
  const{data,error}=await sb.from('profiles').select('*').eq('id',currentUser.id).single();
  if(error||!data){
    // New account: default theme is 'system'
    const{data:up}=await sb.from('profiles').upsert({id:currentUser.id,name:currentUser.user_metadata?.name||currentUser.email.split('@')[0],plan:'doxa',theme:'system'},{onConflict:'id'}).select().single();
    currentProfile=up||{name:currentUser.email.split('@')[0],plan:'doxa',theme:'system'};
  }else{currentProfile=data;}
  const n=currentProfile.name||currentUser.email.split('@')[0];
  profileAvatar.textContent=n.charAt(0).toUpperCase();
  profileName.textContent=n;
  profilePlan.textContent=currentProfile.plan.charAt(0).toUpperCase()+currentProfile.plan.slice(1);
  upgradeBtn.classList.toggle('hidden',currentProfile.plan==='nous');
  // Update plan selector label
  const planLabel=$('plan-selector-label');
  if(planLabel){const planName=currentProfile.plan.charAt(0).toUpperCase()+currentProfile.plan.slice(1);planLabel.textContent='Socra - '+planName;}
  // Update plan selector active option
  document.querySelectorAll('.plan-option').forEach(o=>o.classList.toggle('active',o.dataset.plan===currentProfile.plan));
  // Sync theme + accent from server profile to localStorage + apply.
  // SocraTheme.initProfile handles localStorage caching (anti-flicker) + re-application.
  if(window.SocraTheme)SocraTheme.initProfile(currentProfile);
  // Read the effective values from localStorage (source of truth after initProfile syncs).
  // This ensures the Settings pickers show the user's actual current preference,
  // even if the server value was null/missing.
  const theme=window.SocraTheme?SocraTheme.getTheme():(currentProfile.theme||'system');
  const themeRadio=document.querySelector(`input[name="theme-radio"][value="${theme}"]`);
  if(themeRadio)themeRadio.checked=true;
  const accent=window.SocraTheme?SocraTheme.getAccentColor():(currentProfile.accent_color||'');
  if(accentColorInput){
    if(accent){
      accentColorInput.value=accent;
    }else{
      // No custom accent — show the CSS default for the current mode
      const isDark=document.documentElement.getAttribute('data-theme')==='dark';
      accentColorInput.value=isDark?'#E8E6E1':'#252422';
    }
  }
}

async function loadChats(){
  const{data,error}=await sb.from('chats').select('*').eq('user_id',currentUser.id).order('updated_at',{ascending:false});
  if(error)return;chats=data||[];renderChatHistory();
}

function renderChatHistory(filter=''){
  chatHistory.querySelectorAll('.chat-item,.chat-history-label').forEach(el=>el.remove());
  const filtered=filter?chats.filter(c=>c.title.toLowerCase().includes(filter.toLowerCase())):chats;
  if(!filtered.length){chatHistoryEmpty.classList.remove('hidden');chatHistoryEmpty.textContent=filter?'No chats match your search.':'Start a new chat to begin your Socratic journey.';return;}
  chatHistoryEmpty.classList.add('hidden');
  const label=document.createElement('div');label.className='chat-history-label';label.textContent='Recent';
  chatHistory.insertBefore(label,chatHistoryEmpty);
  filtered.forEach(chat=>{
    const item=document.createElement('div');
    item.className='chat-item'+(currentChat?.id===chat.id?' active':'');
    item.dataset.chatId=chat.id;
    // Three-dot menu button
    item.innerHTML=`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;color:var(--text-muted)"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg><span class="chat-item-title">${escapeHtml(chat.title)}</span><div class="chat-item-actions"><button class="chat-item-menu-btn" title="More options"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></button></div>`;
    // Click on the item (not on the menu button) opens the chat
    item.addEventListener('click',e=>{
      if(e.target.closest('.chat-item-menu-btn')||e.target.closest('.chat-item-dropdown'))return;
      openChat(chat.id);
    });
    // Three-dot menu button opens dropdown
    const menuBtn=item.querySelector('.chat-item-menu-btn');
    menuBtn.addEventListener('click',e=>{
      e.stopPropagation();
      toggleChatDropdown(item,chat.id);
    });
    chatHistory.insertBefore(item,chatHistoryEmpty);
  });
}

function closeChatDropdown(){
  if(openDropdown){
    openDropdown.remove();
    openDropdown=null;
  }
}

function toggleChatDropdown(chatItem,chatId){
  closeChatDropdown();
  const dropdown=document.createElement('div');
  dropdown.className='chat-item-dropdown open';
  dropdown.innerHTML=`<button class="chat-item-dropdown-item rename-btn"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>Rename</button><button class="chat-item-dropdown-item danger delete-btn"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Delete</button>`;
  chatItem.appendChild(dropdown);
  openDropdown=dropdown;

  // Rename handler
  dropdown.querySelector('.rename-btn').addEventListener('click',e=>{
    e.stopPropagation();
    closeChatDropdown();
    startRename(chatId,chatItem);
  });

  // Delete handler
  dropdown.querySelector('.delete-btn').addEventListener('click',e=>{
    e.stopPropagation();
    closeChatDropdown();
    confirmDeleteChat(chatId);
  });
}

function startRename(chatId,chatItem){
  const chat=chats.find(c=>c.id===chatId);
  if(!chat)return;
  const titleEl=chatItem.querySelector('.chat-item-title');
  const originalTitle=chat.title;
  // Replace title with an input
  const input=document.createElement('input');
  input.type='text';
  input.className='chat-item-rename-input';
  input.value=originalTitle;
  titleEl.replaceWith(input);
  input.focus();
  input.select();

  const finishRename=async()=>{
    const newTitle=input.value.trim()||originalTitle;
    // Restore title element
    const newTitleEl=document.createElement('span');
    newTitleEl.className='chat-item-title';
    newTitleEl.textContent=newTitle;
    input.replaceWith(newTitleEl);
    if(newTitle!==originalTitle){
      await sb.from('chats').update({title:newTitle}).eq('id',chatId);
      chat.title=newTitle;
      if(currentChat?.id===chatId){currentChat.title=newTitle;document.title=newTitle;}
    }
  };

  input.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();input.blur();}
    if(e.key==='Escape'){input.value=originalTitle;input.blur();}
  });
  input.addEventListener('blur',finishRename);
}

function confirmDeleteChat(chatId){
  const chat=chats.find(c=>c.id===chatId);
  if(!chat)return;
  // Create confirmation overlay
  const overlay=document.createElement('div');
  overlay.className='confirm-overlay';
  overlay.innerHTML=`<div class="confirm-dialog"><h3>Delete Chat</h3><p>This will permanently delete "<strong>${escapeHtml(chat.title)}</strong>" along with all its messages and whiteboard and attachments. This action cannot be undone.</p><div class="confirm-dialog-btns"><button class="btn btn-cancel">Cancel</button><button class="btn btn-danger">Delete</button></div></div>`;
  document.body.appendChild(overlay);

  overlay.querySelector('.btn-cancel').addEventListener('click',()=>overlay.remove());
  overlay.querySelector('.btn-danger').addEventListener('click',async()=>{
    overlay.remove();
    await deleteChat(chatId);
  });
  // Close on overlay click (not dialog)
  overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
}

async function deleteChat(chatId){
  if(isSending&&currentChat?.id===chatId){showToast('Wait for the current reply before deleting this chat.',true);return;}
  if(board.busy&&workspaceDoc?.chat_id===chatId){showToast('Wait for the whiteboard to finish saving.',true);return;}
  try{
    const files=await assets.list(chatId);
    const {error}=await sb.from('chats').delete().eq('id',chatId).select('id').single();
    if(error)throw error;
    chats=chats.filter(chat=>chat.id!==chatId);
    if(currentChat?.id===chatId){board.discardEditor();createNewChat();}
    renderChatHistory();
    try{await assets.removeFiles(files);}
    catch{showToast('Chat deleted. Some attachment files could not be removed from storage.',true);return;}
    showToast('Chat deleted.');
  }catch{showToast('Could not delete the chat. Try again.',true);}
}

function resetComposer({keepText=false}={}){
  for(const entry of queued)if(entry.url)URL.revokeObjectURL(entry.url);
  queued=[];
  scopeMode='off';
  if(!keepText)composerInput.value=welcomeComposerInput.value='';
  renderQueued();
  syncBoardContext();
  autoResizeComposer();
}

function resetWorkspace(){
  workspaceDoc=null;
  board.reset(null);
  resetComposer();
  closeWorkspacePanel();
}

async function createNewChat(skipPush=false){
  if(board.editing&&!await board.finishEdit())return;
  ++navigation;
  opening=false;
  closeDocumentsViews();
  exitDocOnlyMode();
  currentChat=null;
  resetWorkspace();
  setMobileSidebar(false);
  documentsLink.classList.remove('active');
  chatMessages.replaceChildren(welcomeScreen);
  document.querySelectorAll('.chat-item').forEach(item=>item.classList.remove('active'));
  newChatBtn.classList.add('active');
  setWelcomeMessage();
  setWelcomeMode(true);
  document.title='Socra';
  if(skipPush!==true&&(location.pathname!=='/app.html'||location.search||location.hash))history.pushState({},'','/app.html');
}

async function ensureChat(){
  if(currentChat)return currentChat;
  const route=navigation;
  if(creatingChat?.route===route)return await creatingChat.promise;
  const promise=(async()=>{
    const {data,error}=await sb.from('chats').insert({user_id:currentUser.id,title:'New Conversation'}).select().single();
    if(error)throw new Error('Could not create the chat. Try again.');
    chats.unshift(data);
    if(route===navigation){
      currentChat=data;
      newChatBtn.classList.remove('active');
      history.pushState({},'','/chat/'+data.id);
    }
    renderChatHistory();
    return data;
  })();
  creatingChat={route,promise};
  try{return await promise;}finally{if(creatingChat?.promise===promise)creatingChat=null;}
}

async function openChat(chatId,skipPush=false,{showBoard=true,boardOnly=false}={}){
  const chat=chats.find(item=>item.id===chatId);
  if(!chat||board.editing&&!await board.finishEdit())return;
  const route=++navigation;
  opening=true;
  setMobileSidebar(false);
  closeDocumentsViews();
  exitDocOnlyMode();
  documentsLink.classList.remove('active');
  currentChat=chat;
  resetWorkspace();
  chatMessages.replaceChildren();
  setWelcomeMode(false);
  newChatBtn.classList.remove('active');
  document.querySelectorAll('.chat-item').forEach(item=>item.classList.toggle('active',item.dataset.chatId===chatId));
  document.title=chat.title||'Socra';
  if(!skipPush)history.pushState({},'','/chat/'+chatId);
  try{
    const [messages,workspace,files]=await Promise.all([
      readChatMessages(chatId),
      sb.from('workspace_documents').select('id,chat_id,title,updated_at').eq('chat_id',chatId).maybeSingle(),
      assets.list(chatId)
    ]);
    if(route!==navigation)return;
    if(workspace.error)throw workspace.error;
    const byId=new Map(files.map(file=>[file.id,file]));
    for(const message of messages){
      renderMessage(message.role,message.content,{...message,files:(message.asset_ids||[]).map(id=>byId.get(id)).filter(Boolean)});
    }
    if(workspace.data)await mountWhiteboard(workspace.data,files,showBoard);
    else if(!messages.length){chatMessages.append(welcomeScreen);setWelcomeMode(true);}
    if(route===navigation&&boardOnly)setBoardOnly();
  }catch{
    if(route===navigation)showToast('Could not load this chat. Open it again to retry.',true);
  }finally{
    if(route===navigation){opening=false;syncSendButtons();}
  }
}

async function readChatMessages(chatId){
  const messages=[];
  for(let start=0;;start+=250){
    const {data,error}=await sb.from('messages').select('*,sticky_placements:whiteboard_items!whiteboard_items_chat_id_reply_id_fkey(id,deleted)')
      .eq('chat_id',chatId).order('created_at').order('id').range(start,start+249);
    if(error)throw error;
    messages.push(...data);
    if(data.length<250)return messages;
  }
}

async function sendMessage(input){
  const draft=input.value;
  const content=draft.trim();
  if(isSending||opening||(!content&&!queued.length))return;
  const editRoute=navigation;
  if(board.editing&&(!await board.finishEdit()||editRoute!==navigation||isSending))return;
  const scope=getBoardContext();
  if(scope.mode!=='off'&&(board.busy||board.loading)){
    showToast('Wait for the whiteboard to finish saving.',true);
    return;
  }
  const route=navigation;
  const files=[...queued];
  let userMessage, pending;
  isSending=true;
  renderQueued();
  syncSendButtons();
  try{
    const chat=await ensureChat();
    if(route!==navigation)return;
    for(const entry of files)if(!entry.asset)entry.asset=await assets.upload(chat.id,entry.file);
    const {data,error}=await sb.from('messages').insert({
      chat_id:chat.id,role:'user',content,asset_ids:files.map(entry=>entry.asset.id)
    }).select().single();
    if(error)throw new Error('Could not save your message. Try again.');
    userMessage=data;
    if(route===navigation){
      const focusChat=welcomeScreen.contains(document.activeElement);
      if(input===welcomeComposerInput){
        if(!composerInput.value||composerInput.value===draft)composerInput.value=input.value===draft?'':input.value;
        input.value='';
      }else if(input.value===draft)input.value='';
      resetComposer({keepText:true});
      welcomeScreen.remove();
      $('socra-chat-start')?.remove();
      setWelcomeMode(false);
      autoResizeComposer();
      if(focusChat)composerInput.focus({preventScroll:true});
      renderMessage('user',content,{...data,files:files.map(entry=>entry.asset)});
      pending=showLoadingIndicator();
    }
    const updatedAt=new Date().toISOString();
    sb.from('chats').update({updated_at:updatedAt}).eq('id',chat.id).then(({error})=>{
      if(!error)chat.updated_at=updatedAt;
    });
    await completeTurn(chat,userMessage.id,scope,route);
  }catch(error){
    if(route===navigation){
      showToast(error.message||'Socra could not reply. Try again.',true);
      if(userMessage)showRetry(currentChat,userMessage.id,scope,route);
    }
  }finally{
    pending?.remove();
    isSending=false;
    syncSendButtons();
    renderQueued();
  }
}

async function completeTurn(chat,turnId,scope,route){
  const response=await aiClient.sendTurn(chat.id,turnId,scope);
  if(route===navigation&&!$('message-'+response.id))renderMessage('assistant',response.content,response);
  if(response.metrics&&!response.replayed)await metricsManager.saveMetrics(response.metrics,chat.id);
  if(response.title&&chat.title==='New Conversation'){
    const {error}=await sb.from('chats').update({title:response.title}).eq('id',chat.id);
    if(!error){chat.title=response.title;renderChatHistory();if(route===navigation)document.title=response.title;}
  }
}

function showRetry(chat,turnId,scope,route){
  const {element,button}=SocraBoardUI;
  const row=element('div','socra-message-extras');
  const retry=button('Retry Socra’s reply',async()=>{
    if(isSending||route!==navigation)return;
    isSending=retry.disabled=true;
    syncSendButtons();
    const pending=showLoadingIndicator();
    try{await completeTurn(chat,turnId,scope,route);row.remove();}
    catch(error){if(route===navigation)showToast(error.message,true);}
    finally{pending.remove();isSending=retry.disabled=false;syncSendButtons();}
  },'board-button');
  row.append(retry);
  chatMessages.append(row);
  row.scrollIntoView({block:'nearest'});
}

function markdownHtml(source){
  if(!window.DOMPurify?.isSupported||!window.marked)return escapeHtml(source);
  const maths=new Map();
  const saveMath=(match,formula,displayMode)=>{
    if(!window.katex)return match;
    try{
      const key='SOCRA'+crypto.randomUUID().replaceAll('-','')+'MATH';
      maths.set(key,katex.renderToString(formula.trim(),{displayMode,throwOnError:false}));
      return key;
    }catch{return match;}
  };
  // Protect code and math from Markdown escaping before sanitizing the HTML.
  const protectedText=source.replace(/(^[ \t]*(?:\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*(?:\x60{3,}|~{3,})[^\n]*$|\x60+[^\n]*?\x60+)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?![\s$])([^\n]+?)(?<![\s$])\$(?!\$)/gm,
    (match,code,display,displayDollars,inline,inlineDollars)=>code||saveMath(match,display??displayDollars??inline??inlineDollars,display!=null||displayDollars!=null));
  const root=document.createElement('div');
  root.append(DOMPurify.sanitize(marked.parse(protectedText),{
    RETURN_DOM_FRAGMENT:true,FORBID_TAGS:['style','form','iframe','object','embed']
  }));
  if(maths.size){
    const pattern=/(SOCRA[a-f0-9]{32}MATH)/g;
    const textNodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const nodes=[];
    while(textNodes.nextNode())nodes.push(textNodes.currentNode);
    for(const node of nodes){
      const parts=node.data.split(pattern);
      if(parts.length===1)continue;
      const resolved=document.createDocumentFragment();
      for(const part of parts){
        const html=maths.get(part);
        if(!html){resolved.append(part);continue;}
        const template=document.createElement('template');
        template.innerHTML=html;
        resolved.append(template.content);
      }
      node.replaceWith(resolved);
    }
  }
  return root.innerHTML;
}

function renderMessage(role,content,record={}){
  const msg=document.createElement('div');msg.className=`message ${role}`;
  if(record.id){msg.id='message-'+record.id;msg.tabIndex=-1;}
  const roleLabel=role==='user'?'You':'Socra';
  // Strip leaked chat-template tokens + analysis/CoT leakage + metrics/title blocks
  let cleaned=content
    .replace(/[\s\S]*<\|message\|>/g,'')      // remove everything before the last <|message|> tag
    .replace(/<\|[^|]*\|>/g,'');               // remove any remaining control tokens
  // Strip analysis/chain-of-thought leakage: keep only the last paragraph before METRICS
  const metricsIdx=cleaned.indexOf('<!--METRICS');
  if(metricsIdx!==-1){
    let beforeMetrics=cleaned.substring(0,metricsIdx).trim();
    const paragraphs=beforeMetrics.split(/\n\n+/).filter(p=>p.trim().length>0);
    if(paragraphs.length>1){
      const firstPara=paragraphs[0].toLowerCase();
      const analysisIndicators=['need to','need need','determine','metrics','title','add hidden','respond with','thus','so ask','provide question','not answer','maybe','should','will include','let me','i should','i will','i think','i need','going to','plan to','first,','next,','now need','include metrics','block and title'];
      const looksLikeAnalysis=analysisIndicators.some(phrase=>firstPara.includes(phrase));
      if(looksLikeAnalysis){
        beforeMetrics=paragraphs[paragraphs.length-1];
      }
    }
    cleaned=beforeMetrics+'\n\n'+cleaned.substring(metricsIdx);
  }
  const rawMarkdown=cleaned
    .replace(/<!--METRICS{[\s\S]*?}-->/g,'')  // remove metrics blocks
    .replace(/<!--TITLE:.+?-->/g,'')          // remove title blocks
    .trim();
  let rendered;
  try{
    let processed=rawMarkdown;
    // Strip intervention-type labels from raw markdown BEFORE rendering.
    const interventionTypes='Clarifying Question|Recall Prompt|Assumption Challenge|Counterexample|Hint|Reflection Prompt|Step Verification|Analogy|Error Identification';
    // Line-level: matches labels on their own line (## Heading, **Bold Label**, plain text)
    const intvLineRe=new RegExp('^[ \\t]*(#{1,6}[ \\t]*)?(\\*{1,2}|_{1,2})?[ \\t]*('+interventionTypes+')[ \\t]*(\\2)?[ \\t]*$','gim');
    processed=processed.replace(intvLineRe,'');
    // Inline: matches labels embedded in text like ...text.**Reflection Prompt**
    const intvInlineRe=new RegExp('[ \\t]*(\\*{1,2}|_{1,2})('+interventionTypes+')\\1[ \\t]*','gi');
    processed=processed.replace(intvInlineRe,' ');
    rendered=markdownHtml(processed);
  }catch{rendered=escapeHtml(rawMarkdown);}
  const copyIcon='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
  const copyCls=role==='user'?'msg-copy-btn hover-reveal':'msg-copy-btn always-show';
  msg.innerHTML=`<div class="message-role">${roleLabel}</div><div class="message-bubble">${rendered}</div><button class="${copyCls}" title="Copy">${copyIcon}</button>`;
  // DOM-level safety net: remove any element whose text content is solely an intervention label
  const bubble=msg.querySelector('.message-bubble');
  if(bubble){
    const intvLabels=/^(Clarifying Question|Recall Prompt|Assumption Challenge|Counterexample|Hint|Reflection Prompt|Step Verification|Analogy|Error Identification)$/i;
    bubble.querySelectorAll('h1,h2,h3,h4,h5,h6,p').forEach(el=>{
      if(intvLabels.test(el.textContent.trim()))el.remove();
    });
    // Apply syntax highlighting + language label to code blocks
    enhanceCodeBlocks(bubble);
  }
  const copyBtn=msg.querySelector('.msg-copy-btn');
  if(copyBtn){
    const checkIcon='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    copyBtn.addEventListener('click',async()=>{
      try{await navigator.clipboard.writeText(rawMarkdown);}catch(e){const ta=document.createElement('textarea');ta.value=rawMarkdown;ta.style.cssText='position:fixed;opacity:0';document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();}
      copyBtn.innerHTML=checkIcon;copyBtn.classList.add('copied');
      setTimeout(()=>{copyBtn.innerHTML=copyIcon;copyBtn.classList.remove('copied');},2000);
    });
  }
  renderMessageExtras(msg,record);
  chatMessages.appendChild(msg);chatMessages.scrollTop=chatMessages.scrollHeight;
}

function showLoadingIndicator(){
  const el=document.createElement('div');el.className='ai-loading';
  // Cubic approximation of a Bernoulli lemniscate.
  const infinity=`M65 20
    C65 25.06 60.55 29.24 56.09 30.05 C51.64 30.86 47.51 29.24 44.29 27.18 C41.07 25.11 38.53 22.53 36 20
    C33.47 17.47 30.93 14.89 27.71 12.82 C24.49 10.76 20.36 9.14 15.91 9.95 C11.45 10.76 7 14.94 7 20
    C7 25.06 11.45 29.24 15.91 30.05 C20.36 30.86 24.49 29.24 27.71 27.18 C30.93 25.11 33.47 22.53 36 20
    C38.53 17.47 41.07 14.89 44.29 12.82 C47.51 10.76 51.64 9.14 56.09 9.95 C60.55 10.76 65 14.94 65 20 Z`;
  // Shorter, brighter strokes share a leading edge to form one tapered trail.
  const trail=[
    [1,0.75,0.13], [0.84,1.05,0.22], [0.68,1.35,0.31], [0.52,1.65,0.43],
    [0.36,1.95,0.57], [0.20,2.25,0.73], [0.09,2.6,0.9]
  ].map(([share,width,opacity])=>
    `<use class="ai-thinking-glow" href="#ai-thinking-path" style="--trail-share:${share}" stroke-width="${width}" opacity="${opacity}"/>`
  ).join('');
  el.innerHTML=`<div class="ai-loading-bubble">
    <svg class="ai-thinking-symbol" viewBox="0 0 72 40" width="72" height="40" aria-hidden="true" focusable="false">
      <defs><path id="ai-thinking-path" d="${infinity}" pathLength="100"/></defs>
      <use class="ai-thinking-track" href="#ai-thinking-path"/>
      <g class="ai-thinking-trail">${trail}</g>
    </svg>
    <span class="ai-loading-text" role="status">Socra is thinking</span>
  </div>`;
  chatMessages.appendChild(el);chatMessages.scrollTop=chatMessages.scrollHeight;return el;
}

function boardTitle(row){return row.title==='Untitled Document'?'Untitled Whiteboard':row.title;}

async function mountWhiteboard(data,files,visible){
  workspaceDoc=data;
  workspaceTitle.value=boardTitle(data);
  board.reset(data,files);
  if(visible)openWorkspacePanel();
  else reopenWorkspaceBtn.classList.remove('hidden');
  setWelcomeMode(false);
  welcomeScreen.remove();
  if(!chatMessages.childElementCount){
    const hint=SocraBoardUI.element('div','socra-chat-start','Ask Socra about what you’re working on.');
    hint.id='socra-chat-start';
    chatMessages.append(hint);
  }
  await board.refresh(true);
}

async function createWhiteboard(){
  if(opening)return;
  if(workspaceDoc){openWorkspacePanel();return;}
  const route=navigation;
  if(creatingBoard===route)return;
  creatingBoard=route;
  try{
    const chat=await ensureChat();
    if(route!==navigation)return;
    const {error}=await sb.from('workspace_documents').upsert({
      chat_id:chat.id,user_id:currentUser.id,title:'Untitled Whiteboard'
    },{onConflict:'chat_id',ignoreDuplicates:true});
    if(error)throw error;
    const [{data,error:readError},files]=await Promise.all([
      sb.from('workspace_documents').select('id,chat_id,title,updated_at').eq('chat_id',chat.id).single(),
      assets.list(chat.id)
    ]);
    if(readError)throw readError;
    if(route===navigation){
      await mountWhiteboard(data,files,true);
      syncSendButtons();
    }
  }catch{if(route===navigation)showToast('Could not open the whiteboard. Try again.',true);}
  finally{if(creatingBoard===route)creatingBoard=null;}
}

function openWorkspacePanel(){
  if(!workspaceDoc)return;
  workspacePanel.classList.remove('hidden');
  reopenWorkspaceBtn.classList.add('hidden');
  chatPanel.classList.add('workspace-open');
  board.show();
  autoResizeComposer();
  syncBoardContext();
}

function closeWorkspacePanel(){
  workspacePanel.classList.add('hidden');
  reopenWorkspaceBtn.classList.toggle('hidden',!workspaceDoc);
  chatPanel.classList.remove('workspace-open');
  autoResizeComposer();
  syncBoardContext();
}

function closeDocumentsViews(){
  documentsView.classList.add('hidden');
  $('workspace-chat-split').classList.remove('hidden');
}

async function openDocumentsView(skipPush=false){
  if(board.editing&&!await board.finishEdit())return;
  const route=++navigation;
  opening=false;
  setMobileSidebar(false);
  exitDocOnlyMode();
  $('workspace-chat-split').classList.add('hidden');
  documentsView.classList.remove('hidden');
  reopenWorkspaceBtn.classList.add('hidden');
  documentsLink.classList.add('active');
  newChatBtn.classList.remove('active');
  document.querySelectorAll('.chat-item').forEach(item=>item.classList.remove('active'));
  if(!skipPush)history.pushState({},'',boardPath);
  document.title='Whiteboards — Socra';
  const {element,button}=SocraBoardUI;
  documentsList.replaceChildren(element('p','documents-loading','Loading your whiteboards…'));
  const {data,error}=await sb.from('workspace_documents').select('id,title,updated_at').order('updated_at',{ascending:false});
  if(route!==navigation)return;
  if(error||!data.length){
    documentsList.replaceChildren(element('p','documents-empty',error?'Could not load whiteboards. Open the list again to retry.':'Create a whiteboard from any chat.'));
    return;
  }
  const grid=element('div','documents-grid');
  for(const row of data){
    const card=button('',()=>openSingleWhiteboard(row.id),'document-card');
    card.append(element('strong','document-card-title',boardTitle(row)),
      element('span','document-card-meta',new Date(row.updated_at).toLocaleDateString(undefined,{dateStyle:'medium'})));
    grid.append(card);
  }
  documentsList.replaceChildren(grid);
}

function closeDocumentsView(){
  if(currentChat)openChat(currentChat.id,false,{showBoard:!workspacePanel.classList.contains('hidden')});
  else createNewChat();
}

async function openSingleWhiteboard(id,skipPush=false){
  if(board.editing&&!await board.finishEdit())return;
  const route=++navigation;
  const {data,error}=await sb.from('workspace_documents').select('id,chat_id').eq('id',id).maybeSingle();
  if(route!==navigation)return;
  if(error||!data){
    await openDocumentsView(skipPush);
    showToast('This whiteboard could not be opened.',true);
    return;
  }
  if(!chats.some(chat=>chat.id===data.chat_id))await loadChats();
  if(route!==navigation)return;
  if(!skipPush)history.pushState({},'',boardPath+'/'+id);
  await openChat(data.chat_id,true,{showBoard:true,boardOnly:true});
}

function setBoardOnly(){
  if(!workspaceDoc)return;
  $('workspace-chat-split').classList.add('doc-only-mode');
  $('show-chat-btn').style.display='';
  closeWorkspace.title='Back to whiteboards';
  document.title=boardTitle(workspaceDoc)+' — Socra';
  board.fit();
}

function exitDocOnlyMode(){
  $('workspace-chat-split').classList.remove('doc-only-mode');
  $('show-chat-btn').style.display='none';
  closeWorkspace.title='Close workspace';
}

function showChatFromBoard(){
  if(!$('workspace-chat-split').classList.contains('doc-only-mode'))return;
  exitDocOnlyMode();
  if(currentChat){
    history.pushState({},'','/chat/'+currentChat.id);
    document.title=currentChat.title||'Socra';
  }
  board.fit();
  autoResizeComposer();
}

function getBoardContext(){
  const ids=board?[...board.selected]:[];
  if(!workspaceDoc||scopeMode==='off'||scopeMode==='selected'&&!ids.length)return {mode:'off'};
  return scopeMode==='all'?{mode:'all'}:{mode:'selected',ids};
}

function syncBoardContext(){
  $('board-context-tools').hidden=!workspaceDoc;
  const count=board?.selected.size||0;
  const hasItems=!!board?.active().length;
  if((!count&&scopeMode==='selected')||(!hasItems&&scopeMode==='all'))scopeMode='off';
  $('board-context-all').disabled=!hasItems||!!board?.loading;
  $('board-context-selected').textContent=count?'Use selection ('+count+')':'Use selection';
  $('board-context-selected').disabled=!count;
  $('board-context-selected').setAttribute('aria-pressed',String(scopeMode==='selected'));
  $('board-context-all').setAttribute('aria-pressed',String(scopeMode==='all'));
}

function askAboutSelection(){
  scopeMode='selected';
  showChatFromBoard();
  syncBoardContext();
  composerInput.focus();
}

function jumpToReply(id){
  showChatFromBoard();
  const reply=$('message-'+id);
  if(!reply){showToast('This reply is no longer available.',true);return;}
  reply.scrollIntoView({block:'center'});
  reply.focus({preventScroll:true});
  reply.classList.add('socra-reply-focus');
  setTimeout(()=>reply.classList.remove('socra-reply-focus'),2200);
}

function renderMessageExtras(node,record){
  const {element,button,plotCard,validPlot}=SocraBoardUI;
  const extras=element('div','socra-message-extras');
  const pin=async action=>{
    const route=navigation;
    await createWhiteboard();
    if(route===navigation&&workspaceDoc)await action();
  };
  for(const file of record.files||[]){
    const group=element('div','socra-file-wrap');
    const control=button('Pin to board',()=>pin(()=>board.addFiles([file])),'board-button');
    control.setAttribute('aria-label','Pin '+file.name+' to board');
    group.append(assets.chip(file),control);
    extras.append(group);
  }
  if(validPlot(record.plot)){
    const plot = plotCard(record.plot,{onLayout:()=>{
      if(node.isConnected&&node===chatMessages.lastElementChild)chatMessages.scrollTop=chatMessages.scrollHeight;
    }});
    extras.append(plot,button('Pin graph to board',()=>pin(()=>board.addPlot(record.plot)),'board-button'));
  }
  const suggestion = renderStickySuggestion(record);
  if(suggestion)extras.append(suggestion);
  if(Array.isArray(record.board_sources)&&record.board_sources.length){
    const panel=element('details','socra-source-list');
    const chips=element('div');
    panel.append(element('summary','','Context shared with Socra'),chips);
    for(const source of record.board_sources){
      if(!source||typeof source.title!=='string')continue;
      const name=source.title+(Array.isArray(source.pages)&&source.pages.length?' · p. '+source.pages.join(', '):'');
      if(source.itemId)chips.append(button(name,()=>{
        openWorkspacePanel();
        if(!board.focusItem(source.itemId))showToast('This whiteboard item is no longer available.',true);
      },'board-button'));
      else chips.append(element('span','board-button',name));
    }
    extras.append(panel);
  }
  if(extras.childElementCount)node.append(extras);
}

function renderStickySuggestion(record){
  const suggestion=record.sticky_suggestion;
  const source=record.board_sources?.find?.(entry=>entry?.itemId===suggestion?.anchorId);
  if(!source||typeof suggestion?.text!=='string'||!suggestion.text.trim()||!record.id)return null;
  const {element,button}=SocraBoardUI;
  const card=element('section','socra-sticky-suggestion');
  const title=element('strong','','Suggested sticky');
  const target=element('span','socra-sticky-target','For '+source.title);
  const preview=element('div','socra-sticky-preview');
  preview.innerHTML=markdownHtml(suggestion.text);
  const status=element('span','socra-sticky-status');
  status.setAttribute('role','status');
  const existing=record.sticky_placements?.[0];
  let placedId=existing&&!existing.deleted?existing.id:null;
  let dismissed=!!existing?.deleted;
  const action=button(placedId?'Show sticky':'Place sticky',async()=>{
    const route=navigation;
    if(board.editing&&!await board.finishEdit()||route!==navigation)return;
    action.disabled=true;
    status.textContent='';
    try{
      if(!placedId){
        const {data,error}=await sb.rpc('socra_place_sticky',{p_reply:record.id});
        if(error)throw error;
        if(route!==navigation)return;
        if(data?.status==='dismissed'){
          dismissed=true;
          status.textContent='Sticky dismissed.';
          return;
        }
        if(data?.status!=='placed'||!data.id){
          status.textContent='The shared card is no longer available.';
          return;
        }
        placedId=data.id;
        action.textContent='Show sticky';
      }
      openWorkspacePanel();
      if(!board.active().some(item=>item.id===placedId))await board.refresh();
      if(route!==navigation)return;
      if(!board.focusItem(placedId)){
        dismissed=true;
        status.textContent='Sticky is no longer on the board.';
      }
    }catch{
      if(route===navigation)status.textContent='Could not place the sticky. Try again.';
    }finally{action.disabled=dismissed;}
  },'board-button');
  if(dismissed)status.textContent='Sticky dismissed.';
  action.hidden=dismissed;
  card.append(title,target,preview,action,status);
  return card;
}

let fileBoardId;
function pickFiles(toBoard=false){
  if(isSending&&!toBoard)return;
  fileBoardId=toBoard?workspaceDoc?.id:null;
  $('socra-file-input').click();
}

function syncSendButtons(){
  setSendDisabled(isSending||opening||(!composerInput.value.trim()&&!queued.length));
  welcomeSendBtn.disabled=isSending||opening||(!welcomeComposerInput.value.trim()&&!queued.length);
}

function renderQueued(){
  const {element,button}=SocraBoardUI;
  for(const list of attachmentLists){
    list.replaceChildren();
    for(const entry of queued){
      const group=element('span','socra-file-wrap');
      const chip=element('span','socra-file-chip');
      if(entry.url){
        const thumb=element('img','socra-file-thumb');
        thumb.alt='';
        thumb.src=entry.url;
        chip.append(thumb);
      }
      chip.append(element('span','socra-file-name',entry.file.name));
      const remove=button('×',()=>{
        if(entry.url)URL.revokeObjectURL(entry.url);
        queued=queued.filter(other=>other!==entry);
        renderQueued();
        syncSendButtons();
      },'board-button');
      remove.disabled=isSending;
      remove.setAttribute('aria-label','Remove '+entry.file.name);
      group.append(chip,remove);
      list.append(group);
    }
  }
}

function queueAttachments(files){
  if(isSending)return;
  for(const file of files){
    if(queued.length>=SocraBoardUI.MAX_CHAT_FILES){showToast('You can attach up to 4 files per message.',true);break;}
    try{
      const mime=assets.validate(file);
      queued.push({file,url:SocraBoardUI.imageTypes.includes(mime)?URL.createObjectURL(file):null});
    }catch(error){showToast(error.message,true);}
  }
  renderQueued();
  syncSendButtons();
}

function setupAttachments(){
  $('welcome-attach-file').addEventListener('click',()=>pickFiles());
  $('chat-attach-file').addEventListener('click',()=>pickFiles());
  $('welcome-whiteboard').addEventListener('click',createWhiteboard);
  for(const [id,mode] of [['board-context-selected','selected'],['board-context-all','all']]){
    $(id).addEventListener('click',()=>{
      scopeMode=scopeMode===mode?'off':mode;
      syncBoardContext();
    });
  }
  for(const input of [composerInput,welcomeComposerInput]){
    input.addEventListener('paste',event=>{
      const files=[...event.clipboardData.files];
      if(files.length)queueAttachments(files);
    });
  }
  $('socra-file-input').addEventListener('change',async event=>{
    const files=[...event.target.files];
    event.target.value='';
    if(!files.length)return;
    const id=fileBoardId;
    if(!id){queueAttachments(files);return;}
    if(workspaceDoc?.id!==id)return;
    const chatId=workspaceDoc.chat_id;
    const uploaded=[];
    showToast('Uploading files…');
    for(const file of files){
      try{uploaded.push(await assets.upload(chatId,file));}
      catch(error){showToast(error.message,true);}
    }
    if(!uploaded.length)return;
    if(workspaceDoc?.id===id&&await board.addFiles(uploaded))return;
    await assets.removeFiles(uploaded).catch(()=>{});
    await sb.from('socra_assets').delete().in('id',uploaded.map(file=>file.id));
    if(workspaceDoc?.id===id)showToast('Could not place the uploaded files. Try again.',true);
  });
}

function setupPlanSelector(){
  const btn=$('plan-selector-btn'),dropdown=$('plan-selector-dropdown');
  if(!btn||!dropdown)return;
  btn.addEventListener('click',e=>{
    e.stopPropagation();
    const isOpen=dropdown.classList.toggle('open');
    btn.setAttribute('aria-expanded',isOpen);
  });
  document.addEventListener('click',e=>{
    if(!e.target.closest('.plan-selector')){dropdown.classList.remove('open');btn.setAttribute('aria-expanded','false');}
  });
  // Locked plan options navigate to pricing
  dropdown.querySelectorAll('.plan-option.locked').forEach(opt=>{
    opt.addEventListener('click',()=>{
      window.location.href='/pricing.html';
    });
  });
}

function setupDocumentsEvents(){
  documentsLink.addEventListener('click',()=>openDocumentsView());
  documentsCloseBtn.addEventListener('click',closeDocumentsView);
  $('show-chat-btn').addEventListener('click',showChatFromBoard);
}

function setupWorkspaceResize(){
  const handle=$('workspace-resize');
  const stacked=matchMedia('(max-width: 1024px)');
  const preferred={vertical:58,horizontal:55};
  let orientation,space,min,max,value,grabOffset;

  const sync=()=>{
    if(!handle.offsetWidth||!handle.offsetHeight)return;
    const horizontal=stacked.matches;
    orientation=horizontal?'horizontal':'vertical';
    space=horizontal?workspaceSplit.clientHeight-handle.offsetHeight:workspaceSplit.clientWidth-handle.offsetWidth;
    if(space<=0)return;
    min=Math.min(38,Math.ceil((horizontal?170:300)*100/space));
    max=100-Math.min(38,Math.ceil((horizontal?190:320)*100/space));
    value=Math.min(max,Math.max(min,preferred[orientation]));
    workspaceSplit.style.setProperty('--whiteboard-size',space*value/100+'px');
    handle.setAttribute('aria-orientation',orientation);
    handle.setAttribute('aria-valuemin',min);
    handle.setAttribute('aria-valuemax',max);
    handle.setAttribute('aria-valuenow',Math.round(value));
  };
  const resize=next=>{
    preferred[orientation]=Math.min(max,Math.max(min,next));
    sync();
  };
  const offset=event=>{
    const rect=workspaceSplit.getBoundingClientRect();
    return orientation==='horizontal'?event.clientY-rect.top:event.clientX-rect.left;
  };

  handle.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary)return;
    sync();
    grabOffset=offset(event)-space*value/100;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-resizing');
  });
  handle.addEventListener('pointermove',event=>{
    if(handle.hasPointerCapture(event.pointerId))resize((offset(event)-grabOffset)*100/space);
  });
  handle.addEventListener('lostpointercapture',()=>handle.classList.remove('is-resizing'));
  handle.addEventListener('keydown',event=>{
    const [smaller,larger]=orientation==='horizontal'?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight'];
    const next={Home:min,End:max,[smaller]:value-5,[larger]:value+5}[event.key];
    if(typeof next!=='number')return;
    event.preventDefault();
    resize(next);
  });
  const observer=new ResizeObserver(sync);
  observer.observe(workspaceSplit);
  observer.observe(handle);
}

function setupEvents(){
  sidebarToggle.addEventListener('click',toggleSidebar);
  // Expanded sidebar: logo creates new chat
  sidebarLogoFull.addEventListener('click',e=>{e.preventDefault();createNewChat();});
  // Collapsed sidebar: small logo expands the sidebar
  sidebarLogoSmall.addEventListener('click',toggleSidebar);
  // Spotlight search — Mac Spotlight-style popup
  searchToggle.addEventListener('click',openSpotlight);
  setupSpotlight();
  setupSidebarTooltips();
  document.addEventListener('keydown',handleAppShortcut,{capture:true});
  newChatBtn.addEventListener('click',createNewChat);
  sendBtn.addEventListener('click',()=>sendMessage(composerInput));
  if(sendBtnAction)sendBtnAction.addEventListener('click',()=>sendMessage(composerInput));
  composerInput.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();sendMessage(composerInput);}});
  composerInput.addEventListener('input',()=>{autoResizeComposer(true);syncSendButtons();});
  // Welcome composer — same behavior, sends first message and switches to chat layout
  if(welcomeSendBtn)welcomeSendBtn.addEventListener('click',()=>sendMessage(welcomeComposerInput));
  if(welcomeComposerInput){
    welcomeComposerInput.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();sendMessage(welcomeComposerInput);}});
    welcomeComposerInput.addEventListener('input',()=>{autoResizeComposer(true);syncSendButtons();});
  }
  workspaceBtn.addEventListener('click',createWhiteboard);
  const workspaceBtnAction=$('workspace-btn-action');
  if(workspaceBtnAction)workspaceBtnAction.addEventListener('click',createWhiteboard);
  closeWorkspace.addEventListener('click',async()=>{
    if(board.editing&&!await board.finishEdit())return;
    // If in doc-only mode (opened from Documents view), go back to documents list
    if($('workspace-chat-split').classList.contains('doc-only-mode')){
      openDocumentsView();
    }else{
      closeWorkspacePanel();
    }
  });
  reopenWorkspaceBtn.addEventListener('click',createWhiteboard);
  workspaceTitle.addEventListener('change',async()=>{
    const workspace=workspaceDoc;
    if(!workspace)return;
    const title=workspaceTitle.value.trim()||'Untitled Whiteboard';
    const {error}=await sb.from('workspace_documents').update({title,updated_at:new Date().toISOString()}).eq('id',workspace.id);
    if(workspaceDoc!==workspace)return;
    if(error){showToast('Could not save the whiteboard title.',true);workspaceTitle.value=boardTitle(workspace);}
    else{workspace.title=title;workspaceTitle.value=title;}
  });
  // Welcome presets have been removed from the UI; keep this listener defensive in case the element reappears.
  if(welcomePresets)welcomePresets.addEventListener('click',e=>{const p=e.target.closest('.welcome-preset');if(p){
    const target=welcomeComposerInput&&chatPanel.classList.contains('welcome-active')?welcomeComposerInput:composerInput;
    target.value=p.dataset.prompt;autoResizeComposer();
    if(target===welcomeComposerInput){if(welcomeSendBtn)welcomeSendBtn.disabled=false;}else{setSendDisabled(false);}
    target.focus();
  }});
  $('profile-info').addEventListener('click',()=>{openSettings();});
  upgradeBtn.addEventListener('click',()=>window.location.href='/pricing.html');
  mobileMenuBtn.addEventListener('click',toggleSidebar);
  // Model selectors — main composer + welcome composer. Both share state via setSelectedModel().
  // Models: OpenRouter (active), OpenAI API (coming soon), Socra (coming soon)
  const selectors=[
    {btn:$('model-selector-btn'),dropdown:$('model-selector-dropdown'),label:$('model-selector-label')},
    {btn:$('welcome-model-selector-btn'),dropdown:$('welcome-model-selector-dropdown'),label:$('welcome-model-selector-label')}
  ].filter(s=>s.btn&&s.dropdown);
  let currentModel='srm1dev';
  function setSelectedModel(model,label){
    currentModel=model;
    selectors.forEach(({dropdown,label:labelEl})=>{
      if(labelEl)labelEl.textContent=label;
      dropdown.querySelectorAll('.model-option').forEach(o=>{
        o.classList.toggle('active',o.dataset.model===model);
      });
      dropdown.classList.remove('open');
    });
  }
  selectors.forEach(({btn,dropdown})=>{
    btn.addEventListener('click',e=>{
      e.stopPropagation();
      selectors.forEach(s=>{if(s.dropdown!==dropdown)s.dropdown.classList.remove('open');});
      dropdown.classList.toggle('open');
    });
    dropdown.querySelectorAll('.model-option').forEach(opt=>{
      opt.addEventListener('click',()=>{
        if(opt.classList.contains('locked')){
          dropdown.classList.remove('open');
          showToast('Coming soon!',false);
          return;
        }
        const label=opt.querySelector('strong').textContent;
        setSelectedModel(opt.dataset.model,label);
      });
    });
  });
  document.addEventListener('click',e=>{
    if(!e.target.closest('.model-selector'))selectors.forEach(s=>s.dropdown.classList.remove('open'));
  });
  setSelectedModel(currentModel,'SRM-1-dev');
}

function setWelcomeMessage(){
  // The wordmark is now a text-logo image (welcome-heading <img>) and the
  // subtitle is hidden, so there's nothing dynamic to set. Kept as a no-op
  // for back-compat with call sites that still invoke it.
}

// Toggle between welcome layout (centered wordmark + compact composer) and chat layout (full-width bottom composer)
function setWelcomeMode(active){
  const wasWelcome=chatPanel.classList.contains('welcome-active');
  const previous=wasWelcome?welcomeComposerInput:composerInput;
  const next=active?welcomeComposerInput:composerInput;
  const transfer=previous!==next&&!!previous.value&&!next.value;
  const selection=transfer?[previous.selectionStart,previous.selectionEnd,previous.selectionDirection]:null;
  const leavingFocusedWelcome=!active&&document.activeElement===welcomeComposerInput;
  if(transfer){
    next.value=previous.value;
    previous.value='';
  }
  chatPanel.classList.toggle('welcome-active',active);
  autoResizeComposer();
  if(active){
    chatMessages.scrollTop=0;
    next.focus({preventScroll:true});
  }else if(leavingFocusedWelcome){
    next.focus({preventScroll:true});
  }
  if(selection)next.setSelectionRange(...selection);
}

function autoResizeComposer(keepEndVisible=false){
  const input=chatPanel.classList.contains('welcome-active')?welcomeComposerInput:composerInput;
  if(!input.getClientRects().length)return;
  const scrollTop=input.scrollTop;
  input.style.height='32px';
  const height=input.scrollHeight;
  input.style.height=Math.min(120,Math.max(32,height))+'px';
  input.style.overflowY=height>120?'auto':'hidden';
  if(height>120)input.scrollTop=keepEndVisible&&input.selectionEnd===input.value.length?height:scrollTop;
}
function escapeHtml(t){const d=document.createElement('div');d.textContent=t;return d.innerHTML;}
function showToast(msg,isErr=false){const t=document.createElement('div');t.className='toast'+(isErr?' error':'');t.textContent=msg;toastContainer.appendChild(t);setTimeout(()=>{t.style.opacity='0';t.style.transform='translateX(20px)';t.style.transition='all 0.3s';setTimeout(()=>t.remove(),300);},4000);}
function setMobileSidebar(open){
  sidebar.classList.toggle('mobile-open',mobileSidebar.matches&&open);
  sidebar.inert=mobileSidebar.matches&&!open;
  mobileMenuBtn.setAttribute('aria-expanded',String(mobileSidebar.matches&&open));
}

function checkMobile(){
  mobileMenuBtn.style.display=mobileSidebar.matches?'flex':'none';
  if(mobileSidebar.matches)sidebar.classList.remove('collapsed');
  setMobileSidebar(false);
}

function toggleSidebar(){
  if(mobileSidebar.matches){
    const open=!sidebar.classList.contains('mobile-open');
    const restoreFocus=!open&&sidebar.contains(document.activeElement);
    setMobileSidebar(open);
    if(restoreFocus)mobileMenuBtn.focus({preventScroll:true});
    return;
  }
  const active=document.activeElement;
  const collapsed=sidebar.classList.toggle('collapsed');
  closeChatDropdown();
  if(collapsed&&(active===sidebarToggle||chatHistory.contains(active)&&!upgradeBtn.contains(active)))sidebarLogoSmall.focus({preventScroll:true});
  if(!collapsed&&active===sidebarLogoSmall)sidebarToggle.focus({preventScroll:true});
  $('sidebar-tooltip').hidden=true;
}

function setupSidebarTooltips(){
  const tooltip=$('sidebar-tooltip');
  const shortcut=tooltip.querySelector('kbd');
  let anchor,hideTimer;
  const hide=()=>{clearTimeout(hideTimer);tooltip.hidden=true;anchor=null;};
  const scheduleHide=()=>{clearTimeout(hideTimer);hideTimer=setTimeout(hide,150);};
  const show=control=>{
    if(!sidebar.classList.contains('collapsed')&&control!==searchToggle&&control!==sidebarToggle)return;
    clearTimeout(hideTimer);
    anchor=control;
    tooltip.querySelector('span').textContent=control.getAttribute('aria-label');
    const keys=control.getAttribute('aria-keyshortcuts');
    shortcut.hidden=!keys;
    shortcut.textContent=keys?.replace('Control','Ctrl').replaceAll('+',' + ')||'';
    const {right,top,height}=control.getBoundingClientRect();
    tooltip.hidden=false;
    const edge=sidebar.classList.contains('collapsed')?Math.max(right,sidebar.getBoundingClientRect().right):right;
    const left=Math.min(edge+8,window.innerWidth-tooltip.offsetWidth-8);
    const center=Math.max(tooltip.offsetHeight/2+8,Math.min(top+height/2,window.innerHeight-tooltip.offsetHeight/2-8));
    tooltip.style.left=left+'px';
    tooltip.style.top=center+'px';
  };
  for(const control of sidebar.querySelectorAll('[aria-label]')){
    control.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')show(control);});
    control.addEventListener('pointerleave',()=>{if(anchor===control&&!control.matches(':focus-visible'))scheduleHide();});
    control.addEventListener('focus',()=>{if(control.matches(':focus-visible'))show(control);});
    control.addEventListener('blur',()=>{if(anchor===control)scheduleHide();});
    control.addEventListener('click',hide);
  }
  tooltip.addEventListener('pointerenter',()=>clearTimeout(hideTimer));
  tooltip.addEventListener('pointerleave',hide);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
  window.addEventListener('resize',hide);
}

function handleAppShortcut(event){
  if(!event.ctrlKey||event.altKey||event.metaKey||event.isComposing||settingsPanel.classList.contains('open'))return;
  const key=event.key.toLowerCase();
  if(event.shiftKey?!['o','s'].includes(key):key!=='k')return;
  event.preventDefault();
  event.stopPropagation();
  if(event.repeat)return;
  if(key==='k'){openSpotlight();return;}
  if(spotlightState.open)closeSpotlight();
  if(key==='o')createNewChat();
  else toggleSidebar();
}

// ============================================
// Spotlight Search (Mac Spotlight-style popup)
// ============================================
const spotlightState={open:false,results:[],selectedIndex:0,previousFocus:null};

function openSpotlight(){
  if(spotlightState.open)return;
  spotlightState.open=true;
  spotlightState.previousFocus=document.activeElement;
  const popup=$('spotlight-popup'),overlay=$('spotlight-overlay'),input=$('spotlight-input');
  input.value='';
  filterSpotlightResults();
  overlay.classList.add('open');
  popup.classList.add('open');
  input.setAttribute('aria-expanded','true');
  document.body.style.overflow='hidden';
  input.focus({preventScroll:true});
}

function closeSpotlight(){
  if(!spotlightState.open)return;
  spotlightState.open=false;
  $('spotlight-popup').classList.remove('open');
  $('spotlight-overlay').classList.remove('open');
  $('spotlight-input').setAttribute('aria-expanded','false');
  document.body.style.overflow='';
  spotlightState.previousFocus?.focus({preventScroll:true});
  spotlightState.previousFocus=null;
}

function filterSpotlightResults(){
  const query=$('spotlight-input').value.trim().toLowerCase();
  const recency=chat=>Date.parse(chat.updated_at||chat.created_at)||0;
  const matches=chats.filter(chat=>!query||chat.title.toLowerCase().includes(query))
    .sort((a,b)=>recency(b)-recency(a));
  spotlightState.results=matches.slice(0,5);
  spotlightState.selectedIndex=0;
  renderSpotlightResults();
}

function renderSpotlightResults(){
  const input=$('spotlight-input');
  const resultsEl=$('spotlight-results');
  const results=spotlightState.results;
  if(!results.length){
    const query=input.value.trim();
    input.removeAttribute('aria-activedescendant');
    resultsEl.innerHTML=`<div class="spotlight-empty" role="status">${query?'No chats match your search.':'No chats yet. Start a new chat to begin.'}</div>`;
    return;
  }
  const icon='<svg class="spotlight-result-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
  resultsEl.innerHTML=results.map((chat,i)=>{
    const isSel=i===spotlightState.selectedIndex;
    return `<div class="spotlight-result${isSel?' selected':''}" id="spotlight-chat-${i}" role="option" aria-selected="${isSel}" data-index="${i}">${icon}<span class="spotlight-result-title">${escapeHtml(chat.title)}</span></div>`;
  }).join('');
  input.setAttribute('aria-activedescendant','spotlight-chat-'+spotlightState.selectedIndex);
}

function openSpotlightResult(index){
  const chat=spotlightState.results[index];
  if(!chat)return;
  closeSpotlight();
  openChat(chat.id);
}

function setupSpotlight(){
  const input=$('spotlight-input'),results=$('spotlight-results');
  $('spotlight-overlay').addEventListener('click',closeSpotlight);
  results.addEventListener('click',event=>{
    const option=event.target.closest('[role="option"]');
    if(option)openSpotlightResult(Number(option.dataset.index));
  });
  input.addEventListener('input',filterSpotlightResults);
  input.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();closeSpotlight();return;}
    if(e.key==='Tab'){e.preventDefault();return;}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      const count=spotlightState.results.length;
      if(count){
        const step=e.key==='ArrowDown'?1:-1;
        spotlightState.selectedIndex=(spotlightState.selectedIndex+step+count)%count;
        renderSpotlightResults();
        results.querySelector('.selected')?.scrollIntoView({block:'nearest'});
      }
      return;
    }
    if(e.key==='Enter'){
      e.preventDefault();
      openSpotlightResult(spotlightState.selectedIndex);
    }
  });
}

// Settings Panel Functions
function openSettings(){
  if(settingsPanel){
    settingsPanel.classList.add('open');
    settingsOverlay.classList.add('open');
    document.body.style.overflow='hidden';
    // Sync pickers with current localStorage values (source of truth)
    syncSettingsUI();
  }
}
function syncSettingsUI(){
  if(window.SocraTheme){
    const theme=SocraTheme.getTheme();
    const themeRadio=document.querySelector(`input[name="theme-radio"][value="${theme}"]`);
    if(themeRadio)themeRadio.checked=true;
    const accent=SocraTheme.getAccentColor();
    if(accentColorInput){
      if(accent){
        accentColorInput.value=accent;
      }else{
        const isDark=document.documentElement.getAttribute('data-theme')==='dark';
        accentColorInput.value=isDark?'#E8E6E1':'#252422';
      }
    }
  }
}
function closeSettings(){if(settingsPanel){settingsPanel.classList.remove('open');settingsOverlay.classList.remove('open');document.body.style.overflow='';}}
// ============================================
// Theme system: delegates to SocraTheme (shared in /js/theme.js)
// ============================================
function applyTheme(theme){
  if(window.SocraTheme)SocraTheme.applyTheme(theme);
}

async function setTheme(theme){
  applyTheme(theme);
  if(currentProfile)currentProfile.theme=theme;
  if(currentUser&&sb){
    try{await sb.from('profiles').update({theme}).eq('id',currentUser.id);}catch(e){console.error('Failed to save theme preference:',e);}
  }
}

async function setAccentColor(hex){
  if(window.SocraTheme){
    if(hex){
      localStorage.setItem('socra_accent',hex);
      SocraTheme.applyAccentColor(hex);
    }else{
      localStorage.removeItem('socra_accent');
      SocraTheme.applyAccentColor('');
    }
  }
  if(currentProfile)currentProfile.accent_color=hex||null;
  if(currentUser&&sb){
    try{await sb.from('profiles').update({accent_color:hex||null}).eq('id',currentUser.id);}catch(e){console.error('Failed to save accent color:',e);}
  }
}
function setupSettingsEvents(){
  if(settingsBtn)settingsBtn.addEventListener('click',e=>{e.stopPropagation();openSettings();});
  if(settingsClose)settingsClose.addEventListener('click',closeSettings);
  if(settingsOverlay)settingsOverlay.addEventListener('click',closeSettings);
  // Theme radio cards
  document.querySelectorAll('input[name="theme-radio"]').forEach(radio=>{
    radio.addEventListener('change',e=>{if(e.target.checked)setTheme(e.target.value);});
  });
  // Accent color picker
  if(accentColorInput)accentColorInput.addEventListener('input',e=>setAccentColor(e.target.value));
  if(accentResetBtn)accentResetBtn.addEventListener('click',()=>{
    setAccentColor('');
    if(accentColorInput){
      const isDark=document.documentElement.getAttribute('data-theme')==='dark';
      accentColorInput.value=isDark?'#E8E6E1':'#252422';
    }
  });
  // Settings section navigation
  document.querySelectorAll('.settings-nav-btn').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const section=btn.dataset.section;
      document.querySelectorAll('.settings-nav-btn').forEach(b=>b.classList.toggle('active',b===btn));
      document.querySelectorAll('.settings-section').forEach(s=>s.classList.toggle('active',s.id===`settings-section-${section}`));
    });
  });
  // Account section actions
  const viewProfile=$('settings-view-profile');
  if(viewProfile)viewProfile.addEventListener('click',()=>{closeSettings();window.location.href='/metrics.html';});
  const settingsLogout=$('settings-logout');
  if(settingsLogout)settingsLogout.addEventListener('click',async()=>{closeSettings();await sb.auth.signOut();window.location.href='/auth.html';});
  // Upgrade section action
  const upgrade=$('settings-upgrade');
  if(upgrade)upgrade.addEventListener('click',()=>{closeSettings();window.location.href='/pricing.html';});
  // ESC key to close
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&settingsPanel?.classList.contains('open'))closeSettings();});
}

if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
