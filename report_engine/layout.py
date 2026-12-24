import io,statistics,copy,re
from pathlib import Path
from docx import Document
from docx.shared import Cm,Pt
from docx.text.paragraph import Paragraph
from docx.table import Table
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from research import CORE,INFO
from writer import number,difference

def put(p,s):
    if not p.runs:p.add_run()
    p.runs[0].text=str(s)
    for run in p.runs[1:]:run.text=''

def table(t,rows):
    if len(t.rows)!=len(rows):raise ValueError('Template row mismatch')
    for row,items in zip(t.rows,rows):
        if len(row.cells)!=len(items):raise ValueError('Template column mismatch')
        for cell,item in zip(row.cells,items):put(cell.paragraphs[0],item)

def chart(p,labels,values,focus,height):
    fig,ax=plt.subplots(figsize=(6.55,height/2.54))
    ax.barh(range(len(labels)),values,height=.55,color=['#00877b' if j==focus else '#7594ac' for j in range(len(labels))])
    ax.set_yticks(range(len(labels)),labels,fontsize=9,color='#123755')
    ax.invert_yaxis();ax.set_xticks([]);ax.tick_params(length=0,pad=6)
    mx=max(values) or 1
    ax.set_xlim(0,mx*1.48)
    for j,v in enumerate(values):ax.text(v+mx*.02,j,number(v),va='center',fontsize=9,color='#123755')
    for spine in ax.spines.values():spine.set_visible(False)
    fig.subplots_adjust(left=.23,right=.99,bottom=.03,top=.97)
    buf=io.BytesIO();fig.savefig(buf,dpi=200);plt.close(fig)
    p.clear();p.add_run().add_picture(buf,width=Cm(16.6))

def render(a,copytext,template,path):
    d=Document(template);p=d.paragraphs;t=d.tables
    if len(p)!=50 or len(t)!=5 or len(d.inline_shapes)!=5:raise ValueError('Unexpected master layout')
    body=d._element.body
    for item in list(body)[list(body).index(p[20]._p):-1]:body.remove(item)
    y=a['year'];v=a['values'];f=a['lead'];b=a['benchmark'][f]
    name,unit,_=INFO[f]
    put(p[1],a['company'])
    if len(a['company'])>38:p[1].runs[0].font.size=Pt(16)
    put(p[2],str(y)+' Environmental Performance Report')
    p[2].add_run('   /   For internal review').font.size=Pt(10)
    lead=f"{a['company']} recorded {number(v[f])} {unit} for {name.lower()} in {y}. The median was {number(b['median'])} {unit} across {b['n']} companies with figures."
    if a['topics']:
        x=a['topics'][0];c=a['changes'][x]
        lead+=f" {INFO[x][0]} {'rose' if c['delta']>0 else 'fell'} by {difference(x,c)}."
    put(p[3],lead);put(p[4],'Operating scale and industry benchmarks')
    put(p[5],f"The {a['industry']} sample includes {a['population']} companies. Each median includes only companies with a usable figure for that measure.")
    keys=[f]+[x for x in a['benchmark'] if x!=f][:2]
    rows=[['Measure',str(y),'Median','Sample size']]
    for x in keys:rows.append([INFO[x][0],number(v[x]),number(a['benchmark'][x]['median']),str(a['benchmark'][x]['n'])])
    while len(t[0].rows)>len(rows):t[0]._tbl.remove(t[0].rows[-1]._tr)
    table(t[0],rows)
    put(p[6],'   •   '.join(INFO[x][0]+' in '+INFO[x][1] for x in keys))
    put(p[7],name+' distribution in '+str(y)+' ('+unit+')')
    q=statistics.quantiles(b['members'].values(),n=4,method='inclusive')
    chart(p[8],['Company','Upper quartile','Median','Lower quartile'],[v[f],q[2],q[1],q[0]],0,4.4)
    put(p[9],f"The middle half of observations fell between {number(q[0])} and {number(q[2])} {unit}. Operating scale and reporting boundaries affect the comparison.")
    put(p[10],a['notes'].get('opening','Absolute volumes measure the scale of exposure. A comparison of efficiency also requires a consistent measure of output.'))
    put(p[12],f"{a['counts']['available']} of the six core indicators have usable figures in this review. Coverage describes data availability. It does not establish that every figure was disclosed directly.")
    put(p[13],'Coverage of the six core indicators')
    rows=[['Indicator',str(y)+' figure','Basis and coverage']]
    for x in CORE:
        src={'REPORTED':'Reported label','CALCULATED':'Calculated','INFERRED':'Inferred'}.get(a['sources'].get(x),'Basis unconfirmed')
        note=a['scope'].get(x,src)
        if x not in v:note='Under review' if x in a['issues'] else 'No usable figure'
        rows.append([INFO[x][0],number(v[x])+' '+INFO[x][1] if x in v else '—',note])
    table(t[1],rows)
    put(p[14],'A dash indicates that a figure could not be used. Reported labels require confirmation against the original disclosure.')
    put(p[15],'What the figures cover')
    put(p[16],a['notes'].get('coverage','Energy covers more than electricity. The treatment of purchased heat, fuels and power generated on site determines whether changes in the two totals can be reconciled.'))
    put(p[17],a['notes'].get('boundary','The categories included in Scope 3 determine how much of the value chain the reported figures describe. A partial inventory cannot establish a complete footprint.'))
    put(p[18],'Priorities for comparable disclosure')
    put(p[19],a['notes'].get('priority','Identify changes in the operating perimeter and provide comparative figures for the same facilities in both periods.'))
    for x in a['topics']:
        c=a['changes'][x];label,unit,_=INFO[x];w=copytext[x]
        def para(i,s):
            node=copy.deepcopy(p[i]._p);body.insert(-1,node);obj=Paragraph(node,d);put(obj,s);return obj
        para(20,w['title'])
        para(21,f"{label} {'increased' if c['delta']>0 else 'decreased'} by {difference(x,c)}, from {number(c['old'])} {unit} in {y-1} to {number(c['new'])} {unit} in {y}.")
        para(22,f'{label}, {y-1} and {y} ({unit})')
        chart(para(23,''),[str(y-1),str(y)],[c['old'],c['new']],1,5)
        para(24,'Reading the change');para(25,w['interpretation'])
        extra=contrast(a,x)
        if extra:para(25,extra)
        node=copy.deepcopy(t[2]._tbl);body.insert(-1,node)
        rows=[['Measure',str(y-1),str(y),'Change¹']]
        for z in [x]+a.get('related',{}).get(x,[m for m in a['changes'] if m!=x][:2]):
            r=a['changes'][z];rows.append([INFO[z][0],number(r['old']),number(r['new']),number(r['delta'])])
        tbl=Table(node,d)
        while len(tbl.rows)>len(rows):tbl._tbl.remove(tbl.rows[-1]._tr)
        table(tbl,rows)
        para(26,'Units and interpretation')
        para(27,'¹ Annual difference. '+'. '.join(row[0]+' in '+next(i[1] for i in INFO.values() if i[0]==row[0]) for row in rows[1:])+'.'+(' Share changes are in percentage points.' if any('%'==INFO[z][1] for z in [x]+a.get('related',{}).get(x,[])) else ''))
        para(28,'The next disclosure to examine');para(29,w['question'])
    # Remove unused master images and metadata before saving.
    xml=body.xml
    for rel in list(d.part.rels.values()):
        if rel.reltype.endswith('/image') and '"'+rel.rId+'"' not in xml:d.part.drop_rel(rel.rId)
    cp=d.core_properties;cp.title=a['company']+' | '+str(y);cp.author='HKU Business School'
    cp.subject=cp.comments=cp.keywords=cp.last_modified_by=''
    d.save(path)
    return lead

