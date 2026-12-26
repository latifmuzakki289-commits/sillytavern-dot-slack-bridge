// Installable UI extension; deliberately has no Slack credentials or direct Slack access.
(() => {
  const mount=()=>{
    const root=document.querySelector('#extensions_settings2')||document.querySelector('#extensions_settings');
    if(!root||document.getElementById('dot-slack-bridge-panel'))return;
    const panel=document.createElement('details');panel.id='dot-slack-bridge-panel';
    const title=document.createElement('summary');title.textContent='Dot Slack Bridge (one-turn test)';
    const note=document.createElement('p');note.textContent='Transport server runs locally and must be started separately or installed as a SillyTavern server plugin. No Slack tokens in the browser.';
    const url=document.createElement('p');url.textContent='Chat Completion → Custom (OpenAI-compatible): http://127.0.0.1:8771/v1 · model dot-gpt-6.2-astra-ultra';
    const button=document.createElement('button');button.type='button';button.textContent='Check server plugin';
    const status=document.createElement('p');status.textContent='Not checked.';
    button.addEventListener('click',async()=>{
      status.textContent='Checking…';
      try{
        const ctx=window.SillyTavern?.getContext?.();
        const r=await fetch('/api/plugins/dot-slack-bridge/status',{headers:ctx?.getRequestHeaders?.()||{}});
        if(!r.ok)throw Error();
        const d=await r.json();status.textContent=d.state+' · '+d.mode+' · port '+d.port;
      }catch{status.textContent='Server plugin not detected. Standalone mode can still be configured in API Connections.';}
    });
    panel.append(title,note,url,button,status);root.append(panel);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
