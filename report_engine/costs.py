"""Reconcile Qwen realtime usage. Decimal CNY per million. No billing account access."""
import csv,json,sys
from pathlib import Path
from decimal import Decimal as D
from collections import defaultdict
def calculate(folder,cache_price=None):
    folder=Path(folder)
    events=[];seen=set()
    for file in sorted(folder.rglob('usage.jsonl')):
        for line in file.read_text('utf8').splitlines():
            e=json.loads(line)
            if 'id' in e:
                if e['id'] in seen:raise ValueError('Repeated request ID')
                seen.add(e['id'])
            events.append(e)
    if not events:raise ValueError('No calls found')
    out=folder/'costs';out.mkdir(exist_ok=True)
    totals=defaultdict(lambda:[0]*7)
    with (out/'requests.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f);w.writerow(['UTC','HKEX','attempt','request_id','model','input','cached_in_input','output','list_CNY','error'])
        for e in events:
            u=e.get('usage') or {}
            i=u.get('prompt_tokens',0);o=u.get('completion_tokens',0);c=(u.get('prompt_tokens_details') or {}).get('cached_tokens') or 0
            if u and (i+o!=u['total_tokens'] or not 0<=c<=i<=1000000 or e['model']!='qwen4-max'):raise ValueError('Check tariff or token counts')
            cost=(i*10+o*30)
            code=e['code'];row=[1,int(not u),i,c,o,cost,int(e['attempt']>1)]
            for name in (code,'TOTAL'):totals[name]=[x+y for x,y in zip(totals[name],row)]
            w.writerow([e['utc'],code,e['attempt'],e.get('id'),e.get('model'),i,c,o,D(cost)/1000000 if u else '',e.get('error')])
    with (out/'by_company.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f);w.writerow(['股票代码','请求数','重试数','用量未返回','输入Token','其中缓存命中','输出Token','总Token','未缓存输入及输出原价(元)','全量原价估算(元)','按指定缓存价估算(元)'])
        for name,(n,missing,i,c,o,cost,retry) in sorted(totals.items()):
            base=D(cost-c*10)/1000000
            w.writerow([name,n,retry,missing,i,c,o,i+o,base,D(cost)/1000000,
                       base+D(c)*D(cache_price)/1000000 if cache_price is not None else ''])
    print(totals['TOTAL'])
    return totals
if __name__=='__main__':calculate(*sys.argv[1:])
