import math,statistics,json
from decimal import Decimal
from pathlib import Path

CORE='water energy electricity s1 s2 s3'.split()
INFO={
 'water':('Water use','m³','water_withdrawal'),
 'energy':('Energy','MWh','total_energy_consumption'),
 'electricity':('Electricity','MWh','total_electricity_consumption'),
 's1':('Scope 1','tCO₂e','scope1_ghg_emissions'),
 's2':('Scope 2','tCO₂e','scope2_location_based'),
 's3':('Scope 3','tCO₂e','scope3_ghg_emissions'),
 'renewable':('Renewable energy','MWh','renewable_energy_consumption'),
 'share':('Renewable share','%','renewable_energy_share'),
 'consumption':('Water consumption','m³','water_consumption'),
 'discharge':('Wastewater','m³','water_discharge'),
 'pue':('PUE','ratio','data_center_pue'),
 'wue':('WUE','L/kWh','data_center_wue_l_per_kwh')}
def growth(old,new):
    return (new/old-1)*100 if old>0 else None

def reconcile(parts,total,steps):
    if len(steps)!=len(parts)+1 or any(x<=0 for x in steps):raise ValueError('Precision required')
    diff=abs(sum(Decimal(str(v)) for v in parts)-Decimal(str(total)))
    return diff<=sum(Decimal(str(x)) for x in steps)/2

def coverage(a,b,nested):
    if not nested or a[1]<=a[0] or any(x>y for x,y in zip(b,a)):return None
    return (b[1]-b[0])/(a[1]-a[0])*100

def load_evidence(path):
    out={}
    if path:
        for line in Path(path).read_text('utf-8-sig').splitlines():
            if not line.strip():continue
            r=json.loads(line)
            key=(r['code']+str(r['year']),r['metric'])
            if key in out:raise ValueError('Duplicate evidence '+str(key))
            out[key]=r
    return out

def prepare(data,rules,evidence):
    clean={};issues={};sources={}
    for rid,row in data.items():
        co=row['company']
        if rid!=co['code']+str(row['year']) or not co['industry'] or not co.get('source_revision'):
            raise ValueError('Identity/version conflict '+rid)
        policy=rules.get(rid,{})
        clean[rid]={};issues[rid]={};sources[rid]={}
        def block(k,msg):
            issues[rid][k]=msg
            clean[rid].pop(k,None)
        for k,(_,unit,metric) in INFO.items():
            v=row['values'].get(k)
            ev=evidence.get((rid,metric))
            state=row['status'].get(k)
            if k in policy.get('hold',{}):
                block(k,policy['hold'][k]);continue
            if state=='unresolved' or (v is not None and state!='available'):
                block(k,'Unresolved');continue
            if v is None:continue
            if type(v) not in (int,float) or not math.isfinite(v) or v<0 or (k=='share' and v>100) or (k=='pue' and v<1):
                block(k,'Range');continue
            src=row['sources'].get(k,'pending')
            if ev:
                if (ev['blocked'] or ev['data_year'] not in (None,row['year']) or
                    ev['value'] is None or not math.isclose(float(ev['value']),v,rel_tol=1e-10)
                    or ev['unit'] not in (unit,'ratio' if k=='pue' else unit)):
                    block(k,'Evidence mismatch');continue
                if ev['locked'] or ev['derived'] or not ev['evidence']:src='pending'
            clean[rid][k]=v
            sources[rid][k]=src
        a=clean[rid]
        if 'share' in a and ('energy' in issues[rid] or 'renewable' in issues[rid]):
            block('share','Input quarantined')
        if all(f in a for f in ('energy','renewable','share')):
            if not a['energy'] or abs(a['renewable']/a['energy']*100-a['share'])>.001:
                block('share','Share mismatch')
        for check in policy.get('sums',[]):
            if not reconcile(check['parts'],check['total'],check['steps']):
                block(check['field'],'Total exceeds rounding tolerance')
    return clean,issues,sources

def analyse(data,prepared,rules,k,y,minimum=5):
    vals,issues,sources=prepared
    rid=k+str(y);co=data[rid]['company'];cfg=rules.get(rid,{})
    if cfg.get('stop'):raise ValueError(cfg['stop'])
    if cfg.get('revision') and cfg['revision']!=co['source_revision']:raise ValueError('Review version mismatch')
    group=[i for i,r in data.items() if r['year']==y and r['company']['industry']==co['industry']]
    now=vals[rid];prior=k+str(y-1)
    facts={};bench={};changes={}
    for f,v in now.items():
        members={i:vals[i][f] for i in group if f in vals[i]}
        if len(members)>=minimum:
            bench[f]=dict(median=statistics.median(members.values()),n=len(members),
                position=1+sum(x>v for x in members.values()),members=members)
        if f not in vals.get(prior,{}) or f in cfg.get('breaks',[]):continue
        if f in ('s2','s3') and f not in cfg.get('comparable',[]):continue
        old=vals[prior][f]
        if f not in cfg.get('comparable',[]) and (sources[prior][f]!=sources[rid][f] or sources[rid][f]=='pending'):continue
        if min(v,old)>0 and max(v,old)/min(v,old)>=100:continue
        changes[f]=dict(old=old,new=v,delta=v-old,percent=growth(old,v),inputs=[prior,rid])
    if not now:raise ValueError('No usable values')
    if not 1<=cfg.get('pages',2)<=3:raise ValueError('Topic count must be 1 to 3')
    if not bench:raise ValueError('No permitted benchmark')
    priority=cfg.get('priority',[])+['share','pue','wue','electricity','water','energy','s1','s2','discharge']
    lead=next((f for f in priority if f in bench and f in changes),None) or next((f for f in priority if f in bench),next(iter(bench)))
    topics=[]
    for f in dict.fromkeys(priority+list(changes)):
        if f not in changes or f in topics or changes[f]['delta']==0:continue
        if f in ('energy','electricity') and set(topics)&{'energy','electricity'}:continue
        topics.append(f)
        if len(topics)==3:break
    verified=cfg.get('revision')==co['source_revision'] and cfg.get('annual_review')=='approved'
    return dict(code=k,year=y,company=cfg.get('name') or co.get('english') or co['name'],
        revision=co['source_revision'],industry=co['industry'],population=len(group),lead=lead,
        benchmark=bench,changes=changes,topics=topics[:cfg.get('pages',2)],values=now,
        issues=issues[rid],sources=sources[rid],annual_review_verified=verified,
        scope=cfg.get('scope',{}),notes=cfg.get('notes',{}),
        counts=dict(available=sum(f in now for f in CORE),held=sum(f in issues[rid] for f in CORE)),
        inputs=[rid,prior],formulae={'percent':'100*(new/old-1) for old>0','delta':'new-old',
        'position':'1 + count(values greater than target), volume only','median':'sorted midpoint'})
