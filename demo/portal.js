const {createApp,ref,computed,watch,nextTick,onMounted,onUnmounted}=Vue;
const {lang,t,translateOptions,setDocument}=ESG_I18N;
const SECTORS={'Internet Media & Services':'互联网媒体与服务','Telecommunication Services':'电信服务','Semiconductors':'半导体','Hardware':'硬件','Software & IT Services':'软件与 IT 服务','Electronic Manufacturing Services & Original Design Manufacturing':'电子制造与 ODM'};
const COLORS=['#2461cc','#008675','#7951c2','#d37322','#1689aa','#b88500'];
const fmt=v=>v===null||v===undefined?t('未披露'):Number(v).toLocaleString(lang.value==='en'?'en-GB':lang.value==='yue'?'zh-HK':'zh-CN',{maximumFractionDigits:2});
const companyName=c=>c?(lang.value==='en'?(c.english||c.name):c.name):'';
const sectorName=s=>t(SECTORS[s]||s);
const sourceName=k=>({water:'总取水量',energy:'总能源消耗量',carbon:'运营碳排放（S1+S2）'})[k]||k;
createApp({setup(){
const user=ref(null),ready=ref(false),page=ref(0),year=ref(2025),catalog=ref({companies:[],years:[],fields:{},policy:{}}),overview=ref(null),busy=ref(0),error=ref(''),authMode=ref('login'),email=ref(''),password=ref(''),selected=ref([]),fields=ref(['water','energy','carbon','revenue','waterI','energyI','carbonI']),detail=ref(null),comparison=ref([]),industry=ref(''),query=ref(''),x=ref('energy'),y=ref('water'),logScale=ref(false),revenueCompany=ref(''),history=ref([]),frame=ref(2025),playing=ref(false);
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
const numericFields=computed(()=>Object.keys(catalog.value.fields).filter(k=>k!=='cooling'));
const label=k=>t(catalog.value.fields[k]?.name||sourceName(k));
const unit=k=>catalog.value.fields[k]?.unit||({water:'m³',energy:'MWh',carbon:'tCO₂e'})[k]||'';
const isMember=computed(()=>!!user.value);
const mixedCurrencies=computed(()=>new Set(comparison.value.map(c=>c.revenue_currency).filter(Boolean)).size>1);
const historyYears=computed(()=>[...new Set(history.value.filter(c=>c.values.revenue>0).map(c=>c.year))].sort());
const validHistory=computed(()=>history.value.filter(c=>c.values.revenue>0));
const historyCurrencyMismatch=computed(()=>new Set(validHistory.value.map(c=>c.revenue_currency).filter(Boolean)).size>1||validHistory.value.some(c=>c.revenue_currency!==analysisCurrency.value));
const startYear=ref(2020),endYear=ref(2025);
const historySelected=ref([]),analysisCurrency=ref(''),historyFrom=ref(2020),historyTo=ref(2025),historyQuery=ref(''),lastRefresh=ref('');
const historyLoaded=ref(false);
const historySufficient=computed(()=>page.value===4?validHistory.value.length>0:page.value===7?historyYears.value.length>=2:[...new Set(validHistory.value.map(c=>c.company.code))].some(code=>validHistory.value.filter(c=>c.company.code===code).length>=2));
const compareCurrency=ref('');
const comparisonCurrencyChoices=computed(()=>[...new Set(catalog.value.companies.map(c=>c.revenue_currencies?.[year.value]).filter(Boolean))].sort());
let refreshTimer;
const currencyName=code=>{const key=({CNY:'人民币',HKD:'港元',USD:'美元',EUR:'欧元',GBP:'英镑',JPY:'日元',SGD:'新加坡元',TWD:'新台币'})[code];return code?(key?code+' · '+t(key):code):t('营收待补全')};
const companyCurrencies=(c,from=historyFrom.value,to=historyTo.value)=>[...new Set(c.years.filter(y=>y>=from&&y<=to).map(y=>c.revenue_currencies?.[y]).filter(Boolean))];
const currencySummary=c=>companyCurrencies(c).map(currencyName).join(' / ')||t('营收待补全');
const currencyChoices=computed(()=>[...new Set(catalog.value.companies.flatMap(c=>companyCurrencies(c)))].sort());
const historyCandidates=computed(()=>catalog.value.companies.filter(c=>(!analysisCurrency.value||companyCurrencies(c).includes(analysisCurrency.value))&&(page.value===7||!historyQuery.value||`${c.name} ${c.english} ${c.code}`.toLowerCase().includes(historyQuery.value.toLowerCase()))).sort(byCompanyName));
const selectedHistoryCompanies=computed(()=>catalog.value.companies.filter(c=>historySelected.value.includes(c.code)));
function resetHistory(){historyRevision++;history.value=[];historyLoaded.value=false;playing.value=false;error.value='';if(page.value>=3)dispose()}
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
 const kept=historySelected.value.filter(code=>eligible.some(c=>c.code===code));if(kept.join(',')!==historySelected.value.join(','))historySelected.value=kept;
 if(!eligible.some(c=>c.code===revenueCompany.value))revenueCompany.value=eligible[0]?.code||'';
}
async function refreshCatalog(){
 if(!user.value||busy.value)return;
 try{const data=await api('/api/catalog');const changed=JSON.stringify(data.companies)!==JSON.stringify(catalog.value.companies);
 catalog.value=data;lastRefresh.value=new Date().toLocaleTimeString(lang.value==='en'?'en-GB':'zh-CN',{hour:'2-digit',minute:'2-digit'});
 if(changed){selected.value=selected.value.filter(code=>data.companies.some(c=>c.code===code));comparison.value=[];compareRevision++;detail.value=null;detailRevision++;resetHistory();alignHistorySelection()}
 if(!data.years.includes(year.value)&&data.years.length)year.value=Math.max(...data.years);
 if(data.years.length){if(!data.years.includes(historyFrom.value))historyFrom.value=Math.min(...data.years);if(!data.years.includes(historyTo.value))historyTo.value=Math.max(...data.years)}
 if(page.value===0)await loadOverview();
 }catch(e){report(e)}
}
function clearData(){revision++;detailRevision++;compareRevision++;historyRevision++;overview.value=null;comparison.value=[];detail.value=null;selected.value=[];historySelected.value=[];history.value=[];revenueCompany.value='';analysisCurrency.value='';playing.value=false;catalog.value={companies:[],years:[],fields:{},policy:{}};dispose()}
async function api(path,body){busy.value++;try{const response=await fetch(path,{credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},...(body?{method:'POST',body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok){if(response.status===401&&data.error==='login_required'){user.value=null;clearData()}throw new Error(data.error||'service_unavailable')}return data}finally{busy.value--}}
const report=e=>{error.value=e.message==='Failed to fetch'?'connection_failed':e.message};
async function loadCatalog(){const version=++revision;const data=await api('/api/catalog');if(version!==revision)return;catalog.value=data;if(data.years.length){if(!data.years.includes(year.value))year.value=Math.max(...data.years);historyFrom.value=Math.min(...data.years);historyTo.value=Math.max(...data.years)}fields.value=fields.value.filter(k=>k in data.fields);revenueCompany.value=data.companies.find(c=>c.years.includes(year.value))?.code||'';lastRefresh.value=new Date().toLocaleTimeString(lang.value==='en'?'en-GB':'zh-CN',{hour:'2-digit',minute:'2-digit'});await loadOverview()}
async function loadOverview(){const version=++revision;overview.value=null;if(!catalog.value.years.includes(year.value)){dispose();return}try{const data=await api('/api/overview?'+new URLSearchParams({year:year.value}));if(version!==revision)return;overview.value=data;await nextTick();render()}catch(e){if(version===revision)report(e)}}
async function authenticate(){error.value='';try{const data=await api('/api/'+authMode.value,{email:email.value,password:password.value});password.value='';clearData();user.value=data.user;await loadCatalog()}catch(e){password.value='';report(e)}}
async function logout(){error.value='';try{await api('/api/logout',{});user.value=null;clearData()}catch(e){report(e)}}
function go(i){if((i===7)!==(page.value===7))resetHistory();page.value=i;error.value='';playing.value=false;nextTick(render)}
function add(code){if(!selected.value.includes(code)&&(unlimited.value||selected.value.length<6)){selected.value.push(code);comparison.value=[]}}
function drop(e){const code=e.dataTransfer.getData('text/plain');if(catalog.value.companies.some(c=>c.code===code))add(code)}
async function fetchCompany(code,requested,reportYear=year.value){return api('/api/company/'+encodeURIComponent(code)+'?'+new URLSearchParams({year:reportYear,fields:requested.join(',')}))}
async function loadHistory(){error.value='';playing.value=false;history.value=[];historyLoaded.value=false;const version=++historyRevision;try{const codes=page.value===7?[revenueCompany.value]:historySelected.value;if(!codes[0]||(!unlimited.value&&codes.length>3))throw new Error('select_companies');if(!analysisCurrency.value)throw new Error('select_analysis_currency');const result=[];if(unlimited.value){
 const selectedSet=new Set(codes)
 for(const yr of catalog.value.years){
  if(yr<historyFrom.value||yr>historyTo.value)continue
  const group=catalog.value.companies.filter(c=>selectedSet.has(c.code)&&c.years.includes(yr)&&c.revenue_currencies?.[yr]===analysisCurrency.value).map(c=>c.code)
  result.push(...await batchRead(group,['revenue','waterI','energyI','carbonI','water','energy','carbon'],yr,()=>version===historyRevision))
  if(version!==historyRevision)return
 }
 result.sort((a,b)=>a.year-b.year)
}else for(const code of codes){const c=catalog.value.companies.find(c=>c.code===code);if(!c)continue;for(const yr of c.years.filter(yr=>yr>=historyFrom.value&&yr<=historyTo.value&&c.revenue_currencies?.[yr]===analysisCurrency.value)){result.push(await fetchCompany(code,['revenue','waterI','energyI','carbonI','water','energy','carbon'],yr));if(version!==historyRevision)return}}history.value=result;historyLoaded.value=true;frame.value=historyYears.value.at(-1)||year.value;startYear.value=historyYears.value[0]||year.value;endYear.value=historyYears.value.at(-1)||year.value;await nextTick();render()}catch(e){if(version===historyRevision)report(e)}}
function togglePlay(){playing.value=!playing.value}
async function openCompany(code){error.value='';detail.value=null;const version=++detailRevision;try{if(!fields.value.length||fields.value.length>8)throw new Error('select_one_to_eight_fields');const data=await fetchCompany(code,fields.value);if(version===detailRevision)detail.value=data}catch(e){if(version===detailRevision)report(e)}}
async function loadCompare(){error.value='';comparison.value=[];const version=++compareRevision;try{if(!selected.value.length)throw new Error('select_companies');if(!fields.value.length||fields.value.length>8)throw new Error('select_one_to_eight_fields');const requested=[...fields.value],codes=[...selected.value];const items=unlimited.value?await batchRead(codes,requested,year.value,()=>version===compareRevision):[];if(version!==compareRevision)return;if(!unlimited.value)for(const code of codes){items.push(await fetchCompany(code,requested));if(version!==compareRevision)return}comparison.value=items;await nextTick();render()}catch(e){if(version===compareRevision)report(e)}}
function dispose(){charts.forEach(c=>c.dispose());charts=[]}
function chart(id,options,click){const el=document.getElementById(id);if(!el)return;const ch=echarts.init(el);charts.push(ch);ch.setOption(translateOptions({animationDuration:350,textStyle:{fontFamily:'Arial,Microsoft YaHei,sans-serif'},color:COLORS,tooltip:{confine:true},...options}));if(click)ch.on('click',click)}
const industryColor=c=>COLORS[Object.keys(SECTORS).indexOf(c.company.industry)]||COLORS[0];
function changes(end){const result=[];for(const code of [...new Set(validHistory.value.map(c=>c.company.code))]){const a=validHistory.value.find(c=>c.company.code===code&&c.year===startYear.value),b=validHistory.value.find(c=>c.company.code===code&&c.year===end);if(a&&b&&a.values.energyI>0&&a.values.waterI>0&&typeof b.values.energyI==='number'&&typeof b.values.waterI==='number'){result.push({company:b.company,dx:(b.values.energyI/a.values.energyI-1)*100,dy:(b.values.waterI/a.values.waterI-1)*100})}}return result}
function renderHistory(){if(!validHistory.value.length||!historySufficient.value||historyCurrencyMismatch.value)return;
 const axis=(key)=>({type:'value',name:label(key)+'\n'+unit(key),nameLocation:'middle',nameGap:42,nameTextStyle:{fontSize:11},splitLine:{lineStyle:{color:'#edf0f3'}}});
 const grid={left:85,right:35,top:50,bottom:85};
 if(page.value===3){const series=[];for(const code of [...new Set(validHistory.value.map(c=>c.company.code))]){const ps=history.value.filter(c=>c.company.code===code).sort((a,b)=>a.year-b.year);if(ps.filter(c=>typeof c.values.energyI==='number'&&typeof c.values.waterI==='number').length<2)continue;series.push({name:companyName(ps[0].company),type:'line',lineStyle:{width:3},symbolSize:10,connectNulls:false,data:ps.map(c=>typeof c.values.energyI==='number'&&typeof c.values.waterI==='number'?{value:[c.values.energyI,c.values.waterI],year:c.year}:{value:[null,null],year:c.year}),label:{show:true,position:'top',formatter:p=>String(p.data.year)}})}chart('history-chart',{grid,legend:{type:'scroll'},xAxis:axis('energyI'),yAxis:axis('waterI'),tooltip:{formatter:p=>`${p.seriesName} · ${p.data.year}<br>${fmt(p.value[0])} / ${fmt(p.value[1])}`},series})}
 if(page.value===4){const ps=validHistory.value.filter(c=>c.year===frame.value&&typeof c.values.energyI==='number'&&typeof c.values.waterI==='number');const maximum=Math.max(...validHistory.value.map(c=>c.values.revenue),1);chart('history-chart',{grid,xAxis:axis('energyI'),yAxis:axis('waterI'),tooltip:{formatter:p=>`${p.name}<br>${label('revenue')}: ${fmt(p.value[2])}`},series:Object.keys(SECTORS).map((ind,i)=>({type:'scatter',name:sectorName(ind),itemStyle:{color:COLORS[i]},symbolSize:v=>Math.max(10,Math.sqrt(v[2]/maximum)*65),data:ps.filter(c=>c.company.industry===ind).map(c=>({name:companyName(c.company),value:[c.values.energyI,c.values.waterI,c.values.revenue]}))}))})}
 if(page.value===5){const ps=changes(endYear.value),bound=Math.max(10,...ps.flatMap(c=>[Math.abs(c.dx),Math.abs(c.dy)]))*1.1,scale=10**Math.floor(Math.log10(bound/3)),interval=[1,2,3,4,5,6,8,10].find(n=>n*scale>=bound/3)*scale,limit=3*interval,ticks={min:-limit,max:limit,interval,axisLabel:{hideOverlap:true,formatter:n=>Math.abs(n)>=10000?n.toExponential(1):String(Math.round(n))}};chart('history-chart',{grid:{...grid,left:60,right:34,containLabel:true},xAxis:{...axis('energyI'),...ticks,name:t('能源强度变化率 (%)')},yAxis:{...axis('waterI'),nameGap:55,...ticks,name:t('取水强度变化率 (%)')},tooltip:{formatter:p=>`${p.name}<br>${fmt(p.value[0])}% / ${fmt(p.value[1])}%`},series:[{type:'scatter',symbolSize:16,data:ps.map(c=>({name:companyName(c.company),value:[c.dx,c.dy],itemStyle:{color:industryColor(c)}})),markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{type:'dashed',color:'#888'},data:[{xAxis:0},{yAxis:0}]}}]})}
 if(page.value===6){const years=historyYears.value.filter(y=>y>startYear.value),types=['协同改善','节能 · 取水强度上升','节水 · 能源强度上升','双重恶化','基本持平'];const distribution=years.map(yr=>{const ps=changes(yr),counts=[0,0,0,0,0];ps.forEach(c=>{const i=c.dx===0&&c.dy===0?4:c.dx<=0?(c.dy<=0?0:1):(c.dy<=0?2:3);counts[i]++});return counts.map(n=>ps.length?n/ps.length*100:null)});chart('history-chart',{grid:{left:65,right:30,top:45,bottom:85},legend:{bottom:0,type:'scroll'},xAxis:{type:'value',max:100,axisLabel:{formatter:'{value}%'}},yAxis:{type:'category',data:years},tooltip:{trigger:'axis'},series:types.map((name,i)=>({name,type:'bar',stack:'mix',data:distribution.map(a=>a[i]),label:{show:true,formatter:p=>p.value>=8?fmt(p.value)+'%':''}}))})}
 if(page.value===7){const ps=history.value.filter(c=>c.company.code===revenueCompany.value&&c.year>=startYear.value).sort((a,b)=>a.year-b.year);const base=ps.find(c=>c.year===startYear.value);if(!base||!base.values.revenue)return;chart('history-chart',{grid,legend:{type:'scroll'},xAxis:{type:'category',data:ps.map(c=>c.year)},yAxis:{type:'value',name:t('基准年 = 100')},tooltip:{trigger:'axis'},series:['revenue','water','energy','carbon'].map(k=>({name:label(k),type:'line',symbolSize:8,connectNulls:false,data:ps.map(c=>base.values[k]>0&&typeof c.values[k]==='number'?c.values[k]/base.values[k]*100:null)}))})}
}
function render(){dispose();if(!user.value)return;
 if(page.value>=3){renderHistory();return}
 if(page.value===0&&overview.value){const groups=overview.value.groups;for(const field of ['water','energy','carbon']){const vals=groups.filter(g=>g.metrics[field]?.value!==null);if(!vals.length)continue;chart('sector-'+field,{grid:{left:10,right:55,top:20,bottom:85,containLabel:true},xAxis:{type:'category',data:vals.map(g=>sectorName(g.industry)),axisLabel:{interval:0,rotate:0,width:140,overflow:'break',lineHeight:18,fontSize:12}},yAxis:{type:'value',name:unit(field),splitLine:{lineStyle:{color:'#edf0f3'}}},series:[{type:'bar',barMaxWidth:60,data:vals.map(g=>({value:g.metrics[field].value,itemStyle:{color:COLORS[Object.keys(SECTORS).indexOf(g.industry)]||COLORS[0]}}))}]})}}
 if(page.value===1&&comparison.value.length){const ks=fields.value.filter(k=>k!=='cooling'&&!(mixedCurrencies.value&&['revenue','waterI','energyI','carbonI'].includes(k)));chart('compare',{legend:{type:'scroll',top:0},grid:{left:50,right:20,top:60,bottom:110},xAxis:{type:'category',data:ks.map(label),axisLabel:{interval:0,rotate:0,width:140,overflow:'break',lineHeight:18,fontSize:12}},yAxis:{type:'value',max:100,name:t('相对组内最大值 · %')},tooltip:{trigger:'axis',formatter:items=>items.map(p=>`${companyName(comparison.value[p.seriesIndex].company)}: ${fmt(p.data.raw)} ${unit(ks[p.dataIndex])}`).join('<br>')},series:comparison.value.map(c=>({name:companyName(c.company),type:'bar',barMaxWidth:40,data:ks.map(k=>{const raw=c.values[k];return{value:typeof raw==='number'?raw/(Math.max(...comparison.value.map(d=>typeof d.values[k]==='number'?d.values[k]:0))||1)*100:null,raw}})}))})}
 if(page.value===2&&comparison.value.length){if(mixedCurrencies.value&&['revenue','waterI','energyI','carbonI'].some(k=>k===x.value||k===y.value))return;const valid=comparison.value.filter(c=>typeof c.values[x.value]==='number'&&typeof c.values[y.value]==='number'&&(!logScale.value||c.values[x.value]>0&&c.values[y.value]>0));if(!valid.length)return;chart('scatter',{grid:{left:80,right:25,top:40,bottom:85},xAxis:{type:logScale.value?'log':'value',name:label(x.value)+'\n'+unit(x.value),nameLocation:'middle',nameGap:36,nameTextStyle:{fontSize:11}},yAxis:{type:logScale.value?'log':'value',name:label(y.value)+'\n'+unit(y.value),nameLocation:'middle',nameGap:48,nameTextStyle:{fontSize:11}},tooltip:{formatter:p=>`${p.name}<br>${label(x.value)}: ${fmt(p.value[0])}<br>${label(y.value)}: ${fmt(p.value[1])}`},series:Object.keys(SECTORS).map((ind,i)=>({name:sectorName(ind),type:'scatter',symbolSize:16,itemStyle:{color:COLORS[i]},data:valid.filter(c=>c.company.industry===ind).map(c=>({name:companyName(c.company),value:[c.values[x.value],c.values[y.value]],code:c.company.code}))}))},p=>openCompany(p.data.code))}
}
watch(year,()=>{comparison.value=[];compareRevision++;detail.value=null;detailRevision++;playing.value=false;const choices=catalog.value.companies.filter(c=>c.years.includes(year.value));if(!choices.some(c=>c.code===revenueCompany.value))revenueCompany.value=choices[0]?.code||'';if(user.value)loadOverview()});
watch(fields,()=>{comparison.value=[];compareRevision++;nextTick(render)},{deep:true});
watch(currencyChoices,choices=>{if(!choices.includes(analysisCurrency.value))analysisCurrency.value=choices.includes('CNY')?'CNY':choices[0]||'';alignHistorySelection()});
watch([analysisCurrency,historyFrom,historyTo],()=>{if(historyTo.value<historyFrom.value)historyTo.value=historyFrom.value;resetHistory();alignHistorySelection()});
watch(historySelected,()=>resetHistory(),{deep:true});watch(revenueCompany,()=>{if(page.value===7)resetHistory()});
watch(compareCurrency,()=>{selected.value=[];comparison.value=[];compareRevision++;nextTick(render)});
watch([x,y,logScale,frame,startYear,endYear],()=>nextTick(render));watch(lang,()=>{setDocument();nextTick(render)});
watch(startYear,v=>{if(endYear.value<=v)endYear.value=historyYears.value.at(-1)||v});
watch(playing,v=>{clearInterval(playTimer);if(v)playTimer=setInterval(()=>{const ys=historyYears.value;if(ys.length)frame.value=ys[(ys.indexOf(frame.value)+1)%ys.length]},1200)});
const L=(a,b,c)=>lang.value==='en'?c:lang.value==='yue'?b:a;
const frames=ref([]),fy=ref(0),keyMetric=ref('energy'),modal=ref(null);
const guestFrame=computed(()=>frames.value[fy.value]);
const keys=['water','energy','carbon'];
const metric=k=>[L('总取水量','總取水量','Water withdrawal'),L('总能源消耗量','總能源消耗量','Energy use'),L('运营碳排放','營運碳排放','Operational emissions')][keys.indexOf(k)];
const million=v=>v==null?'—':(v/1e6).toFixed(2);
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
 const values=frames.value.map(f=>k==='count'?f.count:f.totals[k])
 const peak=Math.max(1,...values.filter(Number.isFinite))
 return values.map((v,i)=>Number.isFinite(v)?{x:4+104*i/Math.max(1,values.length-1),y:34-30*v/peak,v}:null)
}
function spark(k){
 const pts=trace(k)
 return pts.map((p,i)=>p?((pts[i-1]?'L':'M')+p.x+' '+p.y):'').join(' ')
}
const resize=()=>charts.forEach(c=>c.resize());onMounted(async()=>{setDocument();window.addEventListener('resize',resize);window.addEventListener('focus',refreshCatalog);refreshTimer=setInterval(refreshCatalog,60000);try{const data=await api('/api/session');user.value=data.user;if(user.value)await loadCatalog();else await preview()}catch(e){report(e)}finally{ready.value=true}});onUnmounted(()=>{dispose();clearInterval(playTimer);clearInterval(refreshTimer);window.removeEventListener('resize',resize);window.removeEventListener('focus',refreshCatalog)});
return{optionsForYear,toggleCompare,unlimited,L,frames,fy,keyMetric,modal,guestFrame,keys,metric,million,samples,showAuth,towers,trace,spark,preview,lang,t,fmt,companyName,sectorName,label,unit,user,isMember,ready,page,year,catalog,overview,busy,error,authMode,email,password,selected,fields,detail,comparison,industry,query,companies,industries,numericFields,titles,go,add,drop,openCompany,loadCompare,authenticate,logout,x,y,logScale,COLORS,SECTORS,revenueCompany,mixedCurrencies,history,historyYears,validHistory,historyCurrencyMismatch,loadHistory,startYear,endYear,frame,playing,togglePlay,historyLoaded,historySufficient,historySelected,analysisCurrency,historyFrom,historyTo,historyQuery,lastRefresh,currencyName,currencySummary,currencyChoices,historyCandidates,selectedHistoryCompanies,toggleHistory,refreshCatalog,compareCurrency,comparisonCurrencyChoices};
},template:`
<div class="topbar"><div class="topbar-inner"><button class="platform-brand" @click="user?go(0):null"><svg viewBox="0 0 32 32" fill="#008b73"><path d="M1 17l8-6v18H1zm11-7 8-6v25h-8zm11-4 8-6v29h-8z"/></svg>ESG Insight</button><div class="language-switch" role="group" aria-label="Language / 語言"><button v-for="option in [{code:'zh',label:'中文'},{code:'yue',label:'粵語'},{code:'en',label:'English'}]" :key="option.code" type="button" :lang="option.code==='yue'?'yue-Hant-HK':option.code==='zh'?'zh-CN':'en'" :aria-pressed="lang===option.code" :class="{active:lang===option.code}" @click="lang=option.code">{{option.label}}</button></div><template v-if="ready&&!user"><button class="signin" @click="showAuth('login')">{{t('登录')}}</button><button class="cta" @click="showAuth('register')">{{L('免费注册','免費註冊','Sign up free')}}</button></template></div></div>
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
<h1>{{L('科技行业 ESG 数据洞察','科技行業 ESG 數據洞察','Tech sector ESG insights')}}</h1>
<p>{{L('追踪港股科技企业的用水、能耗与碳排放，对比企业绿色转型进展。','追蹤港股科技企業嘅用水、能耗同碳排放，比較企業綠色轉型進度。','Compare water use, energy and emissions across Hong Kong-listed tech companies.')}}</p>
<button @click="showAuth('register')">{{L('免费体验企业分析','免費試用企業分析','Try company analytics')}}　→</button></div></section>
<div class="linehead"><h2>{{L('行业概览','行業概覽','Industry overview')}}</h2>
<select v-if="guestFrame" v-model="fy" aria-label="Year"><option v-for="(f,i) in frames" :value="i">{{f.year}} {{L('年度','年度','FY')}}</option></select></div>
<template v-if="guestFrame">
<div class="stats"><article v-for="(k,i) in ['count',...keys]">
<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path :d="['M4 21V3H15V21M15 10H21V21H2M8 7h3M8 11h3M8 15h3','M12 2Q5 11 5 15a7 7 0 0014 0Q19 11 12 2ZM9 15q0 3 3 3','M14 2L4 14H11L10 22L20 10H13Z','M3 21L15 9M7 17Q2 5 21 3Q22 22 7 17Z'][i]"/></svg>{{i?metric(k):L('覆盖企业','涵蓋企業','Companies')}}</span>
<strong>{{i?million(guestFrame.totals[k]):guestFrame.count}}</strong> <small>{{i?L('百万','百萬','M')+' '+unit(k):L('家','間','')}}</small>
<svg class="spark" viewBox="0 0 112 40" role="img" :aria-label="frames.map(f=>f.year).join(', ')">
<path :d="spark(k)" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
<template v-for="(pt,j) in trace(k)"><circle v-if="pt" :cx="pt.x" :cy="pt.y" :r="j===fy?3.6:2.2" fill="currentColor"><title>{{frames[j].year}} · {{fmt(pt.v)}} {{i?unit(k):''}}</title></circle></template>
</svg></article></div>
<div class="linehead"><h2>{{L('企业对比','企業對比','Company comparison')}}</h2><div class="segment"><button v-for="k in keys" :aria-pressed="keyMetric===k" @click="keyMetric=k">{{metric(k)}}</button></div></div>
<div class="split"><article><h3>{{L('历年趋势','歷年趨勢','Annual trends')}} <small>{{L('百万','百萬','M')}} {{unit(keyMetric)}}</small></h3><div id="samplePlot"></div></article>
<article><h3>{{guestFrame.year}} · {{L('样本企业排名','樣本企業排名','Sample ranking')}} <small>{{L('百万','百萬','M')}} {{unit(keyMetric)}}</small></h3>
<div v-for="c in samples" class="rank">{{c.name}} <small>{{c.code}}.HK</small><strong>{{million(c.value)}}</strong><div><div :style="{width:(100*(c.value||0)/(samples[0].value||1))+'%',background:c.color}"></div></div></div></article></div>
<article class="upgrade"><div><h3>{{L('深入分析企业表现','深入分析企業表現','Explore company performance')}}</h3>{{L('免费注册可查看样本企业的营收、资源强度与转型轨迹。付费账号可查看全部企业。','免費註冊可睇樣本企業嘅營收、資源強度同轉型軌跡。付費帳戶可睇全部企業。','Register for sample revenue, intensity and transition data. Paid accounts cover all companies.')}}</div><button class="cta" @click="showAuth('register')">{{t('创建免费账号')}}</button></article>
</template><button v-else-if="!busy" @click="preview">{{L('重新加载','重新載入','Reload')}}</button>
</div></template>
<template v-if="user"><div class="account-bar"><span class="account-email">{{user.email}}</span><span class="plan" :class="{paid:user.plan==='paid'}">{{t(user.plan==='paid'?'付费账号':'免费账号')}}</span><span>{{t('可访问企业')}}: {{catalog.companies.length}}</span><button @click="logout" :disabled="!!busy">{{t('退出登录')}}</button></div>
<nav class="module-nav" :aria-label="t('分析模块')"><button v-for="(title,i) in titles" @click="go(i);$event.currentTarget.scrollIntoView({block:'nearest',inline:'nearest'})" :aria-current="page===i?'page':null" :class="{active:page===i}">{{t(title)}}</button></nav>
<section class="desk-head">
<h1>{{t(titles[page])}}</h1>
<div class="data-toolbar"><span>{{t('数据更新于')}} {{lastRefresh||'—'}}</span><button @click="refreshCatalog" :disabled="!!busy">{{t('刷新数据')}}</button></div>
<label v-if="page<=2">{{t('报告年份')}}<select v-model.number="year"><option v-for="yr in catalog.years" :value="yr">{{yr}}</option></select></label>
</section>
<template v-if="page===0&&overview"><div class="kpis"><div class="kpi"><svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path :d="['M4 21V3H15V21M15 10H21V21H2M8 7h3M8 11h3M8 15h3','M12 2Q5 11 5 15a7 7 0 0014 0Q19 11 12 2ZM9 15q0 3 3 3','M14 2L4 14H11L10 22L20 10H13Z','M3 21L15 9M7 17Q2 5 21 3Q22 22 7 17Z'][0]"/></svg><small>{{t('样本企业 / COMPANIES')}}</small><strong>{{fmt(overview.company_count)}}</strong><p>{{year}} · {{t('数据库报告覆盖')}}</p></div><div class="kpi" v-for="k in keys"><svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path :d="['M4 21V3H15V21M15 10H21V21H2M8 7h3M8 11h3M8 15h3','M12 2Q5 11 5 15a7 7 0 0014 0Q19 11 12 2ZM9 15q0 3 3 3','M14 2L4 14H11L10 22L20 10H13Z','M3 21L15 9M7 17Q2 5 21 3Q22 22 7 17Z'][keys.indexOf(k)+1]"/></svg><small>{{label(k)}}</small><strong>{{fmt(overview.metrics[k]?.value===null?null:overview.metrics[k]?.value/1e6)}} <small>{{t('百万')}}</small></strong><p>{{unit(k)}} · {{t('有效披露')}} {{fmt(overview.metrics[k]?.reported)}}</p></div></div>
<div class="notice">{{t('小样本分组及可通过差额推算的小组会被隐藏，图表不返回企业明细。')}}</div>
<section class="panel" v-for="k in ['water','energy','carbon']"><h2>{{label(k)}} · {{t('环境足迹的行业构成')}}</h2><div v-if="overview.groups.some(g=>g.metrics[k]?.value!==null)" :id="'sector-'+k" class="chart"></div><p v-else class="chart-empty">{{t('当前分组未达到公开汇总阈值，已隐藏明细分布。')}}</p></section>
<details class="panel directory"><summary>{{t('可访问企业')}} <small>{{companies.length}} / {{catalog.companies.length}}</small></summary><div class="filters"><label>{{t('查找企业')}}<input type="search" v-model="query" :placeholder="t('公司名称 / 股票代码')"></label><label>{{t('细分行业')}}<select v-model="industry"><option value="">{{t('全部细分行业')}}</option><option v-for="ind in industries" :value="ind">{{sectorName(ind)}}</option></select></label></div><div class="catalog-grid" :key="[query,industry,lang].join()" tabindex="0"><p v-if="!companies.length">{{t('暂无匹配企业')}}</p><article :key="c.code" v-for="c in companies" class="catalog-card"><h3>{{t(companyName(c))}}</h3><small>{{c.code}}.HK · {{sectorName(c.industry)}}</small><small>{{c.years.join(' / ')}}</small><span class="currency-badge">{{currencyName(c.revenue_currencies?.[year])}}</span><button @click="openCompany(c.code)" :disabled="!c.years.includes(year)||!!busy">{{t('查看所选指标')}}</button></article></div></details></template>
<template v-if="page===1||page===2"><section class="panel"><h2>{{t('构建你的对比组合')}}</h2><p>{{t('拖拽企业到下方区域，也可点击添加；点击已选企业移除。')}}</p><div class="filters"><label>{{t('查找企业')}}<input type="search" v-model="query" :placeholder="t('公司名称 / 股票代码')"></label><label>{{t('细分行业')}}<select v-model="industry"><option value="">{{t('全部细分行业')}}</option><option v-for="ind in industries" :value="ind">{{sectorName(ind)}}</option></select></label><label>{{t('营收币种')}}<select v-model="compareCurrency"><option value="">{{t('全部币种')}}</option><option v-for="code in comparisonCurrencyChoices" :value="code">{{currencyName(code)}}</option></select></label></div><div v-if="unlimited" class="auth-actions"><button @click="selected=optionsForYear.map(c=>c.code);comparison=[]">{{L('全选筛选结果','全選篩選結果','Select filtered')}}</button><button @click="selected=[];comparison=[]">{{L('清空选择','清空選擇','Clear')}}</button></div><details class="compare-picker" open>
<summary>{{t('选择企业')}} <small>{{t('已选企业')}} {{selected.length}}{{unlimited?'':' / 6'}} · {{optionsForYear.length}} {{L('家可选','間可選','available')}}</small></summary>
<div class="history-company-grid" :key="[query,industry,compareCurrency,year,lang].join('|')" role="group" :aria-label="t('选择企业')">
<button v-for="c in optionsForYear" :key="c.code" type="button" draggable="true" @dragstart="$event.dataTransfer.setData('text/plain',c.code)" @click="toggleCompare(c.code)" :disabled="!unlimited&&selected.length>=6&&!selected.includes(c.code)" :aria-pressed="selected.includes(c.code)" :class="{chosen:selected.includes(c.code)}">
<strong>{{t(companyName(c))}}</strong><span>{{c.code}}.HK <span class="currency-badge">{{currencyName(c.revenue_currencies?.[year])}}</span></span>
</button><p v-if="!optionsForYear.length">{{t('暂无匹配企业')}}</p></div></details><div class="drop" @dragover.prevent @drop.prevent="drop"><span v-if="!selected.length">{{t('拖拽企业到这里开始对比')}}</span><button v-for="code in selected" @click="toggleCompare(code)">{{t(companyName(catalog.companies.find(c=>c.code===code)))}} ×</button></div><p v-if="unlimited">{{t('已选企业')}} · {{selected.length}} · {{L('最多8项指标','最多8項指標','Up to 8 metrics')}}</p><p v-else class="protected-note">{{t('每次最多比较6家企业、8项指标。选择后点击查询，才会获取数据。')}}</p>
<div class="field-picker"><label v-for="(m,k) in catalog.fields"><input type="checkbox" v-model="fields" :value="k">{{t(m.name)}}</label></div><button class="primary" @click="loadCompare" :disabled="!!busy">{{t('查询所选企业与指标')}}</button></section>
<section class="panel" v-if="page===1"><h2>{{t('多维表现对比')}}</h2><p>{{t('每项指标按组内最大值归一为100；悬停显示原始值，空白表示未披露。对比遵循当前全局筛选。')}}</p><div v-if="mixedCurrencies" class="notice">{{t('所选企业营收币种不同，已隐藏营收和强度比较；绝对环境指标仍可比较。')}}</div><div v-if="comparison.length" id="compare" class="chart tall"></div><p v-else class="chart-empty">{{t('请先选择企业和指标并查询。')}}</p></section>
<section class="panel" v-if="page===2"><div class="filters"><label>{{t('横轴')}}<select v-model="x"><option v-for="k in numericFields.filter(k=>fields.includes(k))" :value="k">{{label(k)}}</option></select></label><label>{{t('纵轴')}}<select v-model="y"><option v-for="k in numericFields.filter(k=>fields.includes(k))" :value="k">{{label(k)}}</option></select></label><label class="check"><input type="checkbox" v-model="logScale">{{t('对数坐标（仅正值）')}}</label></div><p>{{t('强度使用全年合并营收，按百万原币计算；不同币种不混算。')}}</p><div v-if="mixedCurrencies" class="notice">{{t('所选企业营收币种不同，已隐藏营收和强度比较；绝对环境指标仍可比较。')}}</div><div v-if="comparison.some(c=>typeof c.values[x]==='number'&&typeof c.values[y]==='number')" id="scatter" class="chart tall"></div><p v-else class="chart-empty">{{t('请先选择企业和指标并查询。')}}</p><div class="legend industry-legend"><span v-for="(ind,i) in Object.keys(SECTORS)"><i class="dot" :style="{background:COLORS[i]}"></i>{{sectorName(ind)}}</span></div></section></template>
<section v-if="page>=3" class="panel history-panel">
  <h2>{{t(page===7?'企业增长与资源消耗':page===6?'所选企业转型结构':'企业历史表现')}}</h2>
  <div class="filters history-filters">
    <label>{{t('起始年份')}}<select v-model.number="historyFrom"><option v-for="yr in catalog.years" :value="yr">{{yr}}</option></select></label>
    <label>{{t('截止年份')}}<select v-model.number="historyTo"><option v-for="yr in catalog.years.filter(y=>y>=historyFrom)" :value="yr">{{yr}}</option></select></label>
    <label>{{t('分析币种')}}<select v-model="analysisCurrency"><option v-if="!currencyChoices.length" value="">{{t('营收待补全')}}</option><option v-for="code in currencyChoices" :value="code">{{currencyName(code)}}</option></select></label>
  </div>
  <template v-if="page===7">
    <label class="single-company-label">{{t('分析企业')}}<select v-model="revenueCompany"><option v-if="!historyCandidates.length" value="">{{t('暂无匹配企业')}}</option><option v-for="c in historyCandidates" :value="c.code">{{t(companyName(c))}} · {{c.code}}.HK · {{currencySummary(c)}}</option></select></label>
  </template>
  <template v-else>
    <div class="selection-heading"><h3>{{t('选择企业')}} <small>{{historySelected.length}}{{unlimited?'':' / 3'}}</small></h3><label>{{t('查找企业')}}<input type="search" v-model="historyQuery" :placeholder="t('公司名称 / 股票代码')"></label></div>
    <div v-if="unlimited" class="auth-actions"><button @click="historySelected=historyCandidates.map(c=>c.code)">{{L('全选筛选结果','全選篩選結果','Select filtered')}}</button><button @click="historySelected=[]">{{L('清空选择','清空選擇','Clear')}}</button></div><div class="history-company-grid" role="group" :aria-label="t('选择企业')"><button v-for="c in historyCandidates" type="button" :class="{chosen:historySelected.includes(c.code)}" :aria-pressed="historySelected.includes(c.code)" :disabled="!historySelected.includes(c.code)&&!unlimited&&historySelected.length>=3" @click="toggleHistory(c.code)"><strong>{{t(companyName(c))}}</strong><span>{{c.code}}.HK <span class="currency-badge">{{currencySummary(c)}}</span></span></button></div>
    <p v-if="!historyCandidates.length" class="chart-empty">{{t('暂无匹配企业')}}</p>
    <div class="selected-history" v-if="historySelected.length"><span>{{t('已选企业')}}</span><button v-for="c in selectedHistoryCompanies" @click="toggleHistory(c.code)">{{t(companyName(c))}} ×</button></div>
  </template>
  <details class="currency-years" v-if="(page===7&&revenueCompany)||(page!==7&&historySelected.length)"><summary>{{t('历年营收币种')}}</summary><div v-for="c in catalog.companies.filter(c=>page===7?c.code===revenueCompany:historySelected.includes(c.code))"><strong>{{t(companyName(c))}}</strong><span v-for="yr in c.years.filter(y=>y>=historyFrom&&y<=historyTo)">{{yr}} · {{currencyName(c.revenue_currencies?.[yr])}}</span></div></details>
  <div class="history-actions"><button class="primary" @click="loadHistory" :disabled="!!busy||!analysisCurrency||(page===7?!revenueCompany:!historySelected.length)">{{t('查看历史表现')}}</button><span v-if="analysisCurrency">{{t('当前币种')}}: {{currencyName(analysisCurrency)}}</span></div>
  <div v-if="historyCurrencyMismatch" class="error-box">{{t('营收币种已更新，请重新选择分析币种。')}}</div>
  <template v-if="validHistory.length&&historySufficient&&!historyCurrencyMismatch">
    <div class="filters" v-if="page>=5"><label>{{t('基准年')}}<select v-model.number="startYear"><option v-for="yr in historyYears.slice(0,-1)" :value="yr">{{yr}}</option></select></label><label v-if="page===5">{{t('结束年')}}<select v-model.number="endYear"><option v-for="yr in historyYears.filter(v=>v>startYear)" :value="yr">{{yr}}</option></select></label></div>
    <div v-if="page===4" class="timeline"><button @click="togglePlay" :disabled="historyYears.length<2">{{t(playing?'暂停':'播放')}}</button><input type="range" :min="historyYears[0]" :max="historyYears.at(-1)" step="1" v-model.number="frame" :aria-label="t('报告年份')"><span class="year">{{frame}}</span></div>
    <p v-if="page===7">{{t('基准年指数为100')}}</p>
    <div id="history-chart" class="chart tall"></div>
    <div class="legend industry-legend" v-if="page===4||page===5"><span v-for="(ind,i) in Object.keys(SECTORS)"><i class="dot" :style="{background:COLORS[i]}"></i>{{sectorName(ind)}}</span></div>
  </template>
  <p v-else class="chart-empty">{{t(validHistory.length&&!historySufficient?'至少需要两个有效年份':historyLoaded?'所选范围暂无可用数据':'选择企业、年份和币种后查看历史表现')}}</p>
</section>
<section v-if="page===0" class="panel"><h2>{{t('查询说明')}}</h2><p>{{t('明细查询按账号记录，切换语言、退出或更换浏览器不会重置额度。导出暂未开放。')}}</p><p>{{t('每日数据单元上限')}}: {{catalog.policy.daily_cells}} · {{t('近30日上限')}}: {{catalog.policy.rolling_30d_cells}}</p><div class="field-picker"><label v-for="(m,k) in catalog.fields"><input type="checkbox" v-model="fields" :value="k">{{t(m.name)}}</label></div></section>
<footer><span>ESG Report Platform</span><span>{{t('来源：服务器数据库 · 受控查询版本')}}</span></footer></template>
</main>
<div class="modal" v-if="detail" @click.self="detail=null"><section class="drawer" role="dialog" aria-modal="true" :aria-label="t('企业完整画像')"><div class="drawer-head"><div><h1>{{t(companyName(detail.company))}}</h1><p>{{detail.company.code}}.HK · {{detail.year}}</p><p>{{sectorName(detail.company.industry)}}</p></div><button @click="detail=null">{{t('关闭')}}</button></div><p v-if="detail.revenue_source">{{t('数据来源')}} · {{detail.revenue_currency}} · <a :href="detail.revenue_source.source_url" target="_blank" rel="noopener noreferrer">{{t('查看来源')}}</a></p><div class="details"><div class="detail" v-for="(value,k) in detail.values"><small>{{label(k)}} · {{unit(k)}} {{['revenue','waterI','energyI','carbonI'].includes(k)?detail.revenue_currency:''}}</small><strong>{{typeof value==='number'?fmt(value):t(value||'未披露')}}</strong><div class="metric-status">{{t(detail.status[k]==='backend_web_supplement'?'数据来源':detail.status[k]==='available'?'有效结果':detail.status[k]==='unresolved'?'待核验':'未披露')}}</div></div></div></section></div>
`}).mount('#app');

