const {createApp,ref,computed,watch,nextTick,onMounted,onUnmounted}=Vue;
const {lang,t,translateOptions,setDocument}=ESG_I18N;
const SECTORS={'Internet Media & Services':'互联网媒体与服务','Telecommunication Services':'电信服务','Semiconductors':'半导体','Hardware':'硬件','Software & IT Services':'软件与 IT 服务','Electronic Manufacturing Services & Original Design Manufacturing':'电子制造与 ODM'};
const COLORS=['#2461cc','#008675','#7951c2','#d37322','#1689aa','#b88500'];
const fmt=v=>v===null||v===undefined?t('未披露'):Number(v).toLocaleString(lang.value==='en'?'en-GB':lang.value==='yue'?'zh-HK':'zh-CN',{maximumFractionDigits:2});
const companyName=c=>c?(lang.value==='en'?(c.english||c.name):c.name):'';
const sectorName=s=>t(SECTORS[s]||s);
const sourceName=k=>({water:'总取水量',energy:'总能源消耗量',carbon:'运营碳排放（S1+S2）'})[k]||k;
createApp({setup(){
const user=ref(null),ready=ref(false),page=ref(0),year=ref(2025),catalog=ref({companies:[],years:[],fields:{},policy:{}}),overview=ref(null),busy=ref(0),error=ref(''),authMode=ref('login'),email=ref(''),password=ref(''),selected=ref([]),fields=ref(['water','energy','carbon']),detail=ref(null),comparison=ref([]),industry=ref(''),query=ref(''),x=ref('energy'),y=ref('water'),logScale=ref(false),revenueCompany=ref(''),history=ref([]),frame=ref(2025),playing=ref(false);
const titles=['行业概览','企业对比','环境绩效地图','绿色转型轨迹','时间气泡实验室','绩效变化率','行业转型结构','增长与环境脱钩'];
let charts=[],revision=0,detailRevision=0,compareRevision=0,historyRevision=0,playTimer;
const nameOrder=new Intl.Collator('zh-Hans-u-co-pinyin',{numeric:true,sensitivity:'base',ignorePunctuation:true})
function byCompanyName(a,b){
 return nameOrder.compare(t(companyName(a)),t(companyName(b)))||a.code.localeCompare(b.code)
}
const optionsForYear=computed(()=>companies.value.filter(c=>c.years.includes(year.value)))
function toggleCompare(code){
 compareRevision++
 if(selected.value.includes(code)){
  selected.value=selected.value.filter(v=>v!==code)
  comparison.value=[]
 }else add(code)
}
const companies=computed(()=>catalog.value.companies.filter(c=>(!industry.value||c.industry===industry.value)&&(!query.value||`${companyName(c)} ${t(companyName(c))} ${c.english} ${c.code}`.toLowerCase().includes(query.value.toLowerCase()))&&(!(page.value===1||page.value===2)||!compareCurrency.value||c.revenue_currencies?.[year.value]===compareCurrency.value)).sort(byCompanyName));
const industries=computed(()=>[...new Set(catalog.value.companies.map(c=>c.industry))]);
const numericFields=computed(()=>focusOptions.value);
const label=k=>({recycle:L('循环利用水量','循環用水量','Recycled water'),reuse:L('水循环利用率','水循環利用率','Water recycling rate'),nh:L('氨氮','氨氮','Ammonia nitrogen'),tp:L('总磷','總磷','Total phosphorus'),tn:L('总氮','總氮','Total nitrogen')})[k]||t(catalog.value.fields[k]?.name||sourceName(k));
const unit=k=>catalog.value.fields[k]?.unit||({water:'m³',energy:'MWh',carbon:'tCO₂e'})[k]||'';
const isMember=computed(()=>!!user.value);
const mixedCurrencies=computed(()=>new Set(comparison.value.map(c=>c.revenue_currency).filter(Boolean)).size>1);
const historyYears=computed(()=>[...new Set(history.value.filter(c=>c.values.revenue>0).map(c=>c.year))].sort());
const validHistory=computed(()=>history.value.filter(c=>c.values.revenue>0));
const historyCurrencyMismatch=computed(()=>new Set(validHistory.value.map(c=>c.revenue_currency).filter(Boolean)).size>1||validHistory.value.some(c=>c.revenue_currency!==analysisCurrency.value));
const startYear=ref(2020),endYear=ref(2025);
const historySelected=ref([]),analysisCurrency=ref(''),historyFrom=ref(2020),historyTo=ref(2025),historyQuery=ref(''),lastRefresh=ref('');
const historyLoaded=ref(false);
const historySufficient=computed(()=>page.value===4?validHistory.value.length>0:[7,8].includes(page.value)?historyYears.value.length>=2:[...new Set(validHistory.value.map(c=>c.company.code))].some(code=>validHistory.value.filter(c=>c.company.code===code).length>=2));
const compareCurrency=ref('');
const comparisonCurrencyChoices=computed(()=>[...new Set(catalog.value.companies.map(c=>c.revenue_currencies?.[year.value]).filter(Boolean))].sort());
let refreshTimer;
const currencyName=code=>{const key=({CNY:'人民币',HKD:'港元',USD:'美元',EUR:'欧元',GBP:'英镑',JPY:'日元',SGD:'新加坡元',TWD:'新台币'})[code];return code?(key?code+' · '+t(key):code):t('营收待补全')};
const companyCurrencies=(c,from=historyFrom.value,to=historyTo.value)=>[...new Set(c.years.filter(y=>y>=from&&y<=to).map(y=>c.revenue_currencies?.[y]).filter(Boolean))];
const currencySummary=c=>companyCurrencies(c).map(currencyName).join(' / ')||t('营收待补全');
const currencyChoices=computed(()=>[...new Set(catalog.value.companies.flatMap(c=>companyCurrencies(c)))].sort());
const historyCandidates=computed(()=>catalog.value.companies.filter(c=>(page.value===7||!sector.value||sector.value===c.industry)&&(!analysisCurrency.value||companyCurrencies(c).includes(analysisCurrency.value))&&(page.value===7||!historyQuery.value||`${c.name} ${c.english} ${c.code}`.toLowerCase().includes(historyQuery.value.toLowerCase()))).sort(byCompanyName));
const selectedHistoryCompanies=computed(()=>catalog.value.companies.filter(c=>historySelected.value.includes(c.code)));
function resetHistory(){historyRevision++;history.value=[];historyLoaded.value=false;playing.value=false;error.value='';if(page.value>=3)nextTick(render)}
const unlimited=computed(()=>!!catalog.value.policy?.full_view)
async function batchRead(codes,fields,yr,current){
 const rows=[]
 for(let i=0;i<codes.length&&current();i+=350)
  rows.push(...await api('/api/compare',{codes:codes.slice(i,i+350),fields,year:yr}))
 return rows
}
function toggleHistory(code){if(historySelected.value.includes(code))historySelected.value=historySelected.value.filter(v=>v!==code);else if(unlimited.value||historySelected.value.length<3)historySelected.value=[...historySelected.value,code]}
function alignHistorySelection(){
 const eligible=catalog.value.companies.filter(c=>!analysisCurrency.value||companyCurrencies(c).includes(analysisCurrency.value));
 const kept=historySelected.value.filter(code=>eligible.some(c=>c.code===code));if(page.value!==8&&kept.join(',')!==historySelected.value.join(','))historySelected.value=kept;
 if(!catalog.value.companies.some(c=>c.code===revenueCompany.value))revenueCompany.value=eligible[0]?.code||'';
}
async function refreshCatalog(){
 if(!user.value||busy.value)return;
 try{const data=await api('/api/catalog');const changed=JSON.stringify(data.companies)!==JSON.stringify(catalog.value.companies);
 catalog.value=data;lastRefresh.value=new Date().toLocaleTimeString(lang.value==='en'?'en-GB':'zh-CN',{hour:'2-digit',minute:'2-digit'});
 if(changed){recent.clear();selected.value=selected.value.filter(code=>data.companies.some(c=>c.code===code));comparison.value=[];compareRevision++;detail.value=null;detailRevision++;resetHistory();alignHistorySelection()}
 if(!data.years.includes(year.value)&&data.years.length)year.value=Math.max(...data.years);
 if(data.years.length){if(!data.years.includes(historyFrom.value))historyFrom.value=Math.min(...data.years);if(!data.years.includes(historyTo.value))historyTo.value=Math.max(...data.years)}
 if(page.value===0)await loadOverview();
 }catch(e){report(e)}
}
function clearData(){recent.clear();seeded.clear();savedCurrency='';profileTab.value=0;page.value=0;insights.value=[];profileRows.value=[];library.value=[];revision++;detailRevision++;compareRevision++;historyRevision++;overview.value=null;comparison.value=[];detail.value=null;selected.value=[];historySelected.value=[];history.value=[];revenueCompany.value='';analysisCurrency.value='';playing.value=false;catalog.value={companies:[],years:[],fields:{},policy:{}};dispose()}
async function retryRead(path,opts){
 for(let n=0;;n++){
  try{
   const res=await fetch(path,opts)
   if(opts.method==='POST'||n>=2||![502,503,504,500,408].includes(res.status))return res
  }catch(e){if(opts.method==='POST'||n>=2)throw e}
  await new Promise(resolve=>setTimeout(resolve,450*2**n))
 }
}
async function api(path,body){const visible=!path.startsWith("/api/insights");if(visible)busy.value++;try{const response=await retryRead(path,{credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},...(body?{method:'POST',body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok){if(response.status===401&&data.error==='login_required'){user.value=null;clearData()}throw new Error(data.error||'service_unavailable')}return data}finally{if(visible)busy.value--}}
const report=e=>{error.value=e.message==='Failed to fetch'?'connection_failed':e.message};
async function loadCatalog(){const version=++revision;const data=await api('/api/catalog');if(version!==revision)return;catalog.value=data;if(data.years.length){if(!data.years.includes(year.value))year.value=Math.max(...data.years);historyFrom.value=data.plan==='free'?[...data.years].sort((a,b)=>b-a)[2]||Math.min(...data.years):Math.min(...data.years);historyTo.value=Math.max(...data.years)}fields.value=fields.value.filter(k=>k in data.fields);revenueCompany.value=data.companies.find(c=>c.code==='00941'&&c.years.includes(year.value))?.code||examples(data.companies.filter(c=>c.years.includes(year.value)),['00700','09888','01810'])[0]||'';lastRefresh.value=new Date().toLocaleTimeString(lang.value==='en'?'en-GB':'zh-CN',{hour:'2-digit',minute:'2-digit'});await loadOverview()}
async function loadOverview(){const version=++revision;overview.value=null;if(!catalog.value.years.includes(year.value)){dispose();return}try{const data=await api('/api/overview?'+new URLSearchParams({year:year.value}));if(version!==revision)return;overview.value=data;await nextTick();render()}catch(e){if(version===revision)report(e)}}
async function authenticate(){error.value='';try{const data=await api('/api/'+authMode.value,{email:email.value,password:password.value});password.value='';clearData();user.value=data.user;await loadCatalog()}catch(e){password.value='';report(e)}}
async function logout(){error.value='';try{await api('/api/logout',{});user.value=null;clearData()}catch(e){report(e)}}
const activePart=ref(0)
const partName=m=>m===11?L('历史趋势','歷史趨勢','History'):m===8?nav.value[1]:m===9?L('ESG 信息披露','ESG 資訊披露','ESG disclosure'):m===12?L('数据中心可持续性','數據中心可持續性','Data centres'):t(titles[m])
function jump(m){
 activePart.value=m
 nextTick(()=>{
 const node=document.getElementById('part-'+m)
 if(!node)return
 node.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
 })
}
function followScroll(){
 const parts=modes.value.map(m=>document.getElementById('part-'+m)).filter(Boolean)
 if(!parts.length)return
 const last=window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-4
 const current=last?parts.at(-1):parts.filter(e=>e.getBoundingClientRect().top<145).at(-1)||parts[0]
 activePart.value=Number(current.id.slice(5))
}
// Start with comparable examples from the account's own catalogue.
const seeded=new Set()
let savedCurrency=''
function examples(list,preferred,currency=''){
 const score=c=>{
  const years=c.years.filter(y=>y>=historyFrom.value&&y<=historyTo.value)
  const covered=years.filter(y=>currency?c.revenue_currencies?.[y]===currency:c.revenue_currencies?.[y]).length
  const index=preferred.indexOf(c.code)
  return covered*100+years.length+(index<0?0:preferred.length-index+10)
 }
 return list.map(c=>[c,score(c)]).sort((a,b)=>b[1]-a[1]||byCompanyName(a[0],b[0])).slice(0,3).map(([c])=>c.code)
}
watch(page,async (i,prev)=>{
 if(!user.value)return
 if(prev===8&&savedCurrency&&currencyChoices.value.includes(savedCurrency))analysisCurrency.value=savedCurrency
 if(i===3){
  const currencies=currencyChoices.value
  const currency=[savedCurrency,'CNY',...currencies].find(v=>v&&currencies.includes(v))
  if(!currency)return
  analysisCurrency.value=currency
  if(!seeded.has(i)&&!historySelected.value.length){
   historySelected.value=examples(historyCandidates.value.filter(c=>c.years.filter(y=>y>=historyFrom.value&&y<=historyTo.value&&c.revenue_currencies?.[y]===currency).length>=2),['00700','09626','09888'],currency).slice(0,unlimited.value?3:2)
  }
 }
 if(i===1&&!seeded.has(i)&&!selected.value.length){
  const choices=optionsForYear.value.filter(c=>!sector.value||c.industry===sector.value)
  const same=choices.filter(c=>c.revenue_currencies?.[year.value]==='CNY')
  selected.value=examples(same.length>=3?same:choices,['01810','09888','00700']).slice(0,unlimited.value?3:2)
 }
 seeded.add(i)
 await nextTick()
 if(i!==page.value||!user.value)return
 if(i===1&&selected.value.length){
  if(!comparison.value.length&&fields.value.length)loadCompare()
  readSeries()
 }
 if(i===3&&historySelected.value.length&&!historyLoaded.value)loadHistory()
})
watch([page,revenueCompany],async()=>{
 await nextTick()
 if(page.value===8&&analysisCurrency.value&&revenueCompany.value&&!historyLoaded.value)loadHistory()
})
function go(i){if(i===8&&page.value!==8)savedCurrency=analysisCurrency.value;if(i===8&&page.value!==8)profileTab.value=0;activePart.value=i;if(i===0&&(page.value!==0||overview.value?.year!==year.value))loadOverview();if(i!==9&&!focusOptions.value.includes(focusKey.value))focusKey.value="energy";if([7,8].includes(i)!==[7,8].includes(page.value))resetHistory();page.value=i;if(i===8&&currentCompany.value)analysisCurrency.value=currentCompany.value.revenue_currencies?.[year.value]||companyCurrencies(currentCompany.value)[0]||'';error.value='';playing.value=false;nextTick(render)}
function add(code){if(!selected.value.includes(code)&&(unlimited.value||selected.value.length<6)){selected.value.push(code);comparison.value=[]}}
function drop(e){const code=e.dataTransfer.getData('text/plain');if(catalog.value.companies.some(c=>c.code===code))add(code)}
// Share overlapping requests for one minute within the current session only.
const recent=new Map()
async function fetchCompany(code,requested,reportYear=year.value){
 const key=code+':'+reportYear
 const entry=recent.get(key)
 if(entry&&Date.now()<entry.until&&requested.every(k=>entry.keys.includes(k)))return JSON.parse(JSON.stringify(await entry.task))
 const task=api('/api/company/'+encodeURIComponent(code)+'?'+new URLSearchParams({year:reportYear,fields:requested.join(',')}))
 recent.set(key,{keys:[...requested],task,until:Date.now()+60000})
 if(recent.size>60)recent.delete(recent.keys().next().value)
 try{return JSON.parse(JSON.stringify(await task))}
 catch(e){if(recent.get(key)?.task===task)recent.delete(key);throw e}
}
async function loadHistory(){error.value='';playing.value=false;history.value=[];historyLoaded.value=false;const version=++historyRevision;try{const codes=[7,8].includes(page.value)?[revenueCompany.value]:historySelected.value;if(!codes[0]||(!unlimited.value&&codes.length>3))throw new Error('select_companies');if(!analysisCurrency.value)throw new Error('select_analysis_currency');const requested=[7,8].includes(page.value)?['revenue','water','energy','carbon']:['revenue','waterI','energyI'];const result=[];if(unlimited.value){
 const selectedSet=new Set(codes)
 for(const yr of catalog.value.years){
  if(yr<historyFrom.value||yr>historyTo.value)continue
  const group=catalog.value.companies.filter(c=>selectedSet.has(c.code)&&c.years.includes(yr)&&c.revenue_currencies?.[yr]===analysisCurrency.value).map(c=>c.code)
  result.push(...await batchRead(group,requested,yr,()=>version===historyRevision))
  if(version!==historyRevision)return
 }
 result.sort((a,b)=>a.year-b.year)
}else for(const code of codes){const c=catalog.value.companies.find(c=>c.code===code);if(!c)continue;for(const yr of c.years.filter(yr=>yr>=historyFrom.value&&yr<=historyTo.value&&c.revenue_currencies?.[yr]===analysisCurrency.value)){result.push(await fetchCompany(code,requested,yr));if(version!==historyRevision)return}}history.value=result;historyLoaded.value=true;frame.value=historyYears.value.at(-1)||year.value;startYear.value=historyYears.value[0]||year.value;endYear.value=historyYears.value.at(-1)||year.value;await nextTick();render()}catch(e){if(version===historyRevision)report(e)}}
function togglePlay(){playing.value=!playing.value}
async function openCompany(code){error.value='';detail.value=null;const version=++detailRevision;try{if(!fields.value.length||fields.value.length>8)throw new Error('select_one_to_eight_fields');const data=await fetchCompany(code,fields.value);if(version===detailRevision)detail.value=data}catch(e){if(version===detailRevision)report(e)}}
async function loadCompare(){error.value='';comparison.value=[];const version=++compareRevision;try{if(!selected.value.length)throw new Error('select_companies');if(!fields.value.length||fields.value.length>8)throw new Error('select_one_to_eight_fields');const requested=[...fields.value],codes=[...selected.value];const items=unlimited.value?await batchRead(codes,requested,year.value,()=>version===compareRevision):[];if(version!==compareRevision)return;if(!unlimited.value)for(const code of codes){items.push(await fetchCompany(code,requested));if(version!==compareRevision)return}comparison.value=items;await nextTick();render()}catch(e){if(version===compareRevision)report(e)}}
function dispose(){charts.forEach(c=>c.dispose());charts=[]}
function chart(id,options,click){const el=document.getElementById(id);if(!el)return;const axisStyle=a=>({axisLine:{show:false},axisTick:{show:false},splitLine:{show:a.type!=='category',lineStyle:{color:'#e4ebf4',type:'dashed'}},...a})
 for(const k of ['xAxis','yAxis'])if(options[k])options[k]=Array.isArray(options[k])?options[k].map(axisStyle):axisStyle(options[k])
 options.tooltip={backgroundColor:'#10233e',borderWidth:0,padding:12,textStyle:{color:'#fff',fontSize:13},confine:true,...options.tooltip}
 for(const v of options.series||[]){
  if(v.type==='bar'&&!v.stack)v.itemStyle={borderRadius:[5,5,0,0],...v.itemStyle}
  if(v.type==='scatter')v.itemStyle={borderColor:'#fff',borderWidth:1.8,opacity:.84,shadowBlur:7,shadowColor:'#16376126',...v.itemStyle}
  if(v.type==='line')v.lineStyle={width:2.8,...v.lineStyle}
 }
 const prior=echarts.getInstanceByDom?.(el);if(prior){charts=charts.filter(c=>c!==prior);prior.dispose()}const ch=echarts.init(el);charts.push(ch);ch.setOption(translateOptions({animationDuration:350,textStyle:{fontFamily:'Arial,Microsoft YaHei,sans-serif'},color:COLORS,tooltip:{confine:true},...options}));if(click)ch.on('click',click)}
const industryColor=c=>COLORS[Object.keys(SECTORS).indexOf(c.company.industry)]||COLORS[0];
function changes(end){const result=[];for(const code of [...new Set(validHistory.value.map(c=>c.company.code))]){const a=validHistory.value.find(c=>c.company.code===code&&c.year===startYear.value),b=validHistory.value.find(c=>c.company.code===code&&c.year===end);if(a&&b&&a.values.energyI>0&&a.values.waterI>0&&typeof b.values.energyI==='number'&&typeof b.values.waterI==='number'){result.push({company:b.company,dx:(b.values.energyI/a.values.energyI-1)*100,dy:(b.values.waterI/a.values.waterI-1)*100})}}return result}
function renderHistory(mode=page.value){if(!validHistory.value.length||(mode!==4&&!historySufficient.value)||historyCurrencyMismatch.value)return;
 const axis=(key)=>({type:'value',name:label(key)+'\n'+unit(key),nameLocation:'middle',nameGap:42,nameTextStyle:{fontSize:11},splitLine:{lineStyle:{color:'#edf0f3'}}});
 const grid={left:85,right:35,top:50,bottom:85};
 if(mode===3){const series=[];for(const code of [...new Set(validHistory.value.map(c=>c.company.code))]){const ps=history.value.filter(c=>c.company.code===code).sort((a,b)=>a.year-b.year);if(ps.filter(c=>typeof c.values.energyI==='number'&&typeof c.values.waterI==='number').length<2)continue;series.push({name:companyName(ps[0].company),type:'line',lineStyle:{width:3},symbolSize:10,labelLayout:{hideOverlap:true},emphasis:{focus:'series'},connectNulls:false,data:ps.map(c=>typeof c.values.energyI==='number'&&typeof c.values.waterI==='number'?{value:[c.values.energyI,c.values.waterI],year:c.year}:{value:[null,null],year:c.year}),label:{show:true,position:'top',formatter:p=>String(p.data.year)}})}chart('history-'+mode,{grid,legend:{type:'scroll'},xAxis:axis('energyI'),yAxis:axis('waterI'),tooltip:{formatter:p=>`${p.seriesName} · ${p.data.year}<br>${fmt(p.value[0])} / ${fmt(p.value[1])}`},series})}
 if(mode===4){const ps=validHistory.value.filter(c=>c.year===frame.value&&typeof c.values.energyI==='number'&&typeof c.values.waterI==='number');const maximum=Math.max(...validHistory.value.map(c=>c.values.revenue),1);chart('history-'+mode,{grid,xAxis:axis('energyI'),yAxis:axis('waterI'),tooltip:{formatter:p=>`${p.name}<br>${label('revenue')}: ${fmt(p.value[2])}`},series:Object.keys(SECTORS).map((ind,i)=>({type:'scatter',name:sectorName(ind),itemStyle:{color:COLORS[i]},symbolSize:v=>Math.max(10,Math.sqrt(v[2]/maximum)*65),data:ps.filter(c=>c.company.industry===ind).map(c=>({name:companyName(c.company),value:[c.values.energyI,c.values.waterI,c.values.revenue]}))}))})}
 if(mode===5){const ps=changes(endYear.value),bound=Math.max(10,...ps.flatMap(c=>[Math.abs(c.dx),Math.abs(c.dy)]))*1.1,scale=10**Math.floor(Math.log10(bound/3)),interval=[1,2,3,4,5,6,8,10].find(n=>n*scale>=bound/3)*scale,limit=3*interval,ticks={min:-limit,max:limit,interval,axisLabel:{hideOverlap:true,formatter:n=>Math.abs(n)>=10000?n.toExponential(1):String(Math.round(n))}};chart('history-'+mode,{grid:{...grid,left:60,right:34,containLabel:true},xAxis:{...axis('energyI'),...ticks,name:t('能源强度变化率 (%)')},yAxis:{...axis('waterI'),nameGap:55,...ticks,name:t('取水强度变化率 (%)')},tooltip:{formatter:p=>`${p.name}<br>${fmt(p.value[0])}% / ${fmt(p.value[1])}%`},series:[{type:'scatter',symbolSize:17,markArea:{silent:true,data:[['#e9f3ff',-limit,0],['#fff0ec',0,0],['#e6f7f0',-limit,-limit],['#fff6df',0,-limit]].map(([color,x,y])=>[{xAxis:x,yAxis:y,itemStyle:{color}},{xAxis:x+limit,yAxis:y+limit}])},data:ps.map(c=>({name:companyName(c.company),value:[c.dx,c.dy],itemStyle:{color:industryColor(c)}})),markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{type:'dashed',color:'#888'},data:[{xAxis:0},{yAxis:0}]}}]})}
 if(mode===6){const years=historyYears.value.filter(y=>y>startYear.value),types=['协同改善','节能 · 取水强度上升','节水 · 能源强度上升','双重恶化','基本持平'];const distribution=years.map(yr=>{const ps=changes(yr),counts=[0,0,0,0,0];ps.forEach(c=>{const i=c.dx===0&&c.dy===0?4:c.dx<=0?(c.dy<=0?0:1):(c.dy<=0?2:3);counts[i]++});return counts.map(n=>ps.length?n/ps.length*100:null)});chart('history-'+mode,{grid:{left:65,right:30,top:45,bottom:85},legend:{bottom:0,type:'scroll'},xAxis:{type:'value',max:100,axisLabel:{formatter:'{value}%'}},yAxis:{type:'category',data:years},tooltip:{trigger:'axis'},series:types.map((name,i)=>({name,type:'bar',stack:'mix',barMaxWidth:48,itemStyle:{color:['#118373','#4176c7','#d69832','#cb6256','#8b99b0'][i],borderColor:'white',borderWidth:1},data:distribution.map(a=>a[i]),label:{show:true,formatter:p=>p.value>=8?fmt(p.value)+'%':''}}))})}
 if(mode===7){const ps=history.value.filter(c=>c.company.code===revenueCompany.value&&c.year>=startYear.value).sort((a,b)=>a.year-b.year);const base=ps.find(c=>c.year===startYear.value);if(!base||!base.values.revenue)return;chart('history-'+mode,{grid,legend:{type:'scroll'},xAxis:{type:'category',data:ps.map(c=>c.year)},yAxis:{type:'value',name:t('基准年 = 100')},tooltip:{trigger:'axis'},series:['revenue','water','energy','carbon'].map(k=>({name:label(k),type:'line',symbol:'circle',symbolSize:9,emphasis:{focus:'series'},markLine:k==='revenue'?{silent:true,symbol:'none',label:{show:false},data:[{yAxis:100}]}:undefined,connectNulls:false,data:ps.map(c=>base.values[k]>0&&typeof c.values[k]==='number'?c.values[k]/base.values[k]*100:null)}))})}
}
function render(){dispose();if(page.value===9)nextTick(drawRates);if(!user.value)return;
 if(page.value===0){nextTick(drawBoard);return}if([1,8,9,11].includes(page.value))nextTick(plotStudy)
 if(page.value>=3){if(group.value===3)[3,4,5,6].forEach(renderHistory);if(group.value===1)renderHistory(7);return}
 if(page.value===1&&comparison.value.length){const ks=fields.value.filter(k=>k!=='cooling'&&!(mixedCurrencies.value&&['revenue','waterI','energyI','carbonI'].includes(k)));chart('compare',{legend:{type:'scroll',top:0},grid:{left:50,right:20,top:60,bottom:110},xAxis:{type:'category',data:ks.map(label),axisLabel:{interval:0,rotate:0,width:140,overflow:'break',lineHeight:18,fontSize:12}},yAxis:{type:'value',max:100,name:t('相对组内最大值 · %')},tooltip:{trigger:'axis',formatter:items=>items.map(p=>`${companyName(comparison.value[p.seriesIndex].company)}: ${fmt(p.data.raw)} ${unit(ks[p.dataIndex])}`).join('<br>')},series:comparison.value.map(c=>({name:companyName(c.company),type:'bar',barMaxWidth:40,emphasis:{focus:'series'},itemStyle:{borderRadius:[6,6,0,0],color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:COLORS[comparison.value.indexOf(c)%6]},{offset:1,color:COLORS[comparison.value.indexOf(c)%6]+'65'}]}},data:ks.map(k=>{const raw=c.values[k];return{value:typeof raw==='number'?raw/(Math.max(...comparison.value.map(d=>typeof d.values[k]==='number'?d.values[k]:0))||1)*100:null,raw}})}))})}
 if([1,2].includes(page.value)&&comparison.value.length){if(mixedCurrencies.value&&['revenue','waterI','energyI','carbonI'].some(k=>k===x.value||k===y.value))return;const valid=comparison.value.filter(c=>typeof c.values[x.value]==='number'&&typeof c.values[y.value]==='number'&&(!logScale.value||c.values[x.value]>0&&c.values[y.value]>0));if(!valid.length)return;chart('scatter',{grid:{left:80,right:25,top:40,bottom:85},xAxis:{type:logScale.value?'log':'value',name:label(x.value)+'\n'+unit(x.value),nameLocation:'middle',nameGap:36,nameTextStyle:{fontSize:11}},yAxis:{type:logScale.value?'log':'value',name:label(y.value)+'\n'+unit(y.value),nameLocation:'middle',nameGap:48,nameTextStyle:{fontSize:11}},tooltip:{formatter:p=>`${p.name}<br>${label(x.value)}: ${fmt(p.value[0])}<br>${label(y.value)}: ${fmt(p.value[1])}`},series:Object.keys(SECTORS).map((ind,i)=>({name:sectorName(ind),type:'scatter',symbolSize:16,itemStyle:{color:COLORS[i]},data:valid.filter(c=>c.company.industry===ind).map(c=>({name:companyName(c.company),symbolSize:!bubbleBy.value||mixedCurrencies.value&&bubbleBy.value==='revenue'?16:8+38*Math.sqrt((c.values[bubbleBy.value]||0)/Math.max(1,...valid.map(v=>v.values[bubbleBy.value]||0))),value:[c.values[x.value],c.values[y.value]],code:c.company.code}))}))},p=>profile(p.data.code))}
}
watch(year,()=>{comparison.value=[];compareRevision++;detail.value=null;detailRevision++;playing.value=false;const choices=catalog.value.companies.filter(c=>c.years.includes(year.value));if(page.value!==8&&!choices.some(c=>c.code===revenueCompany.value))revenueCompany.value=choices[0]?.code||'';if(user.value&&page.value!==9)loadOverview()});
watch(fields,()=>{comparison.value=[];compareRevision++;nextTick(render)},{deep:true});
watch(currencyChoices,choices=>{if(!choices.includes(analysisCurrency.value))analysisCurrency.value=choices.includes('CNY')?'CNY':choices[0]||'';alignHistorySelection()});
watch([analysisCurrency,historyFrom,historyTo],()=>{if(historyTo.value<historyFrom.value)historyTo.value=historyFrom.value;resetHistory();alignHistorySelection()});
watch(historySelected,()=>resetHistory(),{deep:true});watch(revenueCompany,()=>{if([7,8].includes(page.value)){resetHistory();const c=currentCompany.value;if(c)analysisCurrency.value=c.revenue_currencies?.[year.value]||companyCurrencies(c)[0]||''}});
watch(compareCurrency,()=>{selected.value=[];comparison.value=[];compareRevision++;nextTick(render)});
watch([x,y,logScale,startYear,endYear],()=>nextTick(render))
watch(frame,()=>nextTick(()=>{if(group.value!==3||!document.getElementById('history-4'))return;const old=echarts.getInstanceByDom(document.getElementById('history-4')||{});if(old){charts=charts.filter(c=>c!==old);old.dispose()}renderHistory(4)}));watch(lang,()=>{setDocument();nextTick(render)});
watch(startYear,v=>{if(endYear.value<=v)endYear.value=historyYears.value.at(-1)||v});
watch(playing,v=>{clearInterval(playTimer);if(v)playTimer=setInterval(()=>{const ys=historyYears.value;if(ys.length)frame.value=ys[(ys.indexOf(frame.value)+1)%ys.length]},1200)});
const L=(a,b,c)=>lang.value==='en'?c:lang.value==='yue'?b:a;
const frames=ref([]),fy=ref(0),keyMetric=ref('energy'),modal=ref(null);
const guestFrame=computed(()=>frames.value[fy.value]);
const keys=['water','energy','carbon'];
const metric=k=>[L('总取水量','總取水量','Water withdrawal'),L('总能源消耗量','總能源消耗量','Energy use'),L('运营碳排放','營運碳排放','Operational emissions')][keys.indexOf(k)];
const million=v=>v==null?noData.value:v===0?'0':(v/1e6).toFixed(2);
const samples=computed(()=>[
 ['00941',L('中国移动','中國移動','China Mobile'),'#009a82'],
 ['00728',L('中国电信','中國電信','China Telecom'),'#5085ef'],
 ['00700',L('腾讯控股','騰訊控股','Tencent'),'#ed9942']
].filter(([code])=>frames.value.some(f=>f.samples[code])).map(([code,name,color])=>({code,name,color,value:guestFrame.value?.samples[code]?.[keyMetric.value]})).sort((a,b)=>(b.value??-1)-(a.value??-1)));
function showAuth(mode){authMode.value=mode;error.value='';password.value='';modal.value.showModal()}
async function preview(){try{frames.value=await api('/api/preview');fy.value=frames.value.length-1}catch(e){report(e)}}
watch(user,u=>{if(!u)preview()})
watch([frames,fy,keyMetric,lang,ready],async()=>{
 await nextTick();if(user.value||!guestFrame.value)return;
 dispose();
 chart('samplePlot',{tooltip:{trigger:'axis',confine:true},legend:{bottom:0,icon:'circle',itemWidth:9,itemGap:18},grid:{left:44,right:26,bottom:66,top:24},
 xAxis:{type:'category',boundaryGap:false,data:frames.value.map(f=>String(f.year)),axisLine:{show:false},axisTick:{show:false},axisLabel:{color:'#64778a',margin:14}},
 yAxis:{type:'value',splitLine:{lineStyle:{color:'#e4ebee',type:'dashed'}},axisLabel:{color:'#64778a'}},
 series:samples.value.map(c=>({type:'line',name:c.name,smooth:.23,symbolSize:8,itemStyle:{color:c.color},lineStyle:{width:3},areaStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:c.color+'33'},{offset:1,color:c.color+'00'}]}},data:frames.value.map((f,i)=>({value:f.samples[c.code]?.[keyMetric.value]==null?null:+million(f.samples[c.code][keyMetric.value]),symbolSize:i===fy.value?12:7}))}))},p=>fy.value=p.dataIndex)
})
const towers=Array.from({length:54},(_,i)=>{
 const w=10+(i*7%9), h=20+(i*47%74)+Math.floor(25*Math.sin(i*.34))
 return {x:i*16,y:248-h,w,h:Math.max(1,h)}
})
function trace(k){
 const values=frames.value.map(f=>k==='count'?f.count:f.averages?.[k]?.mean)
 const peak=Math.max(1,...values.filter(Number.isFinite))
 return values.map((v,i)=>Number.isFinite(v)?{x:4+104*i/Math.max(1,values.length-1),y:34-30*v/peak,v}:null)
}
function spark(k){
 const pts=trace(k)
 return pts.map((p,i)=>p?((pts[i-1]?'L':'M')+p.x+' '+p.y):'').join(' ')
}
const bubbleBy=ref(''),ranked=ref([])
const ranking=computed(()=>ranked.value.filter(r=>typeof r.values[focusKey.value]==='number').sort((a,b)=>b.values[focusKey.value]-a.values[focusKey.value]))
async function rank(){
 const id=++detailRevision
 const codes=catalog.value.companies.filter(c=>c.years.includes(year.value)&&(!sector.value||c.industry===sector.value)).map(c=>c.code)
 try{
 const rows=unlimited.value?await batchRead(codes,[focusKey.value],year.value,()=>id===detailRevision):await Promise.all(codes.slice(0,6).map(c=>fetchCompany(c,[focusKey.value])))
 if(id===detailRevision)ranked.value=rows
 }catch(e){report(e)}
}

