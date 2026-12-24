import unittest
from .disclosure import summarize,CORE

def row(tags):
    tags=dict(zip(CORE,tags))
    return {'values':{k:0 for k,v in tags.items() if v!='missing'},'sources':tags}

class DisclosureTests(unittest.TestCase):
    def test_six(self):
        a=row(['REPORTED']*3+['CALCULATED','INFERRED','missing'])
        b=row(['REPORTED']*6)
        result=summarize({2025:{'a':a,'b':b}},[2025],False,1)[0]['core']
        self.assertEqual((result['total'],result['available'],result['sources']['REPORTED'],result['complete']),(12,11,9,1))
        self.assertEqual(summarize({2025:{'a':a,'b':b}},[2025],False,5),[{'year':2025}])
    def test_panel(self):
        a=row(['REPORTED']*6)
        b=row(['missing']*6)
        d={2023:{'one':a},2024:{'one':b,'two':a},2025:{'one':a,'two':b}}
        t=summarize(d,list(d),True,1)
        self.assertEqual(t[1]['n'],1)
        self.assertEqual(t[1]['items']['water']['changes']['lost'],1)
        self.assertEqual(t[2]['items']['water']['changes']['restored'],1)
        self.assertEqual(t[1]['core']['available'],0)
