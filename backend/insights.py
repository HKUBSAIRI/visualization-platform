"""Read-only aggregates and authorized publications."""
import json
from collections import Counter
from statistics import median, quantiles
from pathlib import Path
from fastapi import Request
from fastapi.responses import FileResponse
from .security import Denied

CORE = ['water','energy','electricity','s1','s2','s3']
DC = ['pue','wue','cooling','disclosure']

def coverage(rows, keys=CORE):
    counts=Counter(row.get('sources',{}).get(k,'missing') for row in rows for k in keys)
    total=len(rows)*len(keys)
    return dict(total=total,available=total-counts['missing'],sources=counts,
                complete=sum(all(r['values'].get(k) is not None for k in keys) for r in rows))

def register(app,repo,security,allowed_catalog,fields_for,policy,full_view):
    root=Path(security.path).parent/'publications'
    minimum=max(5,policy['minimum_group_size'])

    @app.get('/api/insights')
    def insights(request:Request,year:int,sector:str='',metric:str='energy'):
        user=request.state.user
        keys=fields_for(user)
        if metric not in keys or metric in ['revenue','waterI','energyI','carbonI']:
            raise Denied('field_not_allowed',403)
        catalog=repo.catalog()
        members=[c for c in catalog if year in c['years'] and (not sector or c['industry']==sector)]
        if len(members)<minimum:
            return {}
        codes={c['code'] for c in members}
        targets=list(dict.fromkeys([*CORE,*DC,'carbon','consumption','discharge','recycle','reuse','renewable','share',metric]))
        data=repo.values(year,targets)
        def rows_for(values):
            return [values[c] for c in codes if c in values]
        rows=rows_for(data)
        if len(rows)<minimum:
            return {}
        def summary(k):
            nums=[r['values'][k] for r in rows if isinstance(r['values'].get(k),(float,int))]
            if len(nums)<minimum:return {}
            quartiles=quantiles(nums,n=4,method='inclusive')
            return dict(n=len(nums),total=sum(nums),median=median(nums),q1=quartiles[0],q3=quartiles[2])
        if sector:
            by_sector={}
            for c in catalog:
                if year in c['years']:
                    by_sector.setdefault(c['industry'],[]).append(data.get(c['code'],{}))
            if any(len(g)<minimum for g in by_sector.values()):return {}
            for k in targets:
                if any(sum(r.get('values',{}).get(k) is not None for r in g)<minimum for g in by_sector.values()):
                    if k==metric:metric=None
                    if k in keys:keys=[v for v in keys if v!=k]
        totals={k:summary(k) for k in targets if k in keys}
        result=dict(n=len(members),stats=totals)
        if user['plan']=='paid':
            result['coverage']=coverage(rows)
            result['items']={k:coverage(rows,[k]) for k in targets if k!='carbon'}
            result['sample']=len(rows)
        if metric and metric!='cooling':
            prior=repo.values(year-1,[metric])
            pairs=[(data[c]['values'].get(metric),prior[c]['values'].get(metric))
                   for c in codes & data.keys() & prior.keys()]
            pairs=[(a,b) for a,b in pairs if isinstance(a,(float,int)) and isinstance(b,(float,int))]
            if len(pairs)>=minimum:
                base=sum(b for a,b in pairs)
                result.update(paired=len(pairs),change=100*(sum(a for a,b in pairs)/base-1) if base else None)
        return result

    def published(user):
        permitted={c['code']:c for c in allowed_catalog(user)}
        for file in sorted(root.glob('*.json'),reverse=True):
            doc=json.loads(file.read_text(encoding='utf8'))
            code=doc.get('company')
            if doc.get('published') is not True or not file.with_suffix('.pdf').is_file(): continue
            if doc.get('plan','paid')!='free' and user['plan']!='paid':continue
            if code and (code not in permitted or doc['year'] not in permitted[code]['years']):continue
            yield dict(id=file.stem,**{k:doc.get(k) for k in ('company','title','summary','year','industry','kind','date')})

    @app.get('/api/library')
    def library(request:Request):
        return sorted(published(request.state.user),key=lambda r:(r['year'],r['date']),reverse=True)

    @app.get('/api/library/{key}')
    def download(request:Request,key:str,save:bool=False):
        user=request.state.user
        item=next((r for r in published(user) if r['id']==key),None)
        if not item:raise Denied('not_available',404)
        security.rate('pdf:'+user['id'],10)
        request.state.audit.update(company=item['company'],year=item['year'])
        return FileResponse(root/(key+'.pdf'),media_type='application/pdf',filename=key+'.pdf',
                            content_disposition_type='attachment' if save else 'inline')