watch(bubbleBy,()=>nextTick(render))
const nav=computed(()=>[t(titles[0]),L('公司画像','公司畫像','Company profile'),t(titles[1]),L('行业转型','行業轉型','Industry transition'),L('专题分析','專題分析','Thematic analysis'),L('研究报告','研究報告','Research reports')])
const group=computed(()=>[0,2,2,3,3,3,3,1,1,4,5,2][page.value])
const menu=[0,8,1,3,9,10]
const modes=computed(()=>[[],[8,7],[1,11,2],[3,4,5,6],[9,12],[]][group.value]||[])
const sector=ref(''),focusKey=ref('energy'),insights=ref([]),library=ref([]),profileRows=ref([]),topic=ref(0),phrase=ref(''),kind=ref(''),reportYear=ref(''),seriesMode=ref(0),profileTab=ref(0)
const core=['water','energy','electricity','s1','s2','s3']
watch([year,sector,query,industry,focusKey,user,page],()=>{detailRevision++;ranked.value=[]})
const currentCompany=computed(()=>catalog.value.companies.find(c=>c.code===revenueCompany.value))
const focusOptions=computed(()=>baskets.flat().filter(k=>catalog.value.fields[k]))
const currentInfo=computed(()=>insights.value.find(r=>r.year===year.value)||{})
const scope=computed(()=>group.value===1?currentCompany.value?.industry||'':sector.value)
const documents=computed(()=>library.value.filter(d=>group.value===1?d.company===revenueCompany.value:!d.company&&(!sector.value||!d.industry||d.industry===sector.value)&&(page.value!==10||(!kind.value||kind.value===d.kind)&&(!reportYear.value||reportYear.value===d.year)&&[d.title,d.summary].join(' ').toLowerCase().includes(phrase.value.toLowerCase()))))
const display=v=>v==null?'N/A':typeof v==='number'?fmt(v):v
const pct=(n,d)=>d?(100*n/d).toFixed(2)+'%':'N/A'
let analysisRevision=0
async function analyze(){
 const id=++analysisRevision
 insights.value=[]
 if(!user.value||![0,8,9].includes(page.value)||!catalog.value.years.length)return
 try{
 const result=[]
 for(const yr of [...catalog.value.years].sort((a,b)=>b-a)){
 if(id!==analysisRevision||!user.value)return
 const data=await api('/api/insights?'+new URLSearchParams({year:yr,sector:scope.value,metric:page.value===9?'pue':page.value===0?'energy':focusKey.value}))
 if(id===analysisRevision){result.unshift({...data,year:yr});insights.value=[...result]}
 }
 }catch(e){if(id===analysisRevision)report(e)}
}
function profile(code){
 historyQuery.value=""
 revenueCompany.value=code
 const c=catalog.value.companies.find(x=>x.code===code)
 if(c)year.value=Math.max(...c.years)
 profileRows.value=[];profileTab.value=0;go(8)
}
async function selectProfileTab(i){
 if(profileTab.value===i&&profileRows.value.length)return
 const old=document.getElementById('study')
 const ch=old&&echarts.getInstanceByDom(old)
 if(ch){charts=charts.filter(c=>c!==ch);ch.dispose()}
 profileTab.value=i
 await readSeries()
}
async function readSeries(){
 const id=++detailRevision
 profileRows.value=[]
 const codes=page.value===8?[revenueCompany.value]:[...selected.value]
 const keys=page.value===8&&profileTab.value?focusOptions.value.filter(k=>k!=='carbon'):[focusKey.value]
 const result=[]
 try{
 for(const yr of catalog.value.years){
 const valid=catalog.value.companies.filter(c=>codes.includes(c.code)&&c.years.includes(yr)).map(c=>c.code)
 for(let i=0;i<keys.length;i+=8){
 const slice=keys.slice(i,i+8)
 const rows=unlimited.value?await batchRead(valid,slice,yr,()=>id===detailRevision):await Promise.all(valid.map(code=>fetchCompany(code,slice,yr)))
 if(id!==detailRevision)return
 for(const row of rows){
 const existing=result.find(x=>x.company.code===row.company.code&&x.year===yr)
 if(existing){Object.assign(existing.values,row.values);Object.assign(existing.sources,row.sources)}
 else result.push(row)
 }
 }
 }
 profileRows.value=result
 }catch(e){if(id===detailRevision)report(e)}
}
const sourceNameText=k=>({missing:L('缺失','缺失','Missing'),pending:L('来源待核','來源待核','Unverified'),CALCULATED:L('计算','計算','Calculated'),INFERRED:L('推断','推斷','Inferred'),REPORTED:L('直接披露','直接披露','Reported')})[k]||'—'
const latestRow=computed(()=>profileRows.value.find(r=>r.year===year.value))
const trendRows=computed(()=>[...new Set(profileRows.value.map(r=>r.company.code))].map(code=>{
 const rows=profileRows.value.filter(r=>r.company.code===code)
 const values=catalog.value.years.map(y=>rows.find(r=>r.year===y)?.values[focusKey.value]??null)
 const base=values.find(v=>v!=null)
 return {name:companyName(rows[0].company),type:'line',data:values.map((v,i)=>v==null?null:seriesMode.value===1?values[i-1]&&catalog.value.years[i]-catalog.value.years[i-1]===1?(v/values[i-1]-1)*100:null:seriesMode.value===2?base?v/base*100:null:v)}
}))
function plotStudy(){
 const el=document.getElementById('study')
 if(page.value===0||!el||!el.clientWidth)return
 const prev=echarts.getInstanceByDom(el)
 if(prev){charts=charts.filter(c=>c!==prev);prev.dispose()}
 const personal=[1,8,11].includes(page.value)
 const stats=insights.value.map(r=>r.stats?.[page.value===9?'pue':focusKey.value])
 const series=personal?trendRows.value:[{name:page.value===9?'PUE':label(focusKey.value),type:'bar',data:stats.map(v=>(page.value===9||['share','reuse','disclosure','pue','wue'].includes(focusKey.value))?(v?.n?v.total/v.n:null):v?.total??null)},{name:L('中位数','中位數','Median'),type:'line',yAxisIndex:1,data:stats.map(v=>v?.median??null)}]
 const yrs=(personal?catalog.value.years:insights.value.map(r=>r.year)).map(String)
 const measure=page.value===9?'PUE':unit(focusKey.value)
 const compact=n=>new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2}).format(n)
 const axis={type:'value',splitNumber:4,axisTick:{show:false},axisLine:{show:false},
  axisLabel:{color:'#63758e',formatter:compact,hideOverlap:true,margin:10},
  splitLine:{lineStyle:{type:'dashed',color:'#dfe7f1'}}}
 const line={type:'line',symbol:'circle',symbolSize:9,lineStyle:{width:3,cap:'round'},
  itemStyle:{borderWidth:2,borderColor:'#fff'},emphasis:{scale:1.35}}
 const styleBar=(top,bottom)=>({borderRadius:[7,7,0,0],color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:top},{offset:1,color:bottom}]}})
 const small=el.clientWidth<600
 if(!personal){
  const [bars,med]=series
  const avg=(page.value===9||['share','reuse','disclosure','pue','wue'].includes(focusKey.value))
  const million=Math.max(...bars.data.map(v=>v??0))>=1e6
  const divisor=million?1e6:1
  const scaled=v=>v==null?'':million?fmt(v/divisor):compact(v)
  bars.name=(avg?L('均值','均值','Mean'):L('总量','總量','Total'))+' · '+measure
  med.name+=' · '+measure
  Object.assign(bars,{barWidth:'42%',barMaxWidth:74,itemStyle:styleBar('#8eaefa','#e0eafe'),
   label:{show:!small,position:'top',distance:9,color:'#305692',fontWeight:600,formatter:p=>scaled(p.value)+(million&&p.value!=null?'M':'')},
   emphasis:{itemStyle:styleBar('#3865d9','#b1caff')},
   data:bars.data.map((value,i)=>({value,itemStyle:yrs[i]===String(year.value)?styleBar('#456fe6','#adccff'):undefined}))})
  Object.assign(med,line,{color:'#007d70',z:6,lineStyle:{width:3,color:'#007d70',shadowBlur:3,shadowColor:'#ffffff'},itemStyle:{color:'#fff',borderColor:'#007d70',borderWidth:2.5}})
  axis.axisLabel={...axis.axisLabel,formatter:n=>million?fmt(n/divisor)+'M':compact(n),color:'#4268ac'}
 }
 const right={...axis,alignTicks:true,axisLabel:{...axis.axisLabel,color:'#007569',formatter:compact},splitLine:{show:false}}
 chart('study',{
  grid:{containLabel:true,left:small?0:10,right:small?0:10,top:small?66:78,bottom:18},
  legend:{type:'scroll',top:6,left:0,right:0,itemGap:small?12:26,itemWidth:18,itemHeight:10,textStyle:{color:'#344863',fontSize:small?11:13}},
  tooltip:{trigger:'axis',confine:true,backgroundColor:'#11233d',borderWidth:0,padding:14,textStyle:{color:'#fff',fontSize:13},
   axisPointer:{type:'shadow',shadowStyle:{color:'rgba(48,92,173,.05)'}},valueFormatter:v=>display(v)+(personal&&seriesMode.value?seriesMode.value===1?'%':'':' '+measure)},
  xAxis:{type:'category',data:yrs,axisTick:{show:false},axisLine:{lineStyle:{color:'#dbe4f0'}},axisLabel:{margin:14,hideOverlap:true,color:'#4e617c'}},
  yAxis:personal?axis:[axis,right],
  series:personal?series.map(v=>({...line,...v})):series,
  media:[{query:{maxWidth:599},option:{series:series.map(()=>({label:{show:false}}))}}]
 })

}
watch([focusKey,sector],()=>nextTick(render));watch([scope,()=>page.value===0?'energy':focusKey.value,page,topic,lastRefresh,()=>catalog.value.years.join(',')],analyze)
watch([insights,trendRows,lang,page,year],()=>nextTick(plotStudy))
watch([page,revenueCompany,focusKey,selected],()=>{
 detailRevision++;profileRows.value=[]
 if(page.value===8&&revenueCompany.value&&!profileTab.value)nextTick(()=>{if(page.value===8&&!profileTab.value)readSeries()})
},{deep:true})
watch(user,async u=>{library.value=[];sector.value='';focusKey.value='energy';if(u)try{const data=await api('/api/library');if(user.value===u)library.value=data}catch(e){report(e)}})


