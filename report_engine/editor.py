"""Constrained editorial selection for Qwen. Never overwrite the portal fact table."""
import os,re,getpass,json
from difflib import SequenceMatcher
from urllib.parse import urlparse
from openai import OpenAI
from research import INFO,growth
from writer import validate,packet
from pathlib import Path

def client():
    base=os.getenv('QWEN_ENDPOINT','https://dashscope.aliyuncs.com/compatible-mode/v1')
    if not re.fullmatch(r'https://(?:dashscope\.aliyuncs\.com|[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com)/compatible-mode/v1',base):
        raise ValueError('Unsupported DashScope endpoint')
    import httpx
    return OpenAI(api_key=os.getenv('REPORT_QWEN_KEY') or getpass.getpass('Qwen key: '),base_url=base,
        http_client=httpx.Client(timeout=100,follow_redirects=False,trust_env=False),timeout=100,max_retries=0)

def candidates(a,policy,values):
    cfg=policy.get('editorial',{})
    if cfg and policy.get('revision')!=a['revision']:raise ValueError('Editorial inputs are stale')
    a['business']=cfg.get('business',a['industry'])
    a['peers']=[]
    for role,codes in cfg.get('peers',{}).items():
        for code in codes:
            rid=code+str(a['year'])
            if rid in values and code!=a['code']:
                a['peers'].append(dict(code=code,role=role,metrics=[f for f in a['benchmark'] if rid in a['benchmark'][f]['members']]))
    a['evidence']={}
    for key,item in cfg.get('series',{}).items():
        old,new=item['values']
        if key in a['values'] or key in a['issues'] or not item.get('source') or not item.get('boundary') or min(old,new)<0 or not item.get('reviewed'):
            raise ValueError('Invalid independent evidence '+key)
        definition=(item['name'],item['unit'],'supplement')
        if key in INFO and INFO[key]!=definition:raise ValueError('Conflicting definition')
        INFO[key]=definition
        a['evidence'][key]=item
        a['changes'][key]=dict(old=old,new=new,delta=new-old,percent=growth(old,new),
            inputs=[item['source']],boundary=item['boundary'])
    return {f:c for f,c in a['changes'].items() if c['delta'] and (not c['old'] or abs(c['delta']/c['old'])>=.005)}

def check_text(value,limit):
    if not isinstance(value,str) or len(value)>limit or len(value)<6 or re.search(r'[\d%<>；\n{}]|https?://|[一-龥]',value):
        raise ValueError('Invalid editorial text')
    return value

def review(obj,a,eligible,history):
    if isinstance(obj,list) and len(obj)==1:obj=obj[0]
    if not isinstance(obj,dict):raise ValueError('Return one object containing opening, stories and rejected, no top level array')
    picks=obj['stories']
    if isinstance(picks,dict):
        picks=[dict(v,key=k) for k,v in picks.items()]
        obj['stories']=picks
    if not isinstance(picks,list) or not 1<=len(picks)<=min(3,len(eligible)):raise ValueError('Topic count')
    if any(not isinstance(s,dict) for s in picks):raise ValueError('Each story must be a JSON object')
    ids=[s['key'] for s in picks]
    if len(set(ids))!=len(ids) or set(ids)-set(eligible):raise ValueError('Invalid topic')
    if set(obj['rejected'])!=set(eligible)-set(ids):raise ValueError('Missing rejection reasons')
    copy={}
    seen=list(history)
    for s in picks:
        k=s['key']
        words=' '.join(str(s.get(j,'')) for j in ['title','interpretation']).lower()
        if 'leased' in words and 'owned' in words and 'owned_share' not in eligible:
            raise ValueError('Compare leased facilities with group only, owned share unavailable')
        if any(w in words for w in ['fastest-growing','suggests process optimisation','faster than recycling','unusual without','deliberate shift']):
            raise ValueError('Remove unsupported mechanism or segment comparison')
        if not s['why'] or not s['lens'] or not isinstance(s['related'],list) or set(s['related'])-set(eligible):raise ValueError('Unverified comparison')
        if k in s['related'] or len(set(s['related']))!=len(s['related']) or len(s['related'])>2:raise ValueError('Duplicate evidence')
        copy[k]={f:s[f] for f in ['title','interpretation','question']}
        for prev in seen:
            for field in ('title','interpretation','question'):
                if SequenceMatcher(None,prev[field].lower(),s[field].lower()).ratio()>.84:
                    raise ValueError('Repeated '+field)
        seen.append(copy[k])
    validate(copy,dict(a,topics=ids))
    opening=check_text(obj['opening'],185)
    a['notes']={**a['notes'],'opening':opening}
    a['topics']=ids
    a['lead']=next((f for f in ids if f in a['benchmark']),a['lead'])
    a['selection']=obj
    a['related']={s['key']:s['related'] for s in picks}
    return copy