def contrast(a,x):
    c=a['changes'];r=a.get('related',{}).get(x,[])
    if x in ('contracts','greenuse') and 'electricity' in r and c['electricity']['delta']>0:
        supply=c[x]['delta']*(1000 if INFO[x][1]=='GWh' else 1)
        load=c['electricity']['delta']
        return f"The increase of {supply/1000:,.1f} GWh in green power equalled {supply/load*100:.1f}% of the {load/1000:,.1f} GWh rise in electricity use."
    if x=='waterlayer' and 'water' in r and 'effluent' in r:
        return f"Water use rose by {c['water']['delta']/1e6:.2f} million tonnes and wastewater discharge by {c['effluent']['delta']:.2f} million tonnes."
    if x=='electricity' and 'greenpct' in r:
        return f"The group share rose by {c['greenpct']['delta']:.1f} percentage points. The leased facility share cannot establish how much green power was secured for the rest of the group."
    return ''

def export(paths):
    import win32com.client
    word=win32com.client.DispatchEx('Word.Application')
    try:
        word.Visible=False;word.DisplayAlerts=0
        for path in paths:
            doc=word.Documents.Open(str(path.resolve()),ReadOnly=True)
            try:doc.ExportAsFixedFormat(str(path.resolve().with_suffix('.pdf')),17)
            finally:doc.Close(False)
    finally:word.Quit()

def inspect(path,a,w):
    import fitz
    with fitz.open(path) as pdf:
        if len(pdf)!=2+len(w):raise ValueError('Page overflow')
        checks=[a['company'],'Environmental disclosure quality and coverage']+[w[x]['title'] for x in a['topics']]
        for j,(page,heading) in enumerate(zip(pdf,checks)):
            text=' '.join(page.get_text().split())
            if heading not in text or len(text)<180 or (j==0 and 'For internal review' not in text):raise ValueError('Heading or density '+str(j))
            if j and not text.startswith(str(j+1)+' '):raise ValueError('Pagination')
            if a['company']!='China Mobile Limited' and 'China Mobile Limited' in text:raise ValueError('Master text')
            if any(z in text.lower() for z in ['.csv','.xlsx','source:','evidence_ids','http://','https://']):raise ValueError('Internal text')
            page.get_pixmap(matrix=fitz.Matrix(.55,.55)).save(str(path.with_suffix(''))+f'_{j+1}.png')
        return len(pdf)
