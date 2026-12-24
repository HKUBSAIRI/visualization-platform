"""Artificial companies and amounts for offline contract tests."""
def sample():
    result = {}
    for i, code in enumerate('00008 00762 00728 00981 00941 00788 00700 01310'.split()):
        for year in ([2025] if not i else [2024, 2025]):
            n = 10 + i + year - 2024
            v = dict(electricity=n, water=2*n, s1=n, s2=n, share=0)
            if code == '00700':
                del v['share']
            result[code+str(year)] = dict(
                company=dict(code=code, english=f'Example {i} Limited', industry='Test', source_revision='demo'),
                year=year, values=v, status=dict.fromkeys(v,'available'), sources=dict.fromkeys(v,'REPORTED'))
    return result


def ruleset():
    def series(name, unit, values):
        return dict(name=name, unit=unit, values=values, source='Fixture', boundary='Group', reviewed=True)
    copy = {f: dict(title=f.title()+' use rose', interpretation='Volume rose over the period.',
                    question='Which locations expanded?') for f in ['electricity','water']}
    return {
        '007622025': dict(revision='demo', breaks=['share'], copy=copy,
                          editorial=dict(peers={'direct':['00941']}, series={'traffic':series('Load','kg/TB',[2,1])})),
        '007002025': dict(revision='demo',editorial=dict(series={'greenpct':series('Power share','%',[22,48.5])})),
        '007282025': dict(hold={'s2':'Conflict','renewable':'Unresolved'}),
        '009812025': dict(hold={'electricity':'Unit conflict'}),
        '007882025': dict(sums=[dict(parts=[1,2],total=4,steps=[.1]*3,field='combined')])
    }
