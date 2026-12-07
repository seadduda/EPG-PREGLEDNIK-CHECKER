const state={channels:[],source:''};
const $=id=>document.getElementById(id);
const setStatus=(message,type='')=>{$('status').textContent=message;$('status').className=`status ${type}`};
const dateFromXml=value=>{if(!value)return null;const clean=value.trim().replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}).*$/,'$1-$2-$3T$4:$5:$6Z');const date=new Date(clean);return Number.isNaN(date.valueOf())?null:date};
const formatDate=date=>date?new Intl.DateTimeFormat('bs-BA',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(date):'—';
const text=(node,selector)=>node.querySelector(selector)?.textContent?.trim()||'';
function parseXml(xml){
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  if(doc.querySelector('parsererror'))throw new Error('XML fajl nije ispravan ili je oštećen.');
  const map=new Map();
  const addLanguage=(counts,language)=>counts.set(language,(counts.get(language)||0)+1);
  const mostCommonLanguage=counts=>[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0]?.[0]||'';
  [...doc.querySelectorAll('channel')].forEach(channel=>{const id=channel.getAttribute('id')||'';if(id)map.set(id,{id,name:text(channel,'display-name')||id,first:null,last:null,count:0,languageCounts:new Map(),programmes:[]})});
  [...doc.querySelectorAll('programme')].forEach(programme=>{
    const id=programme.getAttribute('channel')||'';const start=dateFromXml(programme.getAttribute('start'));const stop=dateFromXml(programme.getAttribute('stop'));
    const title=text(programme,'title');if(!id||!start||!title||/^no data$/i.test(title))return;let channel=map.get(id);if(!channel){channel={id,name:id,first:null,last:null,count:0,languageCounts:new Map(),programmes:[]};map.set(id,channel)}
    channel.first=!channel.first||start<channel.first?start:channel.first;channel.last=!channel.last||(stop||start)>channel.last?(stop||start):channel.last;channel.count++;
    const language=programme.querySelector('title[lang]')?.getAttribute('lang')?.trim().toLowerCase();if(language)addLanguage(channel.languageCounts,language);channel.programmes.push({start,stop:stop||start,title,description:text(programme,'desc')});
  });
  return [...map.values()].map(channel=>{const hours=channel.first&&channel.last?Math.max(0,(channel.last-channel.first)/36e5):0;channel.programmes.sort((a,b)=>a.start-b.start);const language=mostCommonLanguage(channel.languageCounts);return {...channel,languages:language?[language]:[],days:Math.round(hours/24*10)/10,hours}});
}
async function readFile(file){const buffer=await file.arrayBuffer();let bytes=new Uint8Array(buffer);if(file.name.toLowerCase().endsWith('.gz')||bytes[0]===31&&bytes[1]===139){if(!('DecompressionStream' in window))throw new Error('Vaš preglednik ne podržava čitanje GZ fajlova. Koristite najnoviji Chrome ili Edge.');const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));return await new Response(stream).text()}return new TextDecoder('utf-8').decode(bytes)}
const sourceListStorageKey='epg-checker-source-list';
function sourceLabel(source){try{return decodeURIComponent(new URL(source).pathname.split('/').pop()||'EPG URL')}catch{return source}}
function parseSourceList(value){
  const sources=[];
  value.split(/\r?\n/).forEach((line,index)=>{const entry=line.trim();if(!entry||entry.startsWith('#'))return;const separator=entry.indexOf('|');if(separator<1)throw new Error(`Red ${index+1}: koristite format Grupa | URL.`);const group=entry.slice(0,separator).trim();const url=entry.slice(separator+1).trim();if(!group||!url)throw new Error(`Red ${index+1}: nedostaje naziv grupe ili URL.`);let parsed;try{parsed=new URL(url)}catch{throw new Error(`Red ${index+1}: URL nije ispravan.`)}if(!['http:','https:'].includes(parsed.protocol))throw new Error(`Red ${index+1}: dozvoljeni su samo HTTP i HTTPS URL-ovi.`);sources.push({group,url})});
  if(!sources.length)throw new Error('Unesi barem jedan EPG izvor.');return sources;
}
async function fetchEpgXml(url){const requestUrl=location.protocol==='file:'?url:`/api/proxy?url=${encodeURIComponent(url)}`;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),90000);try{const response=await fetch(requestUrl,{signal:controller.signal});if(!response.ok)throw new Error((await response.text())||`Server je vratio grešku ${response.status}.`);const buffer=await response.arrayBuffer();const name=sourceLabel(url)||'EPG.xml';return await readFile(new File([buffer],name))}catch(error){if(controller.signal.aborted)throw new Error('Isteklo je čekanje odgovora nakon 90 sekundi.');throw error}finally{clearTimeout(timeout)}}
function tagSource(channels,group,keyPrefix){return channels.map(channel=>({...channel,key:`${keyPrefix}:${channel.id}`,sourceGroup:group}))}
async function loadContent(content,source,sourceGroup=sourceLabel(source)){$('progress').classList.remove('hidden');setStatus('Obrađujem EPG listu...');await new Promise(requestAnimationFrame);try{state.channels=tagSource(parseXml(content),sourceGroup,'single');state.source=source;render();setStatus(`Uspješno učitano: ${state.channels.length.toLocaleString('bs-BA')} kanala iz ${sourceGroup}.`,'success')}catch(error){setStatus(error.message||'Greška pri obradi EPG liste.','error')}finally{$('progress').classList.add('hidden')}}
async function loadMultipleSources(){
  let sources;try{sources=parseSourceList($('sourceListInput').value)}catch(error){setStatus(error.message,'error');return}
  const button=$('loadSourcesButton');button.disabled=true;$('progress').classList.remove('hidden');setStatus(`Preuzimam ${sources.length} EPG izvora...`);
  let storageError='';try{localStorage.setItem(sourceListStorageKey,$('sourceListInput').value)}catch(error){storageError=error.message||'nije moguće sačuvati listu'}
  const results=new Array(sources.length);let nextIndex=0;
  const worker=async()=>{while(nextIndex<sources.length){const index=nextIndex++;const source=sources[index];setStatus(`Preuzimam izvor ${index+1}/${sources.length}: ${source.group}...`);try{const xml=await fetchEpgXml(source.url);results[index]={source,channels:tagSource(parseXml(xml),source.group,`source-${index}`)}}catch(error){results[index]={source,error:error.message||'Nepoznata greška'}}}};
  try{
    await Promise.all(Array.from({length:Math.min(3,sources.length)},worker));
    const loaded=results.filter(result=>result&&result.channels);const failed=results.filter(result=>result&&result.error);
    if(!loaded.length)throw new Error(`Nijedan EPG izvor nije učitan. ${failed.map(result=>`${result.source.group}: ${result.error}`).join(' | ')}`);
    state.channels=loaded.flatMap(result=>result.channels);state.source=loaded.map(result=>result.source.group).join(', ');render();
    const messages=[`Učitano ${loaded.length}/${sources.length} izvora i ${state.channels.length.toLocaleString('bs-BA')} kanala.`];
    if(failed.length)messages.push(`Greške: ${failed.map(result=>`${result.source.group} — ${result.error}`).join('; ')}`);
    if(storageError)messages.push(`Lista nije sačuvana lokalno: ${storageError}`);
    setStatus(messages.join(' '),failed.length||storageError?'warning':'success');
  }catch(error){setStatus(error.message||'Nije moguće učitati EPG izvore.','error')}
  finally{$('progress').classList.add('hidden');button.disabled=false}
}
function updateSourceFilter(){const select=$('sourceFilter');const selected=select.value;const groups=[...new Set(state.channels.map(channel=>channel.sourceGroup))].sort((a,b)=>a.localeCompare(b,'bs'));select.innerHTML='<option value="">Sve EPG grupe</option>'+groups.map(group=>`<option value="${escapeHtml(group)}">${escapeHtml(group)}</option>`).join('');select.value=groups.includes(selected)?selected:''}
function render(){const channels=state.channels;const total=channels.reduce((sum,c)=>sum+c.count,0);const average=channels.length?channels.reduce((sum,c)=>sum+c.days,0)/channels.length:0;const longest=[...channels].sort((a,b)=>b.days-a.days)[0];$('results').classList.remove('hidden');$('channelCount').textContent=channels.length.toLocaleString('bs-BA');$('programmeCount').textContent=total.toLocaleString('bs-BA');$('averageDays').textContent=`${Math.round(average*10)/10} dana`;$('longestDays').textContent=longest?`${longest.days} dana`:'0 dana';$('longestChannel').textContent=longest?.name||'—';updateSourceFilter();updateTable()}
function updateTable(){const query=$('searchInput').value.toLowerCase().trim();const selectedGroup=$('sourceFilter').value;const sort=$('sortSelect').value;const rows=state.channels.filter(c=>(!selectedGroup||c.sourceGroup===selectedGroup)&&(c.name.toLowerCase().includes(query)||c.id.toLowerCase().includes(query)||c.sourceGroup.toLowerCase().includes(query)));rows.sort((a,b)=>sort==='days-desc'?b.days-a.days:sort==='days-asc'?a.days-b.days:sort==='programmes-desc'?b.count-a.count:a.name.localeCompare(b.name,'bs')||a.sourceGroup.localeCompare(b.sourceGroup,'bs'));$('visibleCount').textContent=`${rows.length.toLocaleString('bs-BA')} rezultata · klikni naziv ili dugme Preglednik za raspored`;$('emptyState').classList.toggle('hidden',rows.length!==0);$('channelTable').innerHTML=rows.map(c=>{const good=c.days>=3;return `<tr data-channel="${encodeURIComponent(c.key)}"><td><button type="button" class="channel-name" aria-label="Otvori raspored: ${escapeHtml(c.name)}">${escapeHtml(c.name)}</button><br><span class="date">${escapeHtml(c.id)}</span></td><td class="source-group">${escapeHtml(c.sourceGroup)}</td><td class="date">${formatDate(c.first)}</td><td class="date">${formatDate(c.last)}</td><td class="days ${good?'':'warn'}">${c.days} dana</td><td class="language">${c.languages.length?c.languages.map(escapeHtml).join(', '):'—'}</td><td><span class="badge ${good?'':'warn'}">${good?'Dobar pokrivač':'Kratak EPG'}</span></td><td><button type="button" class="button button-secondary channel-viewer" aria-label="Preglednik kanala: ${escapeHtml(c.name)}">Preglednik</button></td></tr>`}).join('')}
const escapeHtml=value=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[char]));
const formatDay=date=>new Intl.DateTimeFormat('bs-BA',{weekday:'long',day:'2-digit',month:'long',year:'numeric'}).format(date);
const formatTime=date=>new Intl.DateTimeFormat('bs-BA',{hour:'2-digit',minute:'2-digit'}).format(date);
function openDashboard(channel){
  $('dashboardChannel').textContent=channel.name;$('dashboardMeta').textContent=`${channel.sourceGroup} · ${channel.id} · ${channel.days} dana EPG podataka`;$('dashboardFrom').textContent=formatDate(channel.first);$('dashboardTo').textContent=formatDate(channel.last);$('dashboardCount').textContent=channel.count.toLocaleString('bs-BA');
  let currentDay='';$('programmeList').innerHTML=channel.programmes.map(programme=>{const day=formatDay(programme.start);const heading=day===currentDay?'':`<div class="programme-day">${escapeHtml(day)}</div>`;currentDay=day;return `${heading}<div class="programme-item"><div class="programme-time">${formatTime(programme.start)} — ${formatTime(programme.stop)}</div><div><div class="programme-title">${escapeHtml(programme.title)}</div>${programme.description?`<div class="programme-desc">${escapeHtml(programme.description)}</div>`:''}</div></div>`}).join('')||'<div class="no-programmes">Za ovaj kanal nema programa.</div>';
  $('dashboardBackdrop').classList.remove('hidden');$('channelDashboard').classList.add('open');$('channelDashboard').setAttribute('aria-hidden','false');
}
function closeDashboard(){$('channelDashboard').classList.remove('open');$('channelDashboard').setAttribute('aria-hidden','true');setTimeout(()=>$('dashboardBackdrop').classList.add('hidden'),250)}
async function loadSelected(file){if(!file)return;$('selectedFile').textContent=`Odabran fajl: ${file.name}`;$('selectedFile').classList.remove('hidden');try{await loadContent(await readFile(file),file.name)}catch(error){setStatus(error.message||'Fajl nije moguće učitati.','error')}}
document.querySelectorAll('.tab').forEach(tab=>tab.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));tab.classList.add('active');$(`${tab.dataset.tab}Panel`).classList.add('active')}));
try{$('sourceListInput').value=localStorage.getItem(sourceListStorageKey)||''}catch(error){setStatus(`Nije moguće pročitati sačuvane EPG izvore: ${error.message}`,'error')}
$('fileInput').addEventListener('change',event=>loadSelected(event.target.files[0]));
$('dropzone').addEventListener('dragover',event=>{event.preventDefault();$('dropzone').style.borderColor='var(--accent)'});
$('dropzone').addEventListener('dragleave',()=>{$('dropzone').style.borderColor=''});
$('dropzone').addEventListener('drop',event=>{event.preventDefault();$('dropzone').style.borderColor='';loadSelected(event.dataTransfer.files[0])});
$('loadUrlButton').addEventListener('click',async()=>{const url=$('urlInput').value.trim();if(!url){setStatus('Unesite URL do EPG liste.','error');return}try{setStatus('Preuzimam EPG sa URL-a...');await loadContent(await fetchEpgXml(url),url,sourceLabel(url))}catch(error){const hint=location.protocol==='file:'?' Pokrenite aplikaciju preko EPG Checker prečice na Desktopu.':'';setStatus(`URL nije moguće učitati: ${error.message}.${hint}`,'error')}});
$('loadSourcesButton').addEventListener('click',loadMultipleSources);
$('urlInput').addEventListener('keydown',event=>{if(event.key==='Enter')$('loadUrlButton').click()});
$('searchInput').addEventListener('input',updateTable);$('sourceFilter').addEventListener('change',updateTable);$('sortSelect').addEventListener('change',updateTable);
$('channelTable').addEventListener('click',event=>{const row=event.target.closest('tr[data-channel]');if(!row)return;const channel=state.channels.find(item=>item.key===decodeURIComponent(row.dataset.channel));if(channel)openDashboard(channel)});
$('closeDashboard').addEventListener('click',closeDashboard);$('dashboardBackdrop').addEventListener('click',closeDashboard);document.addEventListener('keydown',event=>{if(event.key==='Escape')closeDashboard()});
$('clearButton').addEventListener('click',()=>{state.channels=[];$('results').classList.add('hidden');$('selectedFile').classList.add('hidden');$('fileInput').value='';$('urlInput').value='';updateSourceFilter();setStatus('Spreman za učitavanje EPG liste.')});
$('demoButton').addEventListener('click',async()=>{try{const response=await fetch('sample.xml');await loadContent(await response.text(),'ugrađeni primjer')}catch(error){const demo='<?xml version="1.0"?><tv><channel id="demo.one"><display-name>Demo Sport</display-name></channel><channel id="demo.two"><display-name>Demo Cinema</display-name></channel><programme channel="demo.one" start="20261007060000 +0000" stop="20261010060000 +0000"><title>Sportski program</title></programme><programme channel="demo.two" start="20261008080000 +0000" stop="20261009080000 +0000"><title>Filmski program</title></programme></tv>';await loadContent(demo,'ugrađeni primjer')}});
