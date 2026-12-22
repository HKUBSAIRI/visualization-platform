"""Server-only resumable annual-revenue backfill. No HTTP invocation exists."""
import argparse
import json
import os
import time
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .repository import Repository
from .revenue import RevenueStore,REPORT_LOCATORS
from .security import Security,Denied


def enqueue(store,catalog):
    active={(c['code'],year) for c in catalog for year in c['years']}
    with store.security.connection() as db:
        db.execute('BEGIN IMMEDIATE')
        for row in db.execute('SELECT company,year,status,payload FROM revenue_master').fetchall():
            key=(row['company'],row['year'])
            if key not in active and row['status']!='retired':
                db.execute("UPDATE revenue_master SET status='retired',reason='source_removed',updated=? WHERE company=? AND year=?",(time.time(),*key))
            elif key in active and row['status']=='retired':
                db.execute('UPDATE revenue_master SET status=?,reason=NULL,attempts=0,updated=? WHERE company=? AND year=?',('filled' if row['payload'] else 'queued',time.time(),*key))
        for company in catalog:
            revision=company.get('source_revision') or json.dumps(company['years'])
            previous=db.execute('SELECT revision FROM revenue_source_versions WHERE company=?',(company['code'],)).fetchone()
            if previous and previous[0]!=revision:
                db.execute("UPDATE revenue_master SET status='queued',attempts=0,reason='source_updated',updated=? WHERE company=? AND status IN ('failed','not_found','needs_review')",(time.time(),company['code']))
            db.execute('INSERT INTO revenue_source_versions VALUES (?,?) ON CONFLICT(company) DO UPDATE SET revision=excluded.revision',(company['code'],revision))
            for year in company['years']:
                db.execute('INSERT OR IGNORE INTO revenue_master(company,year,updated) VALUES (?,?,?)',
                    (company['code'],year,time.time()))
    from .workbook_revenue import apply_workbook
    apply_workbook(store,catalog)


def status(store):
    with store.security.connection() as db:
        rows=db.execute('SELECT status,count(*) AS n FROM revenue_master GROUP BY status').fetchall()
    return {r['status']:r['n'] for r in rows}


def bounded_search(company,year):
    """A hard process deadline also covers slow trickle responses/PDF parsing."""
    try:
        proc=subprocess.run([sys.executable,'-m','backend.revenue_batch','--fetch-one'],
            input=json.dumps({'company':company,'year':year}),text=True,capture_output=True,
            timeout=int(os.getenv('ESG_REVENUE_ITEM_TIMEOUT','240')))
    except subprocess.TimeoutExpired:
        raise Denied('revenue_search_timeout',504)
    try:result=json.loads(proc.stdout)
    except (ValueError,TypeError):raise Denied('revenue_worker_failed',502)
    if proc.returncode or 'error' in result:raise Denied(result.get('error','revenue_worker_failed'),502)
    return result