const companiesForProfile=computed(()=>catalog.value.companies.filter(c=>(companyName(c)+' '+c.code).toLowerCase().includes(historyQuery.value.toLowerCase())).sort(byCompanyName))
const disclosureStats=computed(()=>{
 const r=currentInfo.value.coverage
 return !r?{}:{[L('直接披露率','直接披露率','Reported')]:'N/A',[L('标准化可得率','標準化可得率','Available')]:pct(r.available,r.total),[L('六项齐全','六項齊全','All six')]:pct(r.complete,currentInfo.value.sample)}
})

const matrix=ref({}),fromFY=ref(0),fixedPanel=ref(false),direct=ref(false),selectedSectors=ref([]),category=ref(0),drill=ref(null),names=ref({}),fetching=ref(false)
const states=['REPORTED','CALCULATED','INFERRED','pending','missing']
const palette=['#087766','#316ccd','#7652b4','#bd7317','#cbd5e1']
const categories=computed(()=>[L('核心六项','核心六項','Core six'),...groupLabels.value,L('全部指标','全部指標','All metrics')])
const columns=computed(()=>[core,baskets[0],baskets[1],baskets[2].slice(0,3),baskets.flat().filter(k=>k!=='carbon')][category.value])
const groupsShown=computed(()=>Object.keys(matrix.value).filter(g=>!selectedSectors.value.length||selectedSectors.value.includes(g)))
const allYears=computed(()=>catalog.value.years.filter(y=>y>=fromFY.value&&y<=year.value))
function combined(y,g=null,k=null){
 const rows=(g?[g]:groupsShown.value).map(ind=>matrix.value[ind]?.find(r=>r.year===y)).filter(r=>r?.n)
 const sum=f=>rows.reduce((a,r)=>a+f(r),0)
 const n=sum(r=>r.n),total=k?n:n*6
 const counts=states.map(s=>sum(r=>(k?r.items[k].counts:r.core.sources)[s]||0))
 const known=total-counts[4],events=k?[0,1,2].map(i=>sum(r=>r.items[k].changes?.[['added','lost','restored'][i]]||0)):[]
 const paired=k?sum(r=>r.items[k].changes?.paired||0):0
 return {y,n,total,counts,known,events,paired,complete:sum(r=>r.core.complete),value:direct.value?counts[0]:known,gap:total?(known-counts[0])*100/total:0}
}
const summaryFY=computed(()=>combined(year.value))
const breakdown=computed(()=>columns.value.map(k=>({k,...combined(year.value,null,k)})).sort((a,b)=>b.gap-a.gap))
const timeline=computed(()=>allYears.value.map(y=>combined(y,drill.value?.g||null,drill.value?.k||null)))
const words=computed(()=>[L('直接披露','直接披露','Reported'),L('标准化可得','標準化可得','Available'),L('六项全部可得','六項全部可得','All six available'),L('新增','新增','New'),L('中断','中斷','Interrupted'),L('恢复','恢復','Restored')])
const heat=(r)=>!r.total?{}:{background:'hsl(172 55% '+(97-68*r.value/r.total)+'%)',color:r.value/r.total>.62?'white':'#0d3441'}
let ticket=0,detailTicket=0
function resetDrill(){detailTicket++;names.value={};drill.value=null}
function matrixURL(){return '/api/disclosure?'+new URLSearchParams({start:fromFY.value,end:year.value,fixed:fixedPanel.value})}
async function refreshMatrix(){
 const id=++ticket
 resetDrill();matrix.value={};fetching.value=false
 if(page.value!==9||user.value?.plan!=='paid'||!catalog.value.years.length)return
 if(!catalog.value.years.includes(fromFY.value)||fromFY.value>year.value){fromFY.value=Math.min(...catalog.value.years);return}
 fetching.value=true
 try{const data=await api(matrixURL());if(id===ticket)matrix.value=data}
 catch(e){if(id===ticket)report(e)}finally{if(id===ticket)fetching.value=false}
}
watch([page,topic,fromFY,year,fixedPanel,user,lastRefresh],refreshMatrix)
watch([category,selectedSectors],resetDrill,{deep:true})
watch([page,topic],()=>{if(page.value===9&&!topic.value){selectedSectors.value=sector.value?[sector.value]:[];category.value=core.includes(focusKey.value)?0:4}})
async function showList(){
 const id=++detailTicket
 try{const v=await api(matrixURL()+'&'+new URLSearchParams({industry:drill.value.g,metric:drill.value.k,year:year.value}));if(id===detailTicket)names.value=v}catch(e){report(e)}
}
async function inspectCompany(code){
 const y=year.value
 profile(code);year.value=y;profileTab.value=1
 await nextTick();await readSeries()
}
function drawRates(){
 const el=document.getElementById('rates')
 if(!el||!el.clientWidth)return
 const old=echarts.getInstanceByDom(el)
 if(old){charts=charts.filter(c=>c!==old);old.dispose()}
 chart('rates',{grid:{left:55,right:28,bottom:42,top:65},legend:{top:4},color:palette,tooltip:{trigger:'axis',confine:true},xAxis:{type:'category',data:timeline.value.map(r=>String(r.y))},yAxis:{type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'}},series:[0,1].map(i=>({name:words.value[i],type:'line',symbolSize:8,lineStyle:{width:3},data:timeline.value.map(r=>r.total?+((i?r.known:r.counts[0])*100/r.total).toFixed(2):null)}))})
}
watch([timeline,lang,fetching],()=>nextTick(drawRates))


const linesShown=ref([1,1,1])
const industryConfig={zh:'科技行业',yue:'科技行業',en:'Technology sector'}
const heading=computed(()=>industryConfig[lang.value]+L('环境指标概览','環境指標概覽',' environmental overview'))
const noData=computed(()=>L('暂无数据','暫無數據','No data'))
const rawKey=ref(''),panelMode=ref(''),ascending=ref(false),foot=ref(null)
const raw=(v,k)=>v==null?noData.value:String(v)+' '+unit(k)
const stat=(k,j)=>j===1?meanValue(currentInfo.value.stats?.[k]):currentInfo.value.stats?.[k]?.median
const compact=(v,k)=>v==null?noData.value:v===0?'0':lang.value!=='en'&&Math.abs(v)>=10000&&!['share','reuse'].includes(k)?(v/10000).toFixed(2)+' '+L('万','萬',''):viewNumber(v)
const ordered=computed(()=>panelMode.value==='detail'?[...ranked.value].sort((a,b)=>byCompanyName(a.company,b.company)):ascending.value?[...ranking.value].reverse():ranking.value)
function download(k){
 const key=sector.value?sectorName(sector.value):t('全部细分行业')
 const modes=linesShown.value[baskets.findIndex(b=>b.includes(k))]
 const data=[[t('细分行业'),t('报告年份'),t('指标'),L('单位','單位','Unit'),...(modes===2?[]:[avgWord.value]),...(modes===1?[]:[middle.value])]]
 rowsFor(k).forEach((r,i)=>data.push([key,catalog.value.years[i],label(k),unit(k),...(modes===2?[]:[meanValue(r)]),...(modes===1?[]:[r?.median])]))
 const csv=data.map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}))
 a.download=[key,k,year.value].join('-')+'.csv'
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function updateTitle(){document.title=heading.value+'｜ESG Insight'}
watch(lang,()=>nextTick(updateTitle))
watch([year,sector],async()=>{
 rawKey.value=''
 if(page.value===0&&panelMode.value){await nextTick();await rank()}
})
watch(page,()=>{panelMode.value='';rawKey.value=''})

const baskets=[['water','consumption','discharge','recycle','reuse'],['energy','electricity','renewable','share'],['s1','s2','s3','carbon']]
const tones=['#166ace','#007e72','#714dba']
const groupLabels=computed(()=>[L('水资源','水資源','Water'),L('能源与可再生能源','能源與可再生能源','Energy & renewables'),L('碳排放','碳排放','Emissions')])
const avgWord=computed(()=>L('企业均值','企業均值','Company mean'))
const middle=computed(()=>L('中位数','中位數','Median'))
const pretty=k=>label(k).replace(/^总|^總|^Total /i,'')
const meanValue=r=>r?.n?r.total/r.n:null
const rowsFor=k=>catalog.value.years.map(y=>insights.value.find(r=>r.year===y)?.stats?.[k])
const viewNumber=v=>v==null?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:v!==0&&Math.abs(v)<1?4:2})
function drawBoard(){
 if(page.value!==0||!user.value)return
 baskets.forEach((basket,i)=>basket.forEach(k=>{
 const el=document.getElementById('trend-'+k)
 if(!el||!el.clientWidth)return
 const rows=rowsFor(k),ink=tones[i]
 const existing=echarts.getInstanceByDom(el)
 if(existing){charts=charts.filter(c=>c!==existing);existing.dispose()}
 if(!rows.some(r=>r?.n))return
 const series=[avgWord.value,middle.value].map((name,j)=>({
 name,type:'line',connectNulls:false,symbol:'circle',symbolSize:6,showSymbol:true,
 markLine:j===(linesShown.value[i]===2?1:0)?{silent:true,symbol:'none',label:{show:false},lineStyle:{color:ink,opacity:.5,type:'dashed'},data:[{xAxis:String(year.value)}]}:undefined,
 data:rows.map((r,n)=>({value:j?r?.median??null:meanValue(r),symbolSize:catalog.value.years[n]===year.value?10:6})),
 lineStyle:{width:j?2:3,type:j?'dashed':'solid'},itemStyle:{color:j?'#a2571a':ink,borderColor:'white',borderWidth:1.5},
 areaStyle:j?undefined:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:ink+'48'},{offset:1,color:ink+'02'}]}}}))
 chart(el.id,{animationDuration:240,grid:{top:15,left:6,right:15,bottom:8,containLabel:true},
 tooltip:{trigger:'axis',confine:true,formatter:ps=>{const ix=ps[0]?.dataIndex;return catalog.value.years[ix]+' · N = '+(rows[ix]?.n||'—')+'<br>'+ps.map(p=>p.marker+p.seriesName+'　'+raw(p.value,k)).join('<br>')}},
 xAxis:{type:'category',boundaryGap:false,data:catalog.value.years.map(String),axisTick:{show:false},axisLine:{show:false},axisLabel:{hideOverlap:true,fontSize:11,margin:12,color:v=>+v===year.value?ink:'#75869b'}},
 yAxis:{type:'value',scale:linesShown.value[i]===2,splitNumber:3,axisLabel:{formatter:n=>lang.value==='en'?new Intl.NumberFormat('en',{notation:'compact',maximumSignificantDigits:3}).format(n):compact(n,k),fontSize:11}},series:series.filter((v,j)=>!linesShown.value[i]||linesShown.value[i]===j+1)},p=>{if(Number.isInteger(p.dataIndex)){year.value=catalog.value.years[p.dataIndex];nextTick(()=>rawKey.value=k)}})
 }))
}
watch([insights,year,overview,()=>linesShown.value.join()],()=>nextTick(drawBoard))

