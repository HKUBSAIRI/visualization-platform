/* Pure Vue compiler/render checks, not browser automation. */
const fs=require('fs'),vm=require('vm'),assert=require('assert'),path=require('path');
const root=path.resolve(__dirname,'..','demo');
const decode=s=>s.replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'");
const context={URLSearchParams,console,setInterval:()=>1,clearInterval(){},setTimeout,clearTimeout,window:{addEventListener(){},removeEventListener(){}},document:{documentElement:{},getElementById(){return null},createElement(){return{_html:'',set innerHTML(v){this._html=v;this.textContent=decode(v.replace(/<[^>]*>/g,''));this.children=[{getAttribute:()=>decode(v.slice(v.indexOf('="')+2,v.lastIndexOf('"')))}]},get innerHTML(){return this._html}}}}};
vm.createContext(context);
vm.runInContext(fs.readFileSync(root+'/vendor/vue.js','utf8'),context);
vm.runInContext(fs.readFileSync(root+'/i18n.js','utf8'),context);context.ESG_I18N=context.window.ESG_I18N;
vm.runInContext(fs.readFileSync(root+'/revenue-i18n.js','utf8'),context);
let component,mounted;context.Vue.createApp=c=>{component=c;return{mount(){}}};context.Vue.onMounted=fn=>{mounted=fn};context.Vue.onUnmounted=()=>{};
vm.runInContext(fs.readFileSync(root+'/portal.js','utf8'),context);
const render=context.Vue.compile(component.template);
const state=context.Vue.proxyRefs(component.setup());
const text=v=>!v?'':Array.isArray(v)?v.map(text).join(' '):typeof v==='object'?text(v.children):typeof v==='string'?v:'';
state.ready=true;
assert.equal(typeof render,'function');
for(const language of ['zh','yue','en']){
 state.lang=language;
 let htmlText=text(render.call(state,state,[]));
 assert.ok(htmlText.includes(state.t('登录')));
 state.user={email:'test@example.test',plan:'free'};
 state.catalog={companies:[{code:'00700',name:'腾讯控股',english:'TENCENT',industry:'Internet Media & Services',years:[2025],revenue_currencies:{2025:'CNY'}}],years:[2025],fields:{water:{name:'总取水量',unit:'m³'},energy:{name:'总能源消耗量',unit:'MWh'},carbon:{name:'运营碳排放（S1+S2）',unit:'tCO₂e'}},policy:{daily_cells:80,rolling_30d_cells:800}};
 state.overview={company_count:52,metrics:{water:{value:100,reported:10},energy:{value:200,reported:10},carbon:{value:300,reported:10}},groups:[]};
 for(let page=0;page<8;page++){
  state.page=page;htmlText=text(render.call(state,state,[]));
  assert.ok(!htmlText.includes('联网补充营业收入')&&!htmlText.includes('确认收入并启用强度指标'));
  assert.ok(htmlText.includes(state.t(state.titles[page])));
  if(language==='en'){
   const remaining=htmlText.replaceAll('简体','').replaceAll('繁體','').replaceAll('Language / 語言','');
   assert.ok(!/[\u4e00-\u9fff]/.test(remaining),'Untranslated text on page '+page+': '+remaining);
  }
 }
 state.user=null;
}
assert.ok(!fs.readFileSync(root+'/index.html','utf8').includes('data.js'));
assert.ok(!fs.existsSync(root+'/data.js'));
console.log('PASS: Vue template compilation/rendering; all eight pages in three languages; no bundled data.js. Browser visual testing remains separate.');
(async()=>{
 const requests=[];
 context.fetch=async(url,options={})=>{requests.push(url);let data;
  if(url==='/api/session')data={user:null};
  else if(url==='/api/register')data={user:{id:'test-id',email:'test@example.test',plan:'free'}};
  else if(url==='/api/catalog')data={companies:[{code:'00700',name:'腾讯控股',english:'TENCENT',industry:'Internet Media & Services',years:[2025],revenue_currencies:{2025:'CNY'}}],years:[2025],fields:{water:{name:'总取水量',unit:'m³'},energy:{name:'总能源消耗量',unit:'MWh'},carbon:{name:'运营碳排放（S1+S2）',unit:'tCO₂e'}},policy:{daily_cells:80,rolling_30d_cells:800}};
  else if(url.startsWith('/api/revenue/'))data={status:'not_searched',candidate:null,confirmed:null};
  else if(url.startsWith('/api/insights'))data={};
  else if(url==='/api/library')data=[];
  else if(url.startsWith('/api/overview'))data={company_count:52,metrics:{water:{value:1,reported:12},energy:{value:2,reported:13},carbon:{value:3,reported:14}},groups:[]};
  else if(url.startsWith('/api/company/')){const yr=Number(new URL(url,'http://localhost').searchParams.get('year')),revenue=yr===2024?100:200;data={company:{code:'00700',name:'腾讯控股',english:'TENCENT',industry:'Internet Media & Services'},year:yr,revenue_currency:'CNY',values:{water:5,energy:10,carbon:20,revenue,waterI:5/revenue,energyI:10/revenue,carbonI:20/revenue},status:{water:'available',energy:'available',carbon:'available'}}}
  else throw Error('Unexpected request '+url);
  return{ok:true,json:async()=>data};
 };
 const live=context.Vue.proxyRefs(component.setup());await mounted();
 assert.equal(live.ready,true);assert.equal(live.user,null);
 live.authMode='register';live.email='test@example.test';live.password='Test-only-long-password';await live.authenticate();await context.Vue.nextTick();
 assert.equal(live.error,'');assert.equal(live.catalog.companies.length,1);assert.equal(live.overview.company_count,52);
 assert.equal(requests.filter(u=>u.startsWith('/api/company/')).length,0,'No prefetch of company details');
 live.add('00700');await live.loadCompare();assert.equal(live.comparison.length,1);
 const count=requests.length;live.lang='yue';await context.Vue.nextTick();assert.equal(requests.length,count,'Language must not fetch/reset quota');
 await live.openCompany('00700');assert.equal(live.detail.values.water,5);
 console.log('PASS: register → catalog → overview; explicit company queries only; compare/detail flow; language switching makes no data requests.');
 live.catalog.years=[2024,2025];live.catalog.companies[0].years=[2024,2025];live.historyFrom=2024;live.historyTo=2025;live.catalog.companies[0].revenue_currencies={2024:'CNY',2025:'CNY'};live.go(3);live.historySelected=['00700'];await context.Vue.nextTick();
 await live.loadHistory();assert.equal(live.validHistory.length,2);
 const options=[];context.document.getElementById=id=>({id});context.echarts={init:el=>({setOption:option=>options.push({id:el.id,option}),dispose(){},resize(){}})};
 let sawMix=false;
 for(const page of [3,4,5,6,7]){options.length=0;live.go(page);await context.Vue.nextTick();if(page===7)await live.loadHistory();assert.ok(options.some(o=>o.id==='history-'+page),'History chart '+page);if(page===6)sawMix=options.some(o=>o.option.series?.some(s=>s.stack==='mix'))}
 assert.ok(sawMix);
 // Single-company decoupling must ignore both comparison and multi-history selections.
 live.selected=['00941'];live.historySelected=['00941'];live.revenueCompany='00700';live.go(8);await context.Vue.nextTick();
 const beforeSingle=requests.length;await live.loadHistory();
 assert.ok(requests.slice(beforeSingle).filter(url=>!url.startsWith('/api/insights?')).every(url=>url.startsWith('/api/company/00700?')));
 let singleText=text(render.call(live,live,[]));
 assert.ok(singleText.includes(live.t('可访问企业')) && singleText.includes(live.t('增长与环境脱钩')));
 assert.ok(!singleText.includes(live.t('已选企业')));
 // Currency metadata is visible before querying, and filters candidate companies.
 live.catalog.companies.push({code:'00728',name:'中国电信',english:'CHINA TELECOM',industry:'Telecommunication Services',years:[2024,2025],revenue_currencies:{2024:'HKD',2025:'HKD'}});
 live.go(3);live.analysisCurrency='CNY';await context.Vue.nextTick();
 assert.ok(live.historyCandidates.every(c=>c.code!=='00728'));
 live.analysisCurrency='HKD';await context.Vue.nextTick();
 assert.equal(live.historyCandidates.length,1);assert.equal(live.historyCandidates[0].code,'00728');
 assert.ok(live.currencySummary(live.historyCandidates[0]).includes('HKD'));
 live.historySelected=[];for(const code of ['1','2','3','4'])live.toggleHistory(code);assert.equal(live.historySelected.length,3);
 console.log('PASS: independent single/multiple selection; currency visible before queries; currency filtering; three-company limit.');
 console.log('PASS: confirmed two-year history produces trajectory, bubbles, change, mix and decoupling chart configurations. No browser visual assertion.');
})().catch(e=>{console.error(e.message);process.exitCode=1});
