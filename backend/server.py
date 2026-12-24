import json
import logging
import os
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .repository import METRICS, Repository
from .security import Denied, Security
from .revenue import RevenueStore, SPECIAL, expand_fields, enrich

ROOT = Path(__file__).resolve().parent.parent
COOKIE = 'esg_session'


class Comparison(BaseModel):
    codes: list[str] = Field(min_length=1,max_length=350)
    fields: list[str] = Field(min_length=1,max_length=8)
    year: int


class Credentials(BaseModel):
    model_config = ConfigDict(extra='forbid')
    email: str = Field(min_length=3, max_length=150)
    password: str = Field(min_length=12, max_length=128, repr=False)


def create_app(repo=None, state_path=None, policy=None, revenue_provider=None):
    security = Security(state_path or os.getenv('ESG_PORTAL_STATE',str(ROOT/'private'/'accounts.sqlite3')))
    policy = policy or json.loads((ROOT/'backend'/'policy.json').read_text(encoding='utf-8'))
    repo = repo or Repository()
    if len(policy['free_company_codes']) > 3 or any(k not in METRICS for key in ('free_fields','paid_fields','aggregate_fields') for k in policy[key]):
        raise ValueError('Invalid portal policy')
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.security = security
    app.state.repo = repo
    revenues=RevenueStore(security,revenue_provider)
    app.state.revenues=revenues
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=os.getenv('ESG_PORTAL_HOSTS','127.0.0.1,localhost,testserver').split(','))

    @app.middleware('http')
    async def guard(request, call_next):
        started = time.monotonic()
        ip = request.client.host if request.client else 'unknown'
        client = security.client_id(ip)
        uid, error = None, None
        request.state.audit = {}
        try:
            if request.method not in ('GET','POST','HEAD'):
                raise Denied('method_not_allowed',405)
            if len(request.url.query) > 1200 or len(request.url.path) > 200:
                raise Denied('invalid_request',400)
            if request.url.path.startswith('/api/'):
                security.rate('api:'+client,60)
                security.rate('api-global',600)
                if request.method == 'POST':
                    host = request.url.hostname
                    local = host in ('localhost','127.0.0.1') and ip in ('127.0.0.1','::1','testclient')
                    if request.url.scheme != 'https' and not local:
                        raise Denied('https_required',403)
                    if int(request.headers.get('content-length','0')) > 4096:
                        raise Denied('invalid_request',413)
                    if request.headers.get('content-type','').split(';')[0] != 'application/json':
                        raise Denied('invalid_request',415)
                    chunks=[]
                    size=0
                    async for chunk in request.stream():
                        size+=len(chunk)
                        if size>4096:
                            raise Denied('invalid_request',413)
                        chunks.append(chunk)
                    request._body=b''.join(chunks)
                    origin = request.headers.get('origin')
                    if origin and origin != str(request.base_url).rstrip('/'):
                        raise Denied('invalid_origin',403)
                request.state.user = security.user(request.cookies.get(COOKIE))
                if request.state.user:
                    uid = request.state.user['id']
                    security.rate('user:'+uid,45)
                if request.url.path not in ('/api/preview','/api/session','/api/register','/api/login','/api/logout') and not uid:
                    raise Denied('login_required',401)
            response = await call_next(request)
        except Denied as exc:
            error = exc.code
            response = JSONResponse({'error':exc.code}, status_code=exc.status)
            if exc.status == 429:
                response.headers['Retry-After'] = '60' if exc.code == 'rate_limited' else '3600'
        except Exception:
            logging.error('Portal request failed; inspect server health without dumping credentials')
            error = 'service_unavailable'
            response = JSONResponse({'error':error},status_code=503)
        response.headers.update({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
          'Referrer-Policy':'same-origin','X-Frame-Options':'DENY',
          'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"})
        if request.url.scheme == 'https':
            response.headers['Strict-Transport-Security'] = 'max-age=31536000'
        if request.url.path.startswith('/api/'):
            # No query strings, auth request bodies, email addresses or DB response bodies.
            route = '/api/company/{code}' if request.url.path.startswith('/api/company/') else '/api/revenue/{code}' if request.url.path.startswith('/api/revenue/') else request.url.path if request.url.path in ('/api/preview','/api/session','/api/register','/api/login','/api/logout','/api/disclosure','/api/insights','/api/library','/api/catalog','/api/compare','/api/overview','/api/revenue-search','/api/revenue-confirm') else '/api/unknown'
            security.audit(**dict(dict(uid=uid,client=client,route=route,status=response.status_code,code=error,
                duration_ms=int((time.monotonic()-started)*1000)),**request.state.audit))
        return response

    @app.exception_handler(Denied)
    async def denied(request, exc):
        request.state.audit['code'] = exc.code
        return JSONResponse({'error':exc.code},status_code=exc.status,
            headers={'Retry-After':'3600'} if exc.status == 429 else None)

    # Omit submitted values from Pydantic validation errors, especially passwords.
    from fastapi.exceptions import RequestValidationError
    @app.exception_handler(RequestValidationError)
    async def validation_error(request,exc):
        return JSONResponse({'error':'invalid_request'},status_code=422)

    def params(request,allowed):
        if set(request.query_params)-set(allowed) or any(len(request.query_params.getlist(k))!=1 for k in request.query_params):
            raise Denied('invalid_request',400)

    def years(catalog):
        return sorted({y for c in catalog for y in c['years']})

    def full_view(user):
        grant = Path(security.path).parent / 'full-viewer.id'
        return (user['plan']=='paid' and user['email']==os.getenv('ESG_FULL_VIEWER_EMAIL')
                and grant.is_file() and grant.read_text().strip()==user['id'])

    def fields_for(user):
        return policy['paid_fields' if user['plan']=='paid' else 'free_fields']

    def allowed_catalog(user):
        return [public_company(c) for c in repo.catalog() if user['plan']=='paid' or c['code'] in policy['free_company_codes']]

    def public_company(company):
        company=dict(company)
        if 'source_revision' in company:company['source_revision']=security.client_id('catalog:'+company['source_revision'])
        return company

    def profile(user):
        return None if not user else {k:user[k] for k in ('id','email','plan','paid_until')}

    def issue(request, uid):
        old = request.cookies.get(COOKIE)
        if old:
            security.logout(old)
        token = security.session(uid)
        response = JSONResponse({'user':profile(security.user(token))})
        response.set_cookie(COOKIE,token,max_age=28800,httponly=True,samesite='strict',secure=request.url.scheme=='https',path='/')
        return response

    @app.get('/api/session')
    def session(request: Request):
        return {'user':profile(request.state.user),'features':{'revenue_backend':True}}

    @app.post('/api/register')
    def register(request: Request, body: Credentials):
        security.rate('register:'+security.client_id(request.client.host),3,3600)
        email = body.email.strip().casefold()
        if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):
            raise Denied('invalid_request',422)
        uid = security.register(email,body.password)
        response = issue(request,uid)
        request.state.audit['uid'] = uid
        return response

    @app.post('/api/login')
    def login(request: Request, body: Credentials):
        security.rate('login:'+security.client_id(request.client.host),6)
        uid = security.login(body.email.strip().casefold(),body.password)
        response = issue(request,uid)
        request.state.audit['uid'] = uid
        return response

    @app.post('/api/logout')
    def logout(request: Request):
        security.logout(request.cookies.get(COOKIE,''))
        response = JSONResponse({'ok':True})
        response.delete_cookie(COOKIE,path='/')
        return response

    @app.get('/api/catalog')
    def catalog(request: Request):
        params(request,[])
        all_companies = repo.catalog()
        visible=[public_company(c) for c in all_companies if request.state.user['plan']=='paid' or c['code'] in policy['free_company_codes']]
        return {'companies':revenues.catalog_metadata(visible),'years':years(visible),'refreshed_at':int(time.time()),
          'fields':{k:{'name':METRICS[k][1],'unit':METRICS[k][2]} for k in fields_for(request.state.user)},
          'plan':request.state.user['plan'],'revenue_backend':True,'revenue_requires_confirmation':False,
          'policy':{'full_view':full_view(request.state.user),'daily_cells':None if full_view(request.state.user) else 3000 if request.state.user['plan']=='paid' else 80,
                    'rolling_30d_cells':None if full_view(request.state.user) else 30000 if request.state.user['plan']=='paid' else 800,
                    'max_fields_per_request':8,'minimum_group_size':policy['minimum_group_size']}}

    from threading import Lock
    preview_lock = Lock()
    cached = {}

    @app.get('/api/preview')
    def preview(request: Request):
        params(request, [])
        with preview_lock:
            if time.monotonic() < cached.get('expires', 0):
                return cached['data']
            companies = repo.catalog()
            codes = set(policy['free_company_codes']) & {'00700','00728','00941'}
            fields = [k for k in ('water','energy','carbon')
                      if k in policy['aggregate_fields'] and k in policy['free_fields']]
            frames = []
            threshold = max(5, policy['minimum_group_size'])
            for year in sorted(years(companies))[-6:]:
                members = {c['code'] for c in companies if year in c['years']}
                if len(members) < threshold:
                    continue
                data = repo.values(year, fields)
                totals = {}
                averages = {}
                for k in fields:
                    vals = [row['values'].get(k) for code,row in data.items()
                            if code in members and row['values'].get(k) is not None]
                    if len(vals) >= threshold:
                        totals[k] = round(sum(vals),2)
                        averages[k] = dict(mean=sum(vals)/len(vals),n=len(vals))
                samples = {code:{k:data[code]['values'].get(k) for k in fields}
                           for code in members & codes & data.keys()}
                frames.append(dict(year=year,count=len(members),totals=totals,averages=averages,samples=samples))
            cached.update(data=frames, expires=time.monotonic()+60)
            return frames

    @app.get('/api/overview')
    def overview(request: Request, year: int):
        params(request,['year'])
        all_companies = repo.catalog()
        if year not in years(all_companies):
            raise Denied('invalid_year',400)
        fields = policy['aggregate_fields']
        data = repo.values(year,fields)
        threshold = max(5,policy['minimum_group_size'])
        industries = sorted({c['industry'] for c in all_companies if year in c['years'] and c['industry']})
        def summarize(members):
            summary = {}
            for field in fields:
                vals = [data[c['code']]['values'].get(field) for c in members if c['code'] in data]
                vals = [v for v in vals if isinstance(v,(float,int))]
                summary[field] = {'value':round(sum(vals),2) if len(vals)>=threshold else None,
                    'reported':len(vals) if len(vals)>=threshold else None,
                    'status':'available' if len(vals)>=threshold else 'suppressed'}
            return summary
        members = [c for c in all_companies if year in c['years']]
        groups = []
        for ind in industries:
            group = [c for c in members if c['industry']==ind]
            groups.append({'industry':ind,'count':len(group) if len(group)>=threshold else None,'metrics':summarize(group)})
        # Complementary suppression: suppress each metric's entire sector breakdown if
        # any sector is below threshold, so total minus other sectors cannot reveal it.
        for field in fields:
            if any(g['metrics'][field]['status']=='suppressed' for g in groups):
                for g in groups:
                    g['metrics'][field]={'value':None,'reported':None,'status':'suppressed'}
        return {'year':year,'company_count':len(members) if len(members)>=threshold else None,
                'metrics':summarize(members),'groups':groups,'minimum_group_size':threshold}

    @app.get('/api/company/{code}')
    def company(request: Request,code: str,year: int,fields: str):
        params(request,['year','fields'])
        if not re.fullmatch(r'\d{5}',code):
            raise Denied('not_available',404)
        company = next((c for c in allowed_catalog(request.state.user) if c['code']==code),None)
        if not company:
            raise Denied('not_available',404)
        requested = sorted(set(fields.split(',')))
        if not 1<=len(requested)<=8 or not set(requested)<=set(fields_for(request.state.user)):
            raise Denied('field_not_allowed',403)
        if year not in company['years']:
            raise Denied('invalid_year',400)
        request.state.audit.update(company=code,year=year,fields=requested)
        expanded=expand_fields(requested)
        if not full_view(request.state.user):
            security.consume(request.state.user,code,year,expanded)
        values = repo.values(year,expanded,[code]).get(code,{'values':{},'status':{}})
        return format_result(request,company,year,requested,values)

    @app.post('/api/compare')
    def compare(request: Request, batch: Comparison):
        params(request,[])
        user=request.state.user
        if not full_view(user):
            raise Denied('not_available',403)
        fields=list(dict.fromkeys(batch.fields))
        if not set(fields)<=set(fields_for(user)):
            raise Denied('field_not_allowed',403)
        codes=list(dict.fromkeys(batch.codes))
        members={c['code']:c for c in allowed_catalog(user) if batch.year in c['years']}
        if not set(codes)<=members.keys():
            raise Denied('not_available',404)
        request.state.audit.update(company=','.join(codes),year=batch.year,fields=fields)
        data=repo.values(batch.year,expand_fields(fields),codes)
        return [format_result(request,members[k],batch.year,fields,
                data.get(k,{'values':{},'status':{}})) for k in codes]

    def format_result(request,company,year,requested,values):
        code=company['code']
        revenue=revenues.approved(request.state.user,code,year) if set(requested)&SPECIAL else None
        results=enrich(values['values'],requested,revenue)
        status={k:('backend_web_supplement' if results[k] is not None else 'missing') if k in SPECIAL else values['status'].get(k,'missing') for k in requested}
        response={'company':company,'year':year,'values':results,'status':status,'sources':{k:values.get('sources',{}).get(k) for k in requested}}
        if set(requested)&SPECIAL:
            response['revenue_currency']=revenue['currency'] if revenue else None
            response['revenue_source']={k:revenue[k] for k in ('source_url','source_title','period_start','period_end','currency','verification')} if revenue else None
        return response

    from .disclosure import install
    install(app,repo,security,max(5,policy["minimum_group_size"]),full_view)
    from .insights import register
    register(app,repo,security,allowed_catalog,fields_for,policy,full_view)
    ASSETS = {'/':'index.html','/index.html':'index.html','/portal.js':'portal.js','/i18n.js':'i18n.js','/revenue-i18n.js':'revenue-i18n.js',
        '/style.css':'style.css','/simple.css':'simple.css','/portal.css':'portal.css',
        '/vendor/vue.js':'vendor/vue.js','/vendor/echarts.js':'vendor/echarts.js'}
    @app.get('/{path:path}')
    def assets(path: str):
        filename = ASSETS.get('/'+path)
        if not filename:
            raise Denied('not_available',404)
        return FileResponse(ROOT/'demo'/filename)
    return app
