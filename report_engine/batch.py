import argparse,datetime,json,re,sys,hashlib
from pathlib import Path
from research import prepare,analyse,load_evidence,INFO
from writer import write,packet
import layout
from locate import locate
HERE=Path(__file__).resolve().parent
ROOT=HERE.parent

def dump(path,obj):
    tmp=path.with_suffix('.part')
    tmp.write_text(json.dumps(obj,ensure_ascii=False,indent=2,allow_nan=False),'utf8')
    tmp.replace(path)
def read(path):
    return json.loads(Path(path).read_text('utf-8-sig'))

def run():
    p=argparse.ArgumentParser()
    p.add_argument('--year',type=int,required=True)
    g=p.add_mutually_exclusive_group(required=True)
    g.add_argument('--codes',nargs='+');g.add_argument('--industry');g.add_argument('--all',action='store_true')
    p.add_argument('--snapshot',type=Path)
    p.add_argument('--evidence',type=Path)
    p.add_argument('--reports',type=Path,help='Local reports directory containing five digit code folders')
    p.add_argument('--rules',type=Path,default=None)
    p.add_argument('--out',type=Path,default=HERE/'local'/'runs')
    p.add_argument('--writer',choices=['draft','edited','model','qwen'],default='draft')
    p.add_argument('--docx-only',action='store_true')
    p.add_argument('--replay',type=Path,help='Reviewed per-code facts.json folders, no model requests')
    p.add_argument('--template',type=Path,default=HERE/'local/master.docx')
    p.add_argument('--skill',type=Path,default=HERE/'writing.md')
    p.add_argument('--pdf-only',action='store_true')
    args=p.parse_args();year=args.year
    if not args.template.is_file():p.error('Supply the approved Word master with --template')
    if args.pdf_only and args.docx_only:p.error('Incompatible output flags')
    if args.codes and any(not re.fullmatch('[0-9]{5}',c) for c in args.codes):p.error('Five-digit codes required')
    if args.snapshot:
        data=read(args.snapshot);minimum=5
        codes=args.codes or sorted({r['company']['code'] for r in data.values() if r['year']==year and (args.all or args.industry==r['company']['industry'])})
    else:
        from portal import fetch
        data,codes,minimum=fetch(year,args.codes,HERE/'local'/'cache',args.industry)
    if any(not re.fullmatch('[0-9]{5}',k) for k in codes):raise ValueError('Invalid company code')
    if not codes:raise ValueError('No matching companies')
    stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    folder=args.out/stamp;folder.mkdir(exist_ok=False,parents=True)
    print(folder,flush=True)
    rules=read(args.rules) if args.rules else {};ev=load_evidence(args.evidence)
    skill=args.skill.read_text('utf-8-sig')
    template=args.template
    vals=prepare(data,rules,ev)
    dump(folder/'inputs.json',dict(data=data,rules=rules,evidence=list(ev.values()),issues=vals[1],
         timestamp=stamp,writer=args.writer,skill_sha256=hashlib.sha256(skill.encode()).hexdigest(),
         master_sha256=hashlib.sha256(template.read_bytes()).hexdigest()))
    states={};jobs={};history=[]
    if args.replay and args.writer!='draft':p.error('Replay cannot call a model')
    if args.replay:import editor
    if args.writer=='qwen':
        import editor
        api=editor.client()
    for k in dict.fromkeys(codes):
        dest=folder/k;dest.mkdir()
        item=states[k]=dict(status='blocked',published=False,pdf='not_run',visual='not_run')
        try:
            a=analyse(data,vals,rules,k,year,minimum)
            item.update(annual_review_verified=a['annual_review_verified'],held=list(a['issues']))
            if args.reports or ev:
                located=locate(args.reports,a,ev)
                dump(dest/'locators.json',located)
                item['local_documents']=len(located['documents'])
            policy=rules.get(k+str(year),{})
            if args.replay:
                text=editor.replay(args.replay/k/'facts.json',a,policy,vals[0],history)
            elif args.writer=='qwen':
                text=editor.select(api,a,policy,vals[0],history,skill,folder/'usage.jsonl')
            else:
                text=write(a,args.writer,skill,policy.get('copy',{}))
            dump(dest/'facts.json',a);dump(dest/'brief.json',packet(a))
            dump(dest/'copy.json',text)
            path=dest/f'{k}_{year}_Environmental_Performance_Report_Review.docx'
            summary=layout.render(a,text,template,path)
            dump(dest/'profile_review.json',dict(code=k,year=year,summary=summary,topics=a['topics'],publish=False))
            jobs[k]=(path,a,text)
            item.update(status='review_docx',topics=a['topics'])
        except Exception as exc:
            item['error']=type(exc).__name__+(': '+str(exc)[:180] if isinstance(exc,(ValueError,KeyError)) else '')
        dump(folder/'manifest.json',states)
    if jobs and not args.docx_only:
        try:layout.export([j[0] for j in jobs.values()])
        except Exception as exc:print('Word export interrupted:',type(exc).__name__)
        for k,(path,a,text) in jobs.items():
            try:
                pages=layout.inspect(path.with_suffix('.pdf'),a,text)
                if args.pdf_only:path.unlink()
                states[k].update(status='review',pdf='passed',pages=pages)
            except Exception as exc:
                states[k].update(status='blocked',pdf='failed',error=str(exc)[:160])
            dump(folder/'manifest.json',states)
    print(json.dumps(states))
    return int(any(v['status']=='blocked' for v in states.values()))
if __name__=='__main__':sys.exit(run())
