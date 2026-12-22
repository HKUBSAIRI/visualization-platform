"""Apply the user's authoritative revenue workbook to active source-company years."""
import json,time
from pathlib import Path

def apply_workbook(store,catalog):
    path=Path(store.security.path).parent/'workbook-revenue.json'
    if not path.exists():return False
    document=json.loads(path.read_text(encoding='utf-8'))
    records={(r['code'],r['year']):r for r in document['rows']}
    with store.security.connection() as db:
        for company in catalog:
            for year in company['years']:
                row=records.get((company['code'],year));payload=None
                if row and row['status']=='已取得':
                    status='filled'
                    payload=json.dumps(dict(company_code=company['code'],fiscal_year=year,
                        revenue_million=row['revenue_million'],currency=row['currency'],
                        period_start=row['period_start'],period_end=row['period_end'],
                        source_url=row['source_url'],source_title=document['filename'],
                        verification='user_supplied_workbook',workbook_sha256=document['sha256']),ensure_ascii=False)
                else:status='needs_review' if row and row['status'] in ('待核验','过渡期') else 'not_found'
                reason=None if status=='filled' else row['status'] if row else 'workbook_record_missing'
                old=db.execute('SELECT status,payload,reason FROM revenue_master WHERE company=? AND year=?',(company['code'],year)).fetchone()
                if old and (old['status'],old['payload'],old['reason'])==(status,payload,reason):continue
                db.execute('INSERT INTO revenue_master(company,year,status,payload,reason,updated) VALUES (?,?,?,?,?,?) ON CONFLICT(company,year) DO UPDATE SET status=excluded.status,payload=excluded.payload,reason=excluded.reason,updated=excluded.updated',
                    (company['code'],year,status,payload,reason,time.time()))
    return True

if __name__=='__main__':
    import os
    from .repository import Repository
    from .security import Security
    from .revenue import RevenueStore
    store=RevenueStore(Security(os.environ['ESG_PORTAL_STATE']))
    print({'workbook_applied':apply_workbook(store,Repository().catalog())})