async function showRank(k,mode='rank'){
 panelMode.value=mode;ascending.value=false;ranked.value=[]
 focusKey.value=k
 await nextTick()
 await rank()
 document.getElementById('ranks')?.scrollIntoView({block:'center'})
}
const resize=()=>charts.forEach(c=>c.resize());onMounted(async()=>{setDocument();updateTitle();window.addEventListener('scroll',followScroll,{passive:true});window.addEventListener('resize',resize);window.addEventListener('focus',refreshCatalog);refreshTimer=setInterval(refreshCatalog,60000);try{const data=await api('/api/session');user.value=data.user;if(user.value)await loadCatalog();else await preview()}catch(e){report(e)}finally{ready.value=true}});onUnmounted(()=>{dispose();clearInterval(playTimer);clearInterval(refreshTimer);window.removeEventListener('scroll',followScroll);window.removeEventListener('resize',resize);window.removeEventListener('focus',refreshCatalog)});
return{heading,foot,stat,raw,rawKey,compact,noData,ordered,ascending,panelMode,download,selectProfileTab,activePart,partName,jump,linesShown,baskets,tones,groupLabels,avgWord,middle,pretty,rowsFor,meanValue,viewNumber,showRank,pct,matrix,fromFY,fixedPanel,direct,selectedSectors,category,drill,names,fetching,states,palette,categories,columns,groupsShown,combined,summaryFY,breakdown,timeline,words,heat,resetDrill,showList,inspectCompany,library,latestRow,rank,ranking,bubbleBy,nav,group,menu,modes,sector,focusKey,documents,profileRows,currentInfo,currentCompany,core,display,topic,kind,phrase,reportYear,readSeries,trendRows,seriesMode,profileTab,profile,insights,focusOptions,companiesForProfile,disclosureStats,sourceNameText,optionsForYear,toggleCompare,unlimited,L,frames,fy,keyMetric,modal,guestFrame,keys,metric,million,samples,showAuth,towers,trace,spark,preview,lang,t,fmt,companyName,sectorName,label,unit,user,isMember,ready,page,year,catalog,overview,busy,error,authMode,email,password,selected,fields,detail,comparison,industry,query,companies,industries,numericFields,titles,go,add,drop,openCompany,loadCompare,authenticate,logout,x,y,logScale,COLORS,SECTORS,revenueCompany,mixedCurrencies,history,historyYears,validHistory,historyCurrencyMismatch,loadHistory,startYear,endYear,frame,playing,togglePlay,historyLoaded,historySufficient,historySelected,analysisCurrency,historyFrom,historyTo,historyQuery,lastRefresh,currencyName,currencySummary,currencyChoices,historyCandidates,selectedHistoryCompanies,toggleHistory,refreshCatalog,compareCurrency,comparisonCurrencyChoices};
},template:`
<div class="topbar"><div class="topbar-inner"><button class="platform-brand" @click="user?go(0):null"><span class="identity"><span class="hku" role="img" aria-label="HKU Business School Shenzhen Research Institute"></span><span>{{L('人工智能研究所','人工智能研究所','Institute of Artificial Intelligence')}}</span></span>ESG Insight</button><div class="language-switch" role="group" aria-label="Language / 語言"><button v-for="option in [{code:'en',label:'English'},{code:'zh',label:'简体'},{code:'yue',label:'繁體'}]" :key="option.code" type="button" :lang="option.code==='yue'?'yue-Hant-HK':option.code==='zh'?'zh-CN':'en'" :aria-pressed="lang===option.code" :class="{active:lang===option.code}" @click="lang=option.code">{{option.label}}</button></div><template v-if="ready&&!user"><button class="signin" @click="showAuth('login')">{{t('登录')}}</button><button class="cta" @click="showAuth('register')">{{L('免费注册','免費註冊','Sign up free')}}</button></template><details class="accountMenu" v-if="user" @keydown.esc="$event.currentTarget.open=false" @focusout="!$event.currentTarget.contains($event.relatedTarget)&&($event.currentTarget.open=false)">
<summary><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 6 0 0116 0v2"/></svg>{{L('账户','帳戶','Account')}} ⌄</summary>
<div><strong>{{user.email}}</strong><p>{{t(user.plan==='paid'?'付费账号':'免费账号')}}</p><button @click="logout">{{t('退出登录')}}</button></div></details></div></div>
<main>
<div v-if="!ready||busy" class="loading" role="status">{{t('正在加载')}}</div><div v-if="error" class="error-box" role="alert">{{t(error)}}</div>
<template v-if="ready&&!user">
<dialog ref="modal"><button class="closeLogin" aria-label="Close" @click="modal.close();error=''">×</button><section  class="panel auth-box"><h1>{{t(authMode==='login'?'登录':'注册')}}</h1><p>{{t('登录后按账号权限查看企业数据。')}}</p><div class="error-box" v-if="error">{{t(error)}}</div><form @submit.prevent="authenticate"><label>{{t('邮箱')}}<input v-model.trim="email" type="email" autocomplete="username" required maxlength="150"></label><label>{{t('密码')}}<input v-model="password" type="password" :autocomplete="authMode==='login'?'current-password':'new-password'" minlength="12" maxlength="128" required></label><p>{{t('密码至少12个字符。邮箱暂未验证，付费权限由管理员审核开通。')}}</p><div class="auth-actions"><button class="primary" :disabled="!!busy">{{t(authMode==='login'?'登录':'注册')}}</button><button type="button" @click="authMode=authMode==='login'?'register':'login';error=''">{{t(authMode==='login'?'创建免费账号':'已有账号，去登录')}}</button></div></form></section>
</dialog>
<div class="landing">
<section class="vista">
<svg class="harbour" viewBox="0 0 840 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<defs>
<pattern id="glass" width="7" height="9" patternUnits="userSpaceOnUse"><rect width="7" height="9" fill="#123655"/><path d="M1 1h3v4H1z" fill="#65cdce" opacity=".46"/></pattern>
<pattern id="mesh" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#89cdfa" opacity=".18"/></pattern>
<linearGradient id="facade" x2="1" y2=".5"><stop stop-color="#55c8cf"/><stop offset=".6" stop-color="#16618b"/><stop offset="1" stop-color="#102e52"/></linearGradient>
</defs>
<rect width="840" height="300" fill="url(#mesh)"/>
<g fill="none" stroke="#58accb" opacity=".36"><path v-for="i in 18" :transform="'translate(0 '+i*4+')'" d="M0 230Q164 170 238 152T408 108Q460 86 565 152T724 138L840 110"/></g>
<g fill="url(#glass)" stroke="#5dd4db" stroke-width=".6">
<rect v-for="r in towers" :x="r.x" :y="r.y" :width="r.w" :height="r.h"/>
<path d="M245 247V120l40-14v141M335 247V83l14-11v175M505 247V122h28v125M675 247V93l36 10v144"/>
<path fill="url(#facade)" d="M387 247V106l18-46 18 46v141M561 247V72l8-25h29l9 25v175"/>
<path d="M369 247V131l54-25v141M561 247V72h46v175M731 247V114h37v133"/>
</g>
<g fill="none" stroke="#a2f6ed" stroke-width="1.5"><path d="M395 86V36m17 42V21M370 131l53 58-53 58m53-141-53 83 53 58M405 61v67M561 72l8-25h29l9 25m-36 0v175m27-175v175M583 47v200M0 248h840"/></g>
<path v-for="i in 80" :d="'M'+i*11+' '+(251+i*17%49)+'h-'+(i*37%69)" stroke="#71c9e3" opacity=".48"/>
</svg>
<div><b>HKEX &nbsp; / &nbsp; TECHNOLOGY &nbsp; · &nbsp; {{guestFrame?.year}}</b>
<h1>{{heading}}</h1>
<p>{{L('追踪港股科技企业的用水、能耗与碳排放，对比企业绿色转型进展。','追蹤港股科技企業嘅用水、能耗同碳排放，比較企業綠色轉型進度。','Compare water use, energy and emissions across Hong Kong-listed tech companies.')}}</p>
<button @click="showAuth('register')">{{L('免费体验企业分析','免費試用企業分析','Try company analytics')}}　→</button></div></section>
<div class="linehead"><h2>{{L('行业概览','行業概覽','Industry overview')}}</h2>
<select v-if="guestFrame" v-model="fy" aria-label="Year"><option v-for="(f,i) in frames" :value="i">{{f.year}} {{L('年度','年度','FY')}}</option></select></div>
<template v-if="guestFrame">
<div class="stats"><article v-for="(k,i) in ['count',...keys]">
<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path :d="['M4 21V3H15V21M15 10H21V21H2M8 7h3M8 11h3M8 15h3','M12 2Q5 11 5 15a7 7 0 0014 0Q19 11 12 2ZM9 15q0 3 3 3','M14 2L4 14H11L10 22L20 10H13Z','M3 21L15 9M7 17Q2 5 21 3Q22 22 7 17Z'][i]"/></svg>{{i?avgWord+' · '+pretty(k):L('覆盖企业','涵蓋企業','Companies')}}</span>
<small v-if="i">{{avgWord}} </small><strong :title="i?raw(guestFrame.averages?.[k]?.mean,k):''" @click="rawKey=rawKey===k?'':k">{{i?compact(guestFrame.averages?.[k]?.mean,k):guestFrame.count}}</strong> <small>{{i?unit(k)+' · N = '+(guestFrame.averages?.[k]?.n??'—'):L('家','間','')}}</small>
<small v-if="i&&rawKey===k">{{raw(guestFrame.averages?.[k]?.mean,k)}}</small><svg class="spark" viewBox="0 0 112 40" role="img" :aria-label="frames.map(f=>f.year).join(', ')">
<path :d="spark(k)" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
<template v-for="(pt,j) in trace(k)"><circle v-if="pt" :cx="pt.x" :cy="pt.y" :r="j===fy?3.6:2.2" fill="currentColor"><title>{{frames[j].year}} · {{fmt(pt.v)}} {{i?unit(k):''}}</title></circle></template>
</svg></article></div>
<div class="linehead"><h2>{{L('企业对比','企業對比','Company comparison')}}</h2><div class="segment"><button v-for="k in keys" :aria-pressed="keyMetric===k" @click="keyMetric=k">{{metric(k)}}</button></div></div>
<div class="split"><article><h3>{{L('历年趋势','歷年趨勢','Annual trends')}} <small>{{L('百万','百萬','M')}} {{unit(keyMetric)}}</small></h3><div id="samplePlot"></div></article>
<article><h3>{{guestFrame.year}} · {{L('样本企业排名 · 降序','樣本企業排名 · 降序','Sample ranking · Descending')}}</h3>
<div v-for="c in samples" class="rank">{{c.name}} <small>{{c.code}}.HK</small><strong>{{compact(c.value,keyMetric)}} {{c.value==null?'':unit(keyMetric)}}</strong><div><div :style="{width:(100*(c.value||0)/(samples[0].value||1))+'%',background:c.color}"></div></div></div></article></div>
<article class="upgrade"><div><h3>{{L('深入分析企业表现','深入分析企業表現','Explore company performance')}}</h3>{{L('免费注册可查看样本企业的营收、资源强度与转型轨迹。付费账号可查看全部企业。','免費註冊可睇樣本企業嘅營收、資源強度同轉型軌跡。付費帳戶可睇全部企業。','Register for sample revenue, intensity and transition data. Paid accounts cover all companies.')}}</div><button class="cta" @click="showAuth('register')">{{t('创建免费账号')}}</button></article>
</template><button v-else-if="!busy" @click="preview">{{L('重新加载','重新載入','Reload')}}</button>
</div></template>
<template v-if="user">
<nav class="module-nav" :aria-label="t('分析模块')"><button v-for="(title,i) in nav" @click="go(menu[i]);$event.currentTarget.scrollIntoView({block:'nearest',inline:'nearest'})" :aria-current="group===i?'page':null" :class="{active:group===i}">{{t(title)}}</button></nav>
<section class="desk-head">
<h1>{{page===0?heading:nav[group]}}</h1>
<div class="headFilters"><label v-if="page===0">{{t('细分行业')}} <select v-model="sector"><option value="">{{t('全部细分行业')}}</option><option v-for="s in industries" :value="s">{{sectorName(s)}}</option></select></label>
<label v-if="[0,1,2,8,9].includes(page)">{{t('报告年份')}}<select v-model.number="year"><option v-for="yr in catalog.years" :value="yr">{{yr}}</option></select></label></div>
</section>
<nav class="modes" v-if="modes.length"><button v-for="m in modes" @click="jump(m)" :aria-current="activePart===m?'location':null" :class="{active:activePart===m}">{{partName(m)}}</button></nav>
<template v-if="page===0&&overview"><section class="board">
<section v-for="(list,i) in baskets" :style="{'--tone':tones[i]}">
<header><h2>{{groupLabels[i]}}</h2><div><button v-for="(txt,n) in [L('全部','全部','Both'),avgWord,middle]" :aria-pressed="linesShown[i]===n" @click="linesShown[i]=n"><b v-if="n===1"></b><i v-if="n===2"></i>{{txt}}</button></div></header>
<div class="board-grid">
<article v-for="k in list.filter(v=>focusOptions.includes(v))">
<h3>{{pretty(k)}} <button class="exportCSV" :disabled="insights.length!==catalog.years.length" @click="download(k)">{{L('导出','匯出','Export')}} CSV ↓</button></h3>
<div class="measure"><button v-for="j in linesShown[i]?[linesShown[i]]:[1,2]" :class="{median:j===2}" :title="raw(stat(k,j),k)" @click="rawKey=rawKey===k?'':k">
<small>{{j===1?avgWord:middle}}</small><strong>{{compact(stat(k,j),k)}}</strong><span v-if="stat(k,j)!=null">{{unit(k)}}</span></button></div>
<div class="raw" v-if="rawKey===k">{{year}} · <span v-for="j in linesShown[i]?[linesShown[i]]:[1,2]">{{j===1?avgWord:middle}} {{raw(stat(k,j),k)}}　</span></div>
<div class="mini" :id="'trend-'+k" v-show="rowsFor(k).some(r=>r?.n)"></div>
<p v-if="!rowsFor(k).some(r=>r?.n)" class="mini empty">{{insights.length<catalog.years.length?t('正在加载'):noData}}</p>
<footer><button @click="showRank(k,'detail')">{{L('查看企业明细','查看企業明細','Company details')}} ↗</button><button @click="showRank(k)">{{L('企业排名','企業排名','Ranking')}} →</button></footer>
</article></div></section></section><div class="research panel" id="ranks" v-if="panelMode">
<h3>{{sector?sectorName(sector):t('全部细分行业')}} · {{year}} · {{label(focusKey)}} · {{unit(focusKey)}}</h3>
<button v-if="panelMode==='rank'" @click="ascending=!ascending">{{ascending?L('升序 ↑','升序 ↑','Ascending ↑'):L('降序 ↓','降序 ↓','Descending ↓')}}</button>
<strong v-else>{{L('企业明细','企業明細','Company details')}}</strong> · {{ordered.length}}
<small v-if="!unlimited">{{L('仅展示账号可查样本，最多 6 家','僅展示帳戶可查樣本，最多 6 家','Accessible sample, up to 6 companies')}}</small>
<button @click="panelMode=''">{{t('关闭')}}</button>
<p v-if="!ordered.length">{{busy?t('正在加载'):noData}}</p>
<div v-else class="scroll" style="max-height:330px"><table><tr v-for="(r,i) in ordered"><td>{{panelMode==='rank'?i+1:r.company.code+'.HK'}}</td><th><button @click="profile(r.company.code)">{{companyName(r.company)}}</button></th><td>{{raw(r.values[focusKey],focusKey)}}</td></tr></table></div></div>
</template>
<template v-if="page===1||page===2||page===11"><section class="panel"><h2>{{t('构建你的对比组合')}}</h2><p>{{t('拖拽企业到下方区域，也可点击添加；点击已选企业移除。')}}</p><div class="filters"><label>{{t('查找企业')}}<input type="search" v-model="query" :placeholder="t('公司名称 / 股票代码')"></label><label>{{t('细分行业')}}<select v-model="industry"><option value="">{{t('全部细分行业')}}</option><option v-for="ind in industries" :value="ind">{{sectorName(ind)}}</option></select></label><label>{{t('营收币种')}}<select v-model="compareCurrency"><option value="">{{t('全部币种')}}</option><option v-for="code in comparisonCurrencyChoices" :value="code">{{currencyName(code)}}</option></select></label></div><div v-if="unlimited" class="auth-actions"><button @click="selected=optionsForYear.map(c=>c.code);comparison=[]">{{L('全选筛选结果','全選篩選結果','Select filtered')}}</button><button @click="selected=[];comparison=[]">{{L('清空选择','清空選擇','Clear')}}</button></div><details class="compare-picker" open>
<summary>{{t('选择企业')}} <small>{{t('已选企业')}} {{selected.length}}{{unlimited?'':' / 6'}} · {{optionsForYear.length}} {{L('家可选','間可選','available')}}</small></summary>
<div class="history-company-grid" :key="[query,industry,compareCurrency,year,lang].join('|')" role="group" :aria-label="t('选择企业')">
<button v-for="c in optionsForYear" :key="c.code" type="button" draggable="true" @dragstart="$event.dataTransfer.setData('text/plain',c.code)" @click="toggleCompare(c.code)" :disabled="!unlimited&&selected.length>=6&&!selected.includes(c.code)" :aria-pressed="selected.includes(c.code)" :class="{chosen:selected.includes(c.code)}">
<strong>{{t(companyName(c))}}</strong><span>{{c.code}}.HK <span class="currency-badge">{{currencyName(c.revenue_currencies?.[year])}}</span></span>
</button><p v-if="!optionsForYear.length">{{t('暂无匹配企业')}}</p></div></details><div class="drop" @dragover.prevent @drop.prevent="drop"><span v-if="!selected.length">{{t('拖拽企业到这里开始对比')}}</span><button v-for="code in selected" @click="toggleCompare(code)">{{t(companyName(catalog.companies.find(c=>c.code===code)))}} ×</button></div><p v-if="unlimited">{{t('已选企业')}} · {{selected.length}} · {{L('最多8项指标','最多8項指標','Up to 8 metrics')}}</p><p v-else class="protected-note">{{t('每次最多比较6家企业、8项指标。选择后点击查询，才会获取数据。')}}</p>
<div v-if="page!==11" class="field-picker"><label v-for="k in focusOptions"><input type="checkbox" v-model="fields" :value="k">{{label(k)}}</label></div><button class="primary" v-if="page!==11" @click="loadCompare" :disabled="!!busy">{{t('查询所选企业与指标')}}</button></section>
<section class="panel research" id="part-1" v-if="page===1"><details v-if="comparison.length"><summary>{{L('原始数值','原始數值','Raw values')}}</summary><div class="scroll"><table><tr><th>HKEX</th><th v-for="k in fields">{{label(k)}} ({{unit(k)}})</th></tr><tr v-for="r in comparison"><th>{{companyName(r.company)}} {{r.revenue_currency}}</th><td v-for="k in fields">{{display(r.values[k])}}</td></tr></table></div></details><h2>{{t('多维表现对比')}}</h2><p>{{t('每项指标按组内最大值归一为100；悬停显示原始值，空白表示未披露。对比遵循当前全局筛选。')}}</p><div v-if="mixedCurrencies" class="notice">{{t('所选企业营收币种不同，已隐藏营收和强度比较；绝对环境指标仍可比较。')}}</div><div v-if="comparison.length" id="compare" class="chart tall"></div><p v-else class="chart-empty">{{t('请先选择企业和指标并查询。')}}</p></section>
</template>
<details class="panel directory" v-if="page===8"><summary>{{t('可访问企业')}}</summary><div class="filters"><label>{{t('查找企业')}}<input type="search" v-model="query" :placeholder="t('公司名称 / 股票代码')"></label><label>{{t('细分行业')}}<select v-model="industry"><option value="">{{t('全部细分行业')}}</option><option v-for="ind in industries" :value="ind">{{sectorName(ind)}}</option></select></label></div><div class="catalog-grid" :key="[query,industry,lang].join()" tabindex="0"><p v-if="!companies.length">{{t('暂无匹配企业')}}</p><article :key="c.code" v-for="c in companies" class="catalog-card"><h3>{{t(companyName(c))}}</h3><small>{{c.code}}.HK · {{sectorName(c.industry)}}</small><small>{{c.years.join(' / ')}}</small><span class="currency-badge">{{currencyName(c.revenue_currencies?.[year])}}</span><button @click="profile(c.code);$event.currentTarget.closest('details').open=false;jump(8)" :disabled="!!busy">{{nav[1]}}</button></article></div></details>
<div class="research" v-if="[0,8,9,10,11,1].includes(page)">
<section :id="page===8?'part-8':page===1?'part-11':null" class="panel filters" v-if="page!==0&&page!==9"><h2 v-if="page===1">{{partName(11)}}</h2>
<label v-if="page!==8&&page!==11&&page!==1">{{t('细分行业')}}<select v-model="sector"><option value="">{{t('全部细分行业')}}</option><option v-for="s in industries" :value="s">{{sectorName(s)}}</option></select></label>
<template v-if="page===8">
<label>{{t('查找企业')}}<input type="search" v-model="historyQuery" :placeholder="t('公司名称 / 股票代码')"></label>
<label>{{t('选择企业')}}<select :value="revenueCompany" @change="profile($event.target.value)"><option v-for="c in companiesForProfile" :value="c.code">{{companyName(c)}} · {{c.code}}</option></select></label>
<button @click="add(revenueCompany);go(1)">{{L('加入企业对比','加入企業對比','Add to comparison')}}</button></template>
<label v-if="page!==10" v-show="page!==8||!profileTab">{{L('指标','指標','Metric')}}<select v-model="focusKey"><option v-for="k in focusOptions" :value="k">{{label(k)}} · {{unit(k)}}</option></select></label>
<template v-else><input v-model="phrase" type="search" :placeholder="L('搜索研究报告','搜尋研究報告','Search publications')"><select v-model="kind"><option value="">{{L('全部类别','全部類別','All types')}}</option><option value="industry">{{L('行业研究','行業研究','Industry')}}</option><option value="topic">{{L('专题研究','專題研究','Thematic')}}</option></select><select v-model="reportYear"><option value="">{{L('全部年份','全部年份','All years')}}</option><option v-for="y in [...new Set(library.map(d=>d.year))]" :value="y">{{y}}</option></select></template>
</section>
<section v-if="page===8&&currentCompany" class="panel">
<h2>{{companyName(currentCompany)}} · {{currentCompany.code}}.HK</h2><p>{{sectorName(currentCompany.industry)}} · FY {{year}} · {{currencyName(currentCompany.revenue_currencies?.[year])}}</p>

<div class="auth-actions"><button v-for="(txt,i) in [L('环境绩效','環境績效','Performance'),L('信息披露','資訊披露','Disclosure')]" :aria-pressed="profileTab===i" :class="{primary:profileTab===i}" @click="selectProfileTab(i)">{{txt}}</button></div>
</section>
<section v-if="page===9" class="panel">
<div id="part-9" class="disclose"><h2>{{partName(9)}}</h2>
<p v-if="user.plan!=='paid'">{{L('行业披露分析适用于付费账号','行業披露分析適用於付費帳戶','Available with a paid account')}}</p>
<template v-else>
<div class="auth-actions"><label>{{t('起始年份')}} <select v-model.number="fromFY"><option v-for="y in catalog.years.filter(y=>y<=year)" :value="y">{{y}}</option></select></label>
<label><input type="checkbox" v-model="fixedPanel"> {{L('固定样本','固定樣本','Fixed cohort')}}</label></div>
<div class="auth-actions"><button :class="{primary:!selectedSectors.length}" @click="selectedSectors=[]">{{t('全部细分行业')}}</button><label v-for="g in Object.keys(matrix)"><input type="checkbox" v-model="selectedSectors" :value="g"> {{sectorName(g)}}</label></div>
<p>{{L('按有指标记录的企业统计。直接披露按原文提取与披露标记共同识别。少于 5 家的行业不计入汇总。','按有指標記錄嘅企業統計。直接披露按原文提取同披露標記識別。少於 5 間嘅行業不計入彙總。','Companies with metric records. Reported requires both extraction and reporting tags. Sectors below five companies are excluded.')}}</p>
<template v-if="!fetching">
<div class="kpis"><div class="kpi" v-for="(v,i) in [summaryFY.counts[0],summaryFY.known,summaryFY.complete]"><small>{{words[i]}} · FY {{year}}</small><strong>{{pct(v,i===2?summaryFY.n:summaryFY.total)}}</strong>{{v}} / {{i===2?summaryFY.n:summaryFY.total}}</div></div>
<h2>{{L('行业披露热力图','行業披露熱力圖','Sector disclosure heatmap')}}</h2>
<div class="auth-actions"><button v-for="i in [1,0]" :class="{primary:direct===!!i}" @click="direct=!!i">{{words[1-i]}}</button><select v-model.number="category"><option v-for="(c,i) in categories" :value="i">{{c}}</option></select></div>
<p v-if="category>0">{{L('分母为行业全样本，非核心指标不影响顶部统计。','分母為行業全樣本，非核心指標不影響頂部統計。','All sector members included. Headline figures always use the core six.')}}</p>
<div class="scroll"><table class="heat"><tr><th>{{t('细分行业')}}</th><th v-for="k in columns">{{label(k)}}</th></tr>
<tr v-for="g in groupsShown"><th>{{sectorName(g)}}</th><td v-for="k in columns">
<button v-for="r in [combined(year,g,k)]" :disabled="!r.total" :style="heat(r)" :aria-pressed="drill?.g===g&&drill?.k===k" @click="resetDrill();drill={g,k,r}">{{pct(r.value,r.total)}}<small v-if="r.total">{{r.value}} / {{r.total}}</small></button></td></tr></table></div>
<div class="auth-actions"><span v-for="(s,i) in states"><b :style="{background:palette[i]}"></b>{{sourceNameText(s)}}</span></div>
<article v-if="drill?.g"><h3>{{sectorName(drill.g)}} · {{label(drill.k)}}</h3>
<p><span v-for="(n,i) in drill.r.counts">{{sourceNameText(states[i])}} {{n}}　</span></p>
<button @click="showList" :disabled="!!busy">{{t('可访问企业')}}</button> <button @click="resetDrill">{{t('关闭')}}</button>
<div class="scroll"><button v-for="c in catalog.companies.filter(c=>names[c.code])" @click="inspectCompany(c.code)">{{companyName(c)}} · {{sourceNameText(names[c.code])}}</button></div></article>
<h2>{{L('来源构成与两率差距','來源構成與兩率差距','Sources and availability gap')}}</h2>
<div v-for="r in breakdown" class="sourcebar"><span>{{label(r.k)}}</span><div><i v-for="(n,i) in r.counts" :title="sourceNameText(states[i])+' '+n+' / '+r.total" :style="{width:r.total?n*100/r.total+'%':'0',background:palette[i]}"></i></div><strong>{{r.total?r.gap.toFixed(2)+' pp':'N/A'}}</strong></div>
<h2>{{L('历年披露变化','歷年披露變化','Disclosure trends')}} · {{drill?.g?sectorName(drill.g)+" / ":""}}{{drill?label(drill.k):categories[0]}}</h2>
<select :value="drill?.k||''" @change="resetDrill();if($event.target.value)drill={k:$event.target.value}"><option value="">{{categories[0]}}</option><option v-for="k in columns" :value="k">{{label(k)}}</option></select>
<div id="rates"></div>
<div class="scroll"><table><tr><th>FY</th><th>N</th><th>{{words[0]}}</th><th>{{words[1]}}</th><template v-if="drill"><th>{{L('可比企业','可比企業','Matched')}}</th><th v-for="w in words.slice(3)">{{w}}</th></template></tr>
<tr v-for="r in timeline"><th>{{r.y}}</th><td>{{r.n||'—'}}</td><td>{{pct(r.counts[0],r.total)}}</td><td>{{pct(r.known,r.total)}}</td><template v-if="drill"><td>{{r.paired||'—'}}</td><td v-for="v in r.events">{{r.paired?v:'—'}}</td></template></tr></table></div>
<p>{{L('选择单项查看新增、中断和恢复。仅比较相邻有记录且来源明确的年度，恢复须在区间内有更早的直接披露。','選擇單項睇新增、中斷同恢復。只比較相鄰有記錄且來源明確嘅年度，恢復須有更早嘅直接披露。','Choose a metric for changes. Adjacent years with known sources only. Restoration requires earlier reporting within the period.')}}</p>
</template></template></div>

</section><section class="panel" v-if="page===9" id="part-12"><h2>{{partName(12)}}</h2><template v-if="currentInfo.coverage">
<p>{{L('有指标记录的企业','有指標記錄嘅企業','Companies with metric records')}} · {{currentInfo.sample}} · {{L('终审状态待核','終審狀態待核','Review status unavailable')}}</p>
<div v-if="false" class="kpis"><div class="kpi" v-for="(v,k) in disclosureStats"><small>{{k}}</small><strong>{{v}}</strong></div></div>
<div class="scroll"><table><thead><tr><th>{{L('来源','來源','Source')}}</th><th v-for="y in insights">{{y.year}}</th></tr></thead><tbody>
<tr v-for="k in ['pue','wue','cooling','disclosure']"><th>{{label(k)}}</th><td v-for="r in insights" :style="{background:'rgba(25,140,132,'+(r.items?.[k]?.available/r.sample*.34||0)+')'}"><button @click="year=r.year">{{r.items?.[k]?.available??'—'}} / {{r.sample??'—'}}</button></td></tr>
</tbody></table></div>
<p >{{L('全样本可得性，数据中心适用范围待确认','全樣本可得性，適用範圍待確認','All records · applicability unconfirmed')}}</p>
<div v-for="(v,k) in currentInfo.items?.pue?.sources">{{sourceNameText(k)}} · {{v}}<progress :value="v" :max="currentInfo.sample"></progress></div>
</template><p v-else>{{L('暂无可用的披露统计','暫無可用統計','Disclosure statistics unavailable')}}</p>
</section>
<section class="panel disclosure-view" v-if="page===8&&profileTab===1">
<h2>{{L('信息披露矩阵','資訊披露矩陣','Disclosure matrix')}}</h2>
<p v-if="latestRow&&profileTab&&core.every(k=>k in latestRow.values)">{{L('标准化可得率','標準化可得率','Available')}} · {{core.filter(k=>latestRow.values[k]!=null).length}} / 6　{{L('直接披露率','直接披露率','Reported')}} · {{pct(core.filter(k=>latestRow.sources[k]==='REPORTED').length,6)}}</p><div class="scroll" v-if="page===8&&profileRows.length"><table><tr><th>{{L('指标','指標','Metric')}}</th><th v-for="r in profileRows">{{r.year}}</th></tr><tr v-for="k in focusOptions.filter(k=>k!=='carbon')"><th>{{label(k)}} · {{unit(k)}}</th><td v-for="r in profileRows" :class="profileTab?r.sources[k]:''">{{display(r.values[k])}} <small v-if="profileTab">{{sourceNameText(r.sources[k])}}</small></td></tr></table></div>
<p v-if="!profileRows.length">{{busy?t('正在加载'):L('暂无披露记录','暫無披露記錄','No disclosure records')}}</p>
</section>
<section class="panel performance-view" v-else-if="page!==0&&page!==10">
<h2 v-if="page===9">PUE · {{partName(11)}}</h2><h2 v-else>{{label(focusKey)}} · {{seriesMode===1?L('同比','按年變化','YoY')+' (%)':seriesMode===2?L('基期指数','基期指數','Index')+' (100)':unit(focusKey)}}</h2>
<template v-if="page===8||page===11||page===1">
<div class="auth-actions"><button class="primary" @click="readSeries" :disabled="!!busy||(page!==8&&!selected.length)">{{t('查看历史表现')}}</button><select v-model.number="seriesMode"><option :value="0">{{L('实际值','實際值','Actual')}}</option><option :value="1">{{L('同比','按年變化','YoY')}} (%)</option><option :value="2">{{L('基期指数','基期指數','Index')}} · 100</option></select></div>
<div class="scroll" v-if="profileRows.length"><table><tr><th>{{label(focusKey)}}</th><th v-for="r in catalog.years">{{r}}</th></tr><tr v-for="r in trendRows"><th>{{r.name}}</th><td v-for="v in r.data">{{display(v)}}</td></tr></table></div>

</template>
<template v-if="page===8&&!seriesMode&&currentInfo.stats?.[focusKey]"><p>{{L('行业样本','行業樣本','Peers')}} · {{currentInfo.stats[focusKey].n}}　 P25 / P50 / P75　{{display(currentInfo.stats[focusKey].q1)}} / {{display(currentInfo.stats[focusKey].median)}} / {{display(currentInfo.stats[focusKey].q3)}}</p>
<p v-if="page===8&&currentInfo.paired">{{L('可比企业同比','可比企業按年變化','Matched YoY')}} · {{currentInfo.paired}}　{{display(currentInfo.change)}} %</p></template>
<div id="study" v-show="![1,8,11].includes(page)||profileRows.length"></div>
</section>

</div>

<section class="panel" id="part-2" v-if="page===1||page===2"><h2>{{partName(2)}}</h2><div class="filters"><label>{{L('气泡大小','氣泡大小','Bubble size')}}<select v-model="bubbleBy"><option value="">—</option><option v-for="k in fields.filter(k=>['revenue','carbon','energy','water'].includes(k))" :value="k">{{label(k)}}</option></select></label><label>{{t('横轴')}}<select v-model="x"><option v-for="k in numericFields.filter(k=>fields.includes(k))" :value="k">{{label(k)}}</option></select></label><label>{{t('纵轴')}}<select v-model="y"><option v-for="k in numericFields.filter(k=>fields.includes(k))" :value="k">{{label(k)}}</option></select></label><label class="check"><input type="checkbox" v-model="logScale">{{t('对数坐标（仅正值）')}}</label></div><p>{{t('强度使用全年合并营收，按百万原币计算；不同币种不混算。')}}</p><div v-if="mixedCurrencies" class="notice">{{t('所选企业营收币种不同，已隐藏营收和强度比较；绝对环境指标仍可比较。')}}</div><div v-if="comparison.some(c=>typeof c.values[x]==='number'&&typeof c.values[y]==='number')" id="scatter" class="chart tall"></div><p v-else class="chart-empty">{{t('请先选择企业和指标并查询。')}}</p><div class="legend industry-legend"><span v-for="(ind,i) in Object.keys(SECTORS)"><i class="dot" :style="{background:COLORS[i]}"></i>{{sectorName(ind)}}</span></div></section><section v-if="page>=3&&page<=8" :id="page===8?'part-7':null" class="panel history-panel">
  <h2>{{t(page===8?'增长与环境脱钩':page===6?'所选企业转型结构':'企业历史表现')}}</h2>
  <div class="filters history-filters"><label v-if="page!==8">{{t('细分行业')}}<select v-model="sector" @change="historySelected=[]"><option value="">{{t('全部细分行业')}}</option><option v-for="s in industries" :value="s">{{sectorName(s)}}</option></select></label>
    <label>{{t('起始年份')}}<select v-model.number="historyFrom"><option v-for="yr in catalog.years" :value="yr">{{yr}}</option></select></label>
    <label>{{t('截止年份')}}<select v-model.number="historyTo"><option v-for="yr in catalog.years.filter(y=>y>=historyFrom)" :value="yr">{{yr}}</option></select></label>
    <label>{{t('分析币种')}}<select v-model="analysisCurrency"><option v-if="!currencyChoices.length" value="">{{t('营收待补全')}}</option><option v-for="code in currencyChoices" :value="code">{{currencyName(code)}}</option></select></label>
  </div>
  <template v-if="page!==8">
    <div class="selection-heading"><h3>{{t('选择企业')}} <small>{{historySelected.length}}{{unlimited?'':' / 3'}}</small></h3><label>{{t('查找企业')}}<input type="search" v-model="historyQuery" :placeholder="t('公司名称 / 股票代码')"></label></div>
    <div v-if="unlimited" class="auth-actions"><button @click="historySelected=historyCandidates.map(c=>c.code)">{{L('全选筛选结果','全選篩選結果','Select filtered')}}</button><button @click="historySelected=[]">{{L('清空选择','清空選擇','Clear')}}</button></div><div class="history-company-grid" role="group" :aria-label="t('选择企业')"><button v-for="c in historyCandidates" type="button" :class="{chosen:historySelected.includes(c.code)}" :aria-pressed="historySelected.includes(c.code)" :disabled="!historySelected.includes(c.code)&&!unlimited&&historySelected.length>=3" @click="toggleHistory(c.code)"><strong>{{t(companyName(c))}}</strong><span>{{c.code}}.HK <span class="currency-badge">{{currencySummary(c)}}</span></span></button></div>
    <p v-if="!historyCandidates.length" class="chart-empty">{{t('暂无匹配企业')}}</p>
    <div class="selected-history" v-if="historySelected.length"><span>{{t('已选企业')}}</span><button v-for="c in selectedHistoryCompanies" @click="toggleHistory(c.code)">{{t(companyName(c))}} ×</button></div>
  </template>
  <details class="currency-years" v-if="(page===8&&revenueCompany)||(page!==8&&historySelected.length)"><summary>{{t('历年营收币种')}}</summary><div v-for="c in catalog.companies.filter(c=>page===8?c.code===revenueCompany:historySelected.includes(c.code))"><strong>{{t(companyName(c))}}</strong><span v-for="yr in c.years.filter(y=>y>=historyFrom&&y<=historyTo)">{{yr}} · {{currencyName(c.revenue_currencies?.[yr])}}</span></div></details>
  <div class="history-actions"><button class="primary" @click="loadHistory" :disabled="!!busy||!analysisCurrency||(page===8?!revenueCompany:!historySelected.length)">{{t('查看历史表现')}}</button><span v-if="analysisCurrency">{{t('当前币种')}}: {{currencyName(analysisCurrency)}}</span></div>
  <div v-if="historyCurrencyMismatch" class="error-box">{{t('营收币种已更新，请重新选择分析币种。')}}</div>
  <article v-for="mode in (page===8?[7]:[3,4,5,6])" :id="mode===7?null:'part-'+mode" class="figure">
    <h2 v-if="mode!==7">{{partName(mode)}}</h2>
    <p v-else>{{companyName(currentCompany)}} · {{analysisCurrency}}</p>
    <template v-if="validHistory.length&&(mode===4||historySufficient)&&!historyCurrencyMismatch">
    <div class="filters" v-if="mode>=5"><label>{{t('基准年')}}<select v-model.number="startYear"><option v-for="yr in historyYears.slice(0,-1)" :value="yr">{{yr}}</option></select></label><label v-if="mode===5">{{t('结束年')}}<select v-model.number="endYear"><option v-for="yr in historyYears.filter(v=>v>startYear)" :value="yr">{{yr}}</option></select></label></div>
    <div v-if="mode===4" class="timeline"><button @click="togglePlay" :disabled="historyYears.length<2">{{t(playing?'暂停':'播放')}}</button><input type="range" :min="historyYears[0]" :max="historyYears.at(-1)" step="1" v-model.number="frame" :aria-label="t('报告年份')"><span class="year">{{frame}}</span></div>
    <p v-if="mode===7">{{t('基准年指数为100')}}</p>
    <div :id="'history-'+mode" class="chart tall"></div>
    <div class="legend industry-legend" v-if="mode===4||mode===5"><span v-for="(ind,i) in Object.keys(SECTORS)"><i class="dot" :style="{background:COLORS[i]}"></i>{{sectorName(ind)}}</span></div>
  </template>
  <p v-else class="chart-empty">{{t(validHistory.length&&!historySufficient?'至少需要两个有效年份':historyLoaded?'所选范围暂无可用数据':'选择企业、年份和币种后查看历史表现')}}</p></article>
</section>
<div v-if="user" class="research publications"><section class="panel" v-if="page!==1&&page!==11&&(documents.length||page===10||page===8)">
<h2>{{page===8?L('公司年度简报','公司年度簡報','Annual brief'):nav[5]}}</h2>
<p v-if="!documents.length">{{L('暂无已发布报告','暫無已發布報告','No publications available')}}</p>
<article v-for="d in documents.slice(0,page===8?1:undefined)"><h3>{{d.title}} · {{d.year}}</h3><small>{{d.date}}</small><p>{{d.summary}}</p><a :href="'/api/library/'+d.id" target="_blank" rel="noopener">PDF ↗</a>　<a :href="'/api/library/'+d.id+'?save=true'">{{L('下载','下載','Download')}}</a></article></section></div>
<section v-if="false" class="panel"><h2>{{t('查询说明')}}</h2><p>{{t('明细查询按账号记录，切换语言、退出或更换浏览器不会重置额度。导出暂未开放。')}}</p><p>{{t('每日数据单元上限')}}: {{catalog.policy.daily_cells}} · {{t('近30日上限')}}: {{catalog.policy.rolling_30d_cells}}</p><div v-if="page!==11" class="field-picker"><label v-for="k in focusOptions"><input type="checkbox" v-model="fields" :value="k">{{label(k)}}</label></div></section>
</template>
<footer class="siteEnd">
<div><strong>© {{new Date().getFullYear()}} ESG Insight</strong>
<a href="https://szcentre.hkubs.hku.hk/szri/AI" target="_blank" rel="noopener">{{L('香港大学经管学院深圳研究院人工智能研究所','香港大學經管學院深圳研究院人工智能研究所','Institute of Artificial Intelligence, HKU Business School Shenzhen Research Institute')}} ↗</a></div>
<div><button v-for="(v,i) in [L('数据说明','數據說明','Data notes'),L('研究方法','研究方法','Methodology'),L('关于我们','關於我們','About us')]" :aria-expanded="foot===i" @click="foot=foot===i?null:i">{{v}} {{foot===i?'−':'+'}}</button></div>
<p v-if="foot===0">{{L('本页覆盖港股科技与通信行业（SASB Technology & Communications），含电信服务。各指标按当年有有效数据的企业分别计算，计入零值，排除缺失值。不同指标和年份覆盖的企业可能不同。','本頁涵蓋港股科技與通訊行業（SASB Technology & Communications），包括電訊服務。各指標按當年有有效數據的企業分別計算，計入零值，排除缺失值。不同指標和年份涵蓋的企業可能不同。','Coverage includes Hong Kong-listed SASB Technology & Communications companies, including telecommunications. Each annual statistic includes valid observations and zeros, excluding missing values. Coverage varies by year and metric.')}}</p>
<p v-if="foot===1">{{L('企业均值为各企业有效值的算术平均数，每家企业权重相同。中位数为排序后的中间值，样本数为偶数时取中间两项的平均值。','企業均值為有效數值的算術平均數，各企業權重相同。中位數是排序後的中間值，樣本數為偶數時取中間兩項的平均值。','The mean weights each reporting company equally. The median is the middle observation, or the average of the two middle observations for an even sample.')}}</p>
<p v-if="foot===2">{{L('ESG Insight 展示港股科技企业的水资源利用、能源消耗与碳排放，支持企业对比与绿色转型研究。','ESG Insight 展示港股科技企業的水資源利用、能源消耗與碳排放，支援企業比較與綠色轉型研究。','ESG Insight tracks water, energy and emissions across Hong Kong-listed technology companies for benchmarking and transition research.')}}</p>
</footer>
</main>
<div class="modal" v-if="detail" @click.self="detail=null"><section class="drawer" role="dialog" aria-modal="true" :aria-label="t('企业完整画像')"><div class="drawer-head"><div><h1>{{t(companyName(detail.company))}}</h1><p>{{detail.company.code}}.HK · {{detail.year}}</p><p>{{sectorName(detail.company.industry)}}</p></div><button @click="detail=null">{{t('关闭')}}</button></div><p v-if="detail.revenue_source">{{t('数据来源')}} · {{detail.revenue_currency}} · <a :href="detail.revenue_source.source_url" target="_blank" rel="noopener noreferrer">{{t('查看来源')}}</a></p><div class="details"><div class="detail" v-for="(value,k) in detail.values"><small>{{label(k)}} · {{unit(k)}} {{['revenue','waterI','energyI','carbonI'].includes(k)?detail.revenue_currency:''}}</small><strong>{{typeof value==='number'?fmt(value):t(value||'未披露')}}</strong><div class="metric-status">{{t(detail.status[k]==='backend_web_supplement'?'数据来源':detail.status[k]==='available'?'有效结果':detail.status[k]==='unresolved'?'待核验':'未披露')}}</div></div></div></section></div>
`}).mount('#app');
