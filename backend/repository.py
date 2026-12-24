"""Fixed, parameterized SELECTs. No source files or extraction/audit payloads are returned."""
import math
import os
import sys
from contextlib import contextmanager

METRICS = {**{'recycle': ('water_recycled_volume', '循环利用水量', 'm³'), 'reuse': ('water_recycling_rate', '水循环利用率', '%'), 'cod': ('cod_emission', 'COD', 't'), 'nh': ('ammonia_nitrogen_emission', '氨氮', 't'), 'tn': ('total_nitrogen_emission', '总氮', 't'), 'tp': ('total_phosphorus_emission', '总磷', 't')},
    'revenue': ('', '营业收入', '百万原币'),
    'waterI': ('', '取水强度', 'm³/百万原币'),
    'energyI': ('', '能源消耗强度', 'MWh/百万原币'),
    'carbonI': ('', '运营碳排放强度', 'tCO₂e/百万原币'),
    'water': ('water_withdrawal', '总取水量', 'm³'),
    'consumption': ('water_consumption', '总耗水量', 'm³'),
    'discharge': ('water_discharge', '总排水量', 'm³'),
    'energy': ('total_energy_consumption', '总能源消耗量', 'MWh'),
    'electricity': ('total_electricity_consumption', '总电力消耗量', 'MWh'),
    'renewable': ('renewable_energy_consumption', '可再生能源使用量', 'MWh'),
    'share': ('renewable_energy_share', '可再生能源使用比例', '%'),
    's1': ('scope1_ghg_emissions', 'Scope 1 排放', 'tCO₂e'),
    's2': ('scope2_location_based', 'Scope 2 排放', 'tCO₂e'),
    's3': ('scope3_ghg_emissions', 'Scope 3 排放', 'tCO₂e'),
    'pue': ('data_center_pue', '数据中心 PUE', ''),
    'wue': ('data_center_wue_l_per_kwh', '数据中心 WUE', 'L/kWh'),
    'cooling': ('data_center_cooling_method', '已采用数据中心冷却技术', ''),
    'disclosure': ('data_center_disclosure_level', '数据中心披露程度', '0 / 1 / 2'),
    'carbon': ('', '运营碳排放（S1+S2）', 'tCO₂e'),
}
LATEST = '''WITH latest AS (
 SELECT DISTINCT ON (r.company_id,r.report_year) r.report_id,r.company_id,r.report_year
 FROM reports r WHERE r.deleted_at IS NULL AND r.report_year BETWEEN 1900 AND EXTRACT(YEAR FROM CURRENT_DATE)
 ORDER BY r.company_id,r.report_year,r.revision DESC NULLS LAST,r.created_at DESC,r.report_id
) '''


class Repository:
    def __init__(self):
        from pathlib import Path
        self.dsn = Path(os.environ['ESG_PORTAL_DB_DSN_FILE']).read_text().strip()

    @contextmanager
    def connect(self):
        import psycopg
        from psycopg.rows import dict_row
        # Each connection enforces read-only transactions and a statement timeout.
        with psycopg.connect(self.dsn, row_factory=dict_row, connect_timeout=10,
             options='-c default_transaction_read_only=on -c statement_timeout=10000 -c application_name=esg-portal-readonly') as db:
            yield db

    def catalog(self):
        with self.connect() as db:
            rows = db.execute(LATEST+'''SELECT c.hkex_code,c.name,c.name_en,c.sasb_industry,
                array_agg(DISTINCT l.report_year ORDER BY l.report_year) AS years,
                md5(COALESCE(string_agg(concat_ws('|',l.report_id,m.metric_id,m.value_numeric,m.value_display,
                    m.value_type,m.value_source,m.unit,m.data_year,m.deleted_at,m.low_confidence,m.conflict_flag,m.scope_pending),
                    ',' ORDER BY l.report_year,m.metric_id),'')) AS source_revision
                FROM latest l JOIN companies c USING(company_id)
                LEFT JOIN report_metric_results m ON m.report_id=l.report_id
                GROUP BY c.hkex_code,c.name,c.name_en,c.sasb_industry ORDER BY c.hkex_code''').fetchall()
        return [dict(code=r['hkex_code'].split('.')[0].zfill(5), name=r['name'] or r['name_en'],
                english=r['name_en'], industry=r['sasb_industry'], years=r['years'],source_revision=r['source_revision']) for r in rows]

    def values(self, year, fields, codes=None):
        source = {METRICS[k][0] for k in fields if METRICS[k][0]}
        if 'carbon' in fields:
            source.update(('scope1_ghg_emissions', 'scope2_location_based'))
        with self.connect() as db:
            rows = db.execute(LATEST+'''SELECT c.hkex_code,c.sasb_industry,m.metric_id,m.value_numeric,
                m.value_display,m.value_source::text AS value_source,m.unit,m.data_year,
                m.low_confidence,m.conflict_flag,m.scope_pending,m.value_type
                FROM latest l JOIN companies c USING(company_id)
                JOIN report_metric_results m ON m.report_id=l.report_id
                WHERE l.report_year=%s AND m.deleted_at IS NULL AND m.metric_id=ANY(%s)
                AND (%s::text[] IS NULL OR split_part(c.hkex_code,'.',1)=ANY(%s))''',
                (year,list(source),codes,codes)).fetchall()
        out = {}
        inverse = {v[0]:k for k,v in METRICS.items() if v[0]}
        for r in rows:
            code = r['hkex_code'].split('.')[0].zfill(5)
            item = out.setdefault(code, {'code':code, 'industry':r['sasb_industry'], 'values':{}, 'status':{}})
            k = inverse[r['metric_id']]
            # Cross-year figures and unresolved values are not silently promoted to facts.
            valid = r['value_source'] != 'MISSING' and not any((r['low_confidence'],r['conflict_flag'],r['scope_pending'])) and r['data_year'] in (None,year)
            value = r['value_display'] if k == 'cooling' else r['value_numeric']
            if k != 'cooling' and value is not None:
                value = float(value)
                if not math.isfinite(value):
                    value = None
            if k=='cooling' and str(value).strip().upper() in ('','N/A','NA','NONE'):valid=False
            if not valid:
                value = None
            item['values'][k] = value
            source=r['value_type']
            item.setdefault('sources',{})[k]=('missing' if value is None else
                source if source in ('CALCULATED','INFERRED') or
                (source=='REPORTED' and r['value_source']=='EXTRACTED') else 'pending')
            item['status'][k] = 'available' if value is not None else ('unresolved' if r['value_source'] != 'MISSING' else 'missing')
        for item in out.values():
            if 'carbon' in fields:
                a,b = (item['values'].get(k) for k in ('s1','s2'))
                item['values']['carbon'] = a+b if a is not None and b is not None else None
                item['status']['carbon'] = 'available' if item['values']['carbon'] is not None else 'missing'
            item['values'] = {k:item['values'].get(k) for k in fields}
            item['status'] = {k:item['status'].get(k,'missing') for k in fields}
        return out