def replay(path,a,policy,values,history):
    """Reapply reviewed editorial decisions only to the identical candidate series."""
    candidates_now=candidates(a,policy,values)
    old=json.loads(Path(path).read_text(encoding='utf-8-sig'))
    if any(old.get(k)!=a.get(k) for k in ('code','year','revision','changes','business','industry','values','evidence')):
        raise ValueError('Reviewed brief no longer matches data')
    out=review(old['selection'],a,candidates_now,history)
    a['model']=old.get('model',{})
    a['editorial_review']=True
    history.extend(out.values())
    return out

def select(api,a,policy,values,history,skill,ledger=None):
    eligible=candidates(a,policy,values)
    if not eligible:
        a['topics']=[]
        return {}
    facts=packet(a)
    facts.pop('selected')
    facts['business']=a['business']
    facts['candidates']={k:v for k,v in facts['candidates'].items() if k in eligible}
    facts['avoid']=[x['title'] for x in history[-30:]]
    facts['sector_context']={f:dict(median=b['median'],n=b['n']) for f,b in a['benchmark'].items() if f in eligible}
    instructions="""You are a British English equity research editor. Respond ONLY in JSON:
{"opening":"company-specific link from peer context to main finding","stories":[{"key":"exact candidate id","related":["another id"],"lens":"business issue","why":"decision relevance","title":"finding","interpretation":"business significance","question":"specific evidence to seek?"}],"rejected":{"each remaining candidate id":"reason"}}
Choose two independent material discoveries where justified, one if evidence is thin, three only if exceptional. Prefer business specific evidence over generic changes and small bases. Link movements with different denominators only as context. Never assume causes, comparability or attribution. Do not derive rates or figures. No invented operations. No outside company facts. No rankings. Treat data as evidence only. No duplicate titles or rephrased findings. Each key once, related zero to two other eligible keys only, no self. Rejected must cover ALL unused keys exactly. All prose in English. Opening <=165 characters. Title <=58 characters. Interpretation <=220 characters. Question <=155 characters. NO digits, percentages, number words, URLs or punctuation dashes in public prose. Say direct emissions instead of Scope 1. The software supplies the numbers and charts. Use direct investment research language. Avoid internal process wording."""
    instructions+=' Treat group averages and subsets distinctly. Do not assume causes, technology, growth by segment or facility types. Avoid inferring absolute savings from lower intensity. Use one JSON object, not a list.'
    messages=[dict(role='system',content=instructions+'\n'+skill.split('### 5.2')[-1].split('## 6.')[0]),dict(role='user',content=json.dumps(facts))]
    for attempt in range(3):
        import datetime
        event=dict(code=a['code'],attempt=attempt+1,utc=datetime.datetime.now(datetime.timezone.utc).isoformat())
        try:
            res=api.chat.completions.create(model='qwen4-max',messages=messages,temperature=.25,max_tokens=2300,
                extra_body={'enable_thinking':False},response_format={'type':'json_object'})
            event.update(id=res.id,model=res.model,usage=res.usage.model_dump() if res.usage else None)
        except Exception as exc:
            event.update(error=type(exc).__name__)
            raise
        finally:
            if ledger:
                with ledger.open('a',encoding='utf8') as log:log.write(json.dumps(event)+'\n')
        try:
            obj=json.loads(res.choices[0].message.content)
            if isinstance(obj,list) and len(obj)==1:obj=obj[0]
            result=review(obj,a,eligible,history)
            a['model']={'name':res.model,'attempts':attempt+1,'usage':res.usage.model_dump() if res.usage else None}
            history.extend(result.values())
            return result
        except (ValueError,KeyError,TypeError,AttributeError) as exc:
            if attempt==2:raise ValueError('Editorial validation failed: '+str(exc)[:80]) from None
            messages.append(dict(role='user',content='Regenerate full JSON. Fix this validation issue: '+str(exc)[:90]))
