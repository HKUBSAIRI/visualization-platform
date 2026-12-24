from collections import Counter, defaultdict
from fastapi import Request
from .security import Denied
from .insights import CORE, DC, coverage

KEYS=CORE+['consumption','discharge','recycle','reuse','cod','nh','tn','tp','renewable','share']+DC

def summarize(data, years, fixed, minimum):
    common=set.intersection(*(set(data[y]) for y in years)) if fixed else None
    out=[]
    for y in years:
        members=common if fixed else set(data[y])
        rows=[data[y][c] for c in members]
        if len(rows)<minimum:
            out.append(dict(year=y))
            continue
        items={}
        for k in KEYS:
            counts=Counter(r['sources'].get(k,'missing') for r in rows)
            changes=Counter()
            for c in members:
                def state(yr):
                    r=data.get(yr,{}).get(c)
                    return r['sources'].get(k,'missing') if r else None
                old,new=state(y-1),state(y)
                if old is None or 'pending' in (old,new):continue
                changes['paired']+=1
                if old=='REPORTED' and new!='REPORTED':
                    changes['lost']+=1
                if new=='REPORTED' and old!='REPORTED':
                    past=y-2
                    while past in data and state(past) not in (None,'pending','REPORTED'):
                        past-=1
                    changes['restored' if state(past)=='REPORTED' else 'added']+=1
            items[k]=dict(counts=counts,changes=dict(changes) if changes['paired']>=minimum else None)
        out.append(dict(year=y,n=len(rows),core=coverage(rows),items=items))
    return out

def install(app,repo,security,minimum,full_view):
    @app.get('/api/disclosure')
    def disclosure(request:Request,start:int,end:int,fixed:bool=False,industry:str='',metric:str='',year:int=0):
        user=request.state.user
        if user['plan']!='paid':raise Denied('field_not_allowed',403)
        catalog=repo.catalog()
        years=sorted({y for c in catalog for y in c['years'] if start<=y<=end})
        if not years or len(years)>20 or (metric and (metric not in KEYS or year not in years or not industry)):
            raise Denied('invalid_year',400)
        sectors=defaultdict(lambda:{y:{} for y in years})
        for y in years:
            for code,row in repo.values(y,KEYS).items():
                if row['industry'] and (not industry or industry==row['industry']):
                    sectors[row['industry']][y][code]=row
        if metric:
            data=sectors[industry]
            codes=set(data[year])
            if fixed:codes=codes.intersection(*data.values())
            if len(codes)<minimum:raise Denied('not_available',404)
            if not full_view(user):
                for c in codes:security.consume(user,c,year,[metric])
            request.state.audit.update(year=year,fields=[metric])
            return {c:data[year][c]['sources'].get(metric,'missing') for c in codes}
        return {g:summarize(d,years,fixed,minimum) for g,d in sorted(sectors.items())}
