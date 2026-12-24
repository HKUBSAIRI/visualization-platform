"""Local-only retrieval hints, never automatically promote a source label."""
import hashlib,re
from pathlib import Path
import fitz
from research import INFO

def locate(root,a,ev):
    code=a['code'];rid=code+str(a['year'])
    paths=list((Path(root)/code).rglob('*'+str(a['year'])+'*.pdf')) if root else []
    evidence={k:ev.get((rid,INFO[k][2])) for k in a['values']}
    result={'status':'candidate_only','fields':{},'documents':[]}
    for k,r in evidence.items():
        if r:
            result['fields'][k]={'fact':r['fact'],'locked':r['locked'],'derived':r['derived'],
             'candidate_only':True,'links':[e['id'] for e in r.get('evidence') or []]}
    for path in paths:
        digest=hashlib.sha256(path.read_bytes()).hexdigest()
        with fitz.open(path) as pdf:
            doc=dict(name=path.name,sha256=digest,pages=len(pdf),matches={})
            result['documents'].append(doc)
            patterns={}
            for k,x in a['values'].items():
                if x<10:continue
                patterns[k]=[]
                for factor in [1,1000,10000,1000000,100000000]:
                    for digits in (5,3,2):
                        s=f'{x/factor:.{digits}f}'.rstrip('0').rstrip('.')
                        if len(s.replace('.','').lstrip('0'))<3:continue
                        patterns[k].append((factor,re.compile(r'(?<![\d.])'+re.escape(s)+r'(?:\.0+)?(?![\d.])')))
            for page in pdf:
                text=re.sub(r'(?<=\d)[,，](?=\d)','',page.get_text())
                for k,tests in patterns.items():
                    if len(doc['matches'].get(k,[]))>=4:continue
                    for scale,pattern in tests:
                        hit=pattern.search(text)
                        if hit:
                            doc['matches'].setdefault(k,[]).append(dict(pdf_page=page.number+1,
                             raw=hit.group(),possible_multiplier=scale,
                             snippet=' '.join(text[max(0,hit.start()-145):hit.end()+105].split())))
                            break
    return result
