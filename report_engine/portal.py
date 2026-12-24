"""Read-only client. Never request new revenue searches or confirmations."""
import getpass,json,os,time
from pathlib import Path
import requests

FIELDS='water energy electricity s1 s2 s3 renewable share consumption discharge pue wue'.split()

def fetch(year,codes,cache,industry=None):
    cache.mkdir(parents=True, exist_ok=True)
    port=int(os.getenv('ESG_PORT','8088'))
    base=f'http://127.0.0.1:{port}/api/'
    with requests.Session() as s:
        s.trust_env=False
        def call(path,body=None,**params):
            for wait in [0,20,60,90]:
                time.sleep(wait)
                r=s.request('POST' if body is not None else 'GET',base+path,
                            params=params,json=body,timeout=35,allow_redirects=False)
                if r.status_code==429: continue
                r.raise_for_status()
                obj=r.json()
                if obj.get('error')=='rate_limited': continue
                if obj.get('error'): raise RuntimeError('Portal error: '+path)
                return obj
            raise RuntimeError('Rate limit. Retry later with the same cache.')
        call('login',dict(email=os.environ['ESG_EMAIL'],password=os.getenv('ESG_PASSWORD') or getpass.getpass()))
        try:
            cat=call('catalog')
            if not cat['policy']['full_view']: raise PermissionError('Full view required')
            companies={c['code']:c for c in cat['companies'] if year in c['years']}
            targets=codes or [k for k,c in companies.items() if not industry or industry==c['industry']]
            groups={companies[k]['industry'] for k in targets}
            if not groups: raise ValueError('Empty selection')
            fields=[f for f in FIELDS if f in cat['fields']]
            step=min(8,cat['policy']['max_fields_per_request'])
            data={}
            for k,c in companies.items():
                if c['industry'] not in groups: continue
                for y in range(year-2 if k in targets else year,year+1):
                    if y not in c['years']: continue
                    path=cache/f'{k}{y}.json'
                    row=json.loads(path.read_text('utf8')) if path.exists() else {}
                    rev=c.get('source_revision')
                    if not rev or row.get('company',{}).get('source_revision')!=rev or set(row['values'])!=set(fields):
                        row={a:{} for a in ('values','sources','status')}
                        for j in range(0,len(fields),step):
                            part=call('company/'+k,year=y,fields=','.join(fields[j:j+step]))
                            if (part['company']['code'],part['year'],part['company']['source_revision'])!=(k,y,rev):
                                raise ValueError('Version drift '+k)
                            for a in row: row[a].update(part[a])
                            time.sleep(1.1)
                        row.update(company=c,year=y)
                        tmp=path.with_suffix('.part')
                        tmp.write_text(json.dumps(row),'utf8')
                        tmp.replace(path)
                    data[k+str(y)]=row
            latest=call('catalog')
            def signature(cat):
                return sorted((r['code'],r['industry'],r['source_revision']) for r in cat['companies']
                              if r['industry'] in groups and year in r['years'])
            if signature(cat)!=signature(latest): raise ValueError('Catalog changed during export')
            return data,targets,max(5,cat['policy']['minimum_group_size'])
        finally:
            s.post(base+'logout',json={},timeout=10)
