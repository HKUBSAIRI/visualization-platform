import openpyxl,pathlib,json,hashlib
from decimal import Decimal
p=next(pathlib.Path('output').glob('*.xlsx'))
w=openpyxl.load_workbook(p,read_only=True,data_only=True)
rows=[]
units={'基本货币单位':1,'千':1000,'万':10000,'亿':100000000,'百万':1000000}
for raw in list(w.worksheets[0].values)[5:]:
 if len(raw)<6 or not raw[1]:continue
 r=list(raw[1:]);r+= [None]*(13-len(r))
 code,symbol,name,english,year,start,end,value,currency,unit,status,url,note=r[:13]
 out=dict(code=str(code).zfill(5),year=int(year),name=name,english=english,status=status,currency=currency,unit=unit,raw_value=value,period_start=str(start) if start else None,period_end=str(end) if end else None,source_url=url,notes=note)
 if status=='已取得':
  assert unit in units,(code,unit)
  amount=Decimal(str(value))*units[unit]/Decimal(1000000)
  assert amount.is_finite() and amount>=0 and currency and url,(code,year)
  out['revenue_million']=str(amount)
 rows.append(out)
assert len(rows)==2022 and len({(r['code'],r['year']) for r in rows})==2022
pathlib.Path('workbook-revenue.json').write_text(json.dumps({'filename':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'rows':rows},ensure_ascii=False),encoding='utf-8')
print('Prepared',len(rows),'records')
