from fixtures import sample, ruleset
import unittest,copy
from batch import read,ROOT,HERE
from research import prepare,analyse,INFO
from writer import difference
from editor import candidates,review

class TestEditor(unittest.TestCase):
    def setUp(self):
        self.info=INFO.copy()
        self.r=ruleset()
        self.d=sample()
        self.p=prepare(self.d,self.r,{})
        self.a=analyse(self.d,self.p,self.r,'00762',2025)
        self.e=candidates(self.a,self.r['007622025'],self.p[0])
        self.obj=dict(opening='Network demand rose as energy intensity fell.',
            stories=[dict(key='traffic',related=['electricity'],lens='growth',why='traffic volume',
            title='Energy per terabyte fell',interpretation='Power demand still increased.',
            question='Which sites account for the additional demand?')],
            rejected={x:'Other finding' for x in self.e if x!='traffic'})
    def tearDown(self):
        INFO.clear();INFO.update(self.info)
    def test_exclusion(self):
        self.assertNotIn('share',self.e)
        self.assertNotIn('renewable',self.e)
        self.assertIn('traffic',self.e)
        self.assertTrue(self.a['peers'])
    def test_repeated(self):
        text=review(self.obj,self.a,self.e,[])
        self.assertRaises(ValueError,review,self.obj,self.a,self.e,list(text.values()))
    def test_unsupported(self):
        self.obj['stories'][0]['related']=['invented']
        self.assertRaises(ValueError,review,self.obj,self.a,self.e,[])
    def test_missing_reason(self):
        self.obj['rejected']={}
        self.assertRaises(ValueError,review,self.obj,self.a,self.e,[])
    def test_percentage(self):
        a=analyse(self.d,self.p,self.r,'00700',2025)
        e=candidates(a,self.r['007002025'],self.p[0])
        self.assertEqual(difference('greenpct',e['greenpct']),'26.5 percentage points')
