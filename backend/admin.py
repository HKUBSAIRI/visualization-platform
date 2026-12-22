"""Server-shell administration only: no public endpoint can grant a paid plan."""
import argparse
import json
import os
import time
from pathlib import Path
from .security import Security


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action',choices=['users','usage','set-plan','disable','enable'])
    parser.add_argument('--email')
    parser.add_argument('--plan',choices=['free','paid'])
    parser.add_argument('--days',type=int,default=30)
    args = parser.parse_args()
    store = Security(os.getenv('ESG_PORTAL_STATE',str(Path(__file__).resolve().parent.parent/'private'/'accounts.sqlite3')))
    with store.connection() as db:
        if args.action=='users':
            result = db.execute('SELECT id,email,plan,paid_until,disabled,created,last_login FROM users ORDER BY created DESC').fetchall()
        elif args.action=='usage':
            result = db.execute('SELECT u.email,u.plan,count(a.id) AS requests,last_login,max(a.at) AS last_access '
                'FROM users u LEFT JOIN access a ON a.user_id=u.id AND a.at>? GROUP BY u.id ORDER BY requests DESC', (time.time()-7*86400,)).fetchall()
        else:
            if not args.email or not 1<=args.days<=366:
                parser.error('--email and valid --days required')
            user = db.execute('SELECT id FROM users WHERE email=?',(args.email.strip().casefold(),)).fetchone()
            if not user:
                parser.error('account not found')
            if args.action=='set-plan':
                if not args.plan:
                    parser.error('--plan required')
                db.execute('UPDATE users SET plan=?,paid_until=? WHERE id=?',(args.plan,time.time()+args.days*86400 if args.plan=='paid' else None,user['id']))
            else:
                db.execute('UPDATE users SET disabled=? WHERE id=?',(int(args.action=='disable'),user['id']))
                db.execute('DELETE FROM sessions WHERE user_id=?',(user['id'],))
            result = [{'ok':True,'action':args.action}]
    print(json.dumps([dict(r) for r in result],ensure_ascii=False,default=str,indent=2))


if __name__=='__main__':
    main()