def run(store,catalog,maximum=20,search_fn=None,workers=1):
    enqueue(store,catalog)
    lookup={c['code']:c for c in catalog}
    with store.security.connection() as db:
        todo=[dict(r) for r in db.execute('SELECT company,year,attempts FROM revenue_master '
            'WHERE status=? AND attempts<1',('queued',)).fetchall()]
    todo=[r for r in todo if r['company'] in lookup and r['year'] in lookup[r['company']]['years']]
    todo.sort(key=lambda r:((r['company'],r['year']) not in REPORT_LOCATORS,-r['year'],r['attempts'],r['company']))
    stop=threading.Event()
    def process(item):
        if stop.is_set():return 0
        company=lookup[item['company']];year=item['year']
        try:
            print(json.dumps({'company':company['code'],'year':year,'status':'searching'},ensure_ascii=False),flush=True)
            result=search_fn(company,year) if search_fn else store.search({'id':'__server_revenue_batch__','plan':'batch'},company,year)
            with store.security.connection() as db:
                db.execute('UPDATE revenue_master SET attempts=attempts+1,updated=? WHERE company=? AND year=?',
                    (time.time(),company['code'],year))
            candidate=result.get('candidate')
            accepted=store.publish(company,year,candidate)
            if not accepted:
                outcome='needs_review' if candidate else 'not_found'
                with store.security.connection() as db:
                    db.execute("UPDATE revenue_master SET status=?,reason=?,next_retry=?,updated=? WHERE company=? AND year=? AND status!='retired'",
                        (outcome,'search_answer_basic_checks_not_satisfied' if candidate else 'model_search_no_answer',time.time()+7*86400,time.time(),company['code'],year))
            print(json.dumps({'company':company['code'],'year':year,'status':'filled' if accepted else outcome},ensure_ascii=False),flush=True)
            return 1
        except Denied as exc:
            if exc.code in ('browser_search_challenge','browser_search_blocked','browser_search_not_installed'):
                stop.set();print(json.dumps({'status':'paused','reason':exc.code}),flush=True);return 0
            if exc.code=='revenue_search_quota':
                stop.set();print('DAILY_SEARCH_LIMIT_REACHED',flush=True);return 0
            with store.security.connection() as db:
                db.execute("UPDATE revenue_master SET status=?,reason=?,attempts=attempts+1,next_retry=?,updated=? WHERE company=? AND year=? AND status!='retired'",
                    ('failed',exc.code,time.time()+86400,time.time(),company['code'],year))
            print(json.dumps({'company':company['code'],'year':year,'status':'failed','reason':exc.code}),flush=True)
            return 1
        except Exception as exc:
            with store.security.connection() as db:
                db.execute("UPDATE revenue_master SET status=?,reason=?,attempts=attempts+1,next_retry=?,updated=? WHERE company=? AND year=? AND status!='retired'",
                    ('failed',type(exc).__name__,time.time()+86400,time.time(),company['code'],year))
            print(json.dumps({'company':company['code'],'year':year,'status':'failed','reason':type(exc).__name__}),flush=True)
            return 1
    with ThreadPoolExecutor(max_workers=max(1,min(3,workers))) as pool:
        return sum(pool.map(process,todo[:maximum]))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--status',action='store_true')
    parser.add_argument('--max-items',type=int,default=20)
    parser.add_argument('--fetch-one',action='store_true',help=argparse.SUPPRESS)
    parser.add_argument('--workers',type=int,default=3)
    parser.add_argument('--retry-missing',action='store_true',help='Explicitly retry the current catalog entries without published revenue')
    parser.add_argument('--sync-only',action='store_true',help='Discover new source company-years and retire deleted source entries, without model calls')
    args=parser.parse_args()
    root=Path(__file__).resolve().parent.parent
    store=RevenueStore(Security(os.getenv('ESG_PORTAL_STATE',str(root/'private'/'accounts.sqlite3'))))
    if args.fetch_one:
        try:
            data=json.loads(sys.stdin.read(4096))
            Repository()  # initialize the configured model adapter's import path
            result=store.search({'id':'__server_revenue_batch__','plan':'batch'},data['company'],data['year'])
            print(json.dumps(result,ensure_ascii=False))
        except Denied as exc:
            print(json.dumps({'error':exc.code}));sys.exit(1)
        except Exception:
            print(json.dumps({'error':'revenue_worker_failed'}));sys.exit(1)
        return
    if args.status:
        print(json.dumps(status(store),ensure_ascii=False));return
    if args.sync_only:
        enqueue(store,Repository().catalog())
        print(json.dumps(status(store),ensure_ascii=False));return
    import fcntl
    with (root/'private'/'revenue-batch.lock').open('a') as lock:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            print('BATCH_ALREADY_RUNNING');return
        repo=Repository();catalog=repo.catalog()
        if (Path(store.security.path).parent/'workbook-revenue.json').exists():
            enqueue(store,catalog)
            print('USER_WORKBOOK_ACTIVE; browser enrichment disabled');return
        if args.retry_missing:
            allowed={(c['code'],y) for c in catalog for y in c['years']}
            with store.security.connection() as db:
                rows=[dict(r) for r in db.execute("SELECT * FROM revenue_master WHERE status!='filled'") if (r['company'],r['year']) in allowed]
                if len(rows)>args.max_items:raise RuntimeError('Retry scope exceeds explicit max-items')
                audit=root/'private'/('revenue-retry-'+str(time.time_ns())+'.json')
                audit.write_text(json.dumps(rows,ensure_ascii=False),encoding='utf-8')
                for r in rows:
                    db.execute("UPDATE revenue_master SET status='queued',attempts=0,reason=NULL,updated=? WHERE company=? AND year=? AND status!='filled'",(time.time(),r['company'],r['year']))
                prior=db.execute('SELECT n FROM rate WHERE key=? AND bucket=?',('revenue-global',int(time.time())//86400)).fetchone()
            # The owner explicitly authorized a fresh pass of this fixed scope.
            # Keep earlier usage; allow at most one additional request per missing item.
            os.environ['ESG_REVENUE_DAILY_LIMIT']=str(min(500,(prior[0] if prior else 0)+len(rows)))
            print(json.dumps({'retry_scope':len(rows),'workers':args.workers,'daily_request_ceiling':int(os.environ['ESG_REVENUE_DAILY_LIMIT'])}),flush=True)
        run(store,catalog,maximum=max(1,min(500,args.max_items)),search_fn=bounded_search,workers=args.workers)
        print(json.dumps(status(store),ensure_ascii=False),flush=True)


if __name__=='__main__':main()
