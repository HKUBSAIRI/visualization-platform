from fixtures import sample, ruleset
import unittest,json
from unittest.mock import patch
from research import *
from writer import write,validate
from batch import HERE,read,ROOT

class EngineTests(unittest.TestCase):
    def setUp(self):
        self.data=sample()
        self.rules=ruleset()
        self.prep=prepare(self.data,self.rules,{})
    def one(self,k):
        return analyse(self.data,self.prep,self.rules,k,2025)
    def test_calc(self):
        self.assertIsNone(growth(0,15))
        self.assertAlmostEqual(coverage([62930,65280],[3537,5520],True),84.38,2)
        self.assertIsNone(coverage([12,12],[3,4],True))
        self.assertIsNone(coverage([10,12],[3,4],False))
        self.assertAlmostEqual((74086.05-37477.90)*.01,366.0815)
        self.assertAlmostEqual(48.5-21.4,27.1)
    def test_sum(self):
        self.assertFalse(reconcile([46709.7,2768919.7],2811527.7,[.1]*3))
        self.assertTrue(reconcile([2.1,3.2],5.4,[.1]*3))
        self.assertIn('combined',self.one('00788')['issues'])
    def test_quarantine(self):
        self.assertNotIn('electricity',self.one('00981')['values'])
        self.assertNotIn('share',self.one('00728')['values'])
        self.assertNotIn('007282025',self.one('00762')['benchmark']['s2']['members'])
        self.assertNotIn('share',self.one('00762')['changes'])
        self.assertNotIn('s2',self.one('00941')['changes'])
        self.assertFalse(self.one('00700')['annual_review_verified'])
    def test_zero(self):
        self.assertEqual(self.prep[0]['013102025']['share'],0)
        self.assertNotIn('share',self.one('00700')['values'])
    def test_model(self):
        a=self.one('00762')
        text=self.rules['007622025']['copy']
        with patch('writer.request',return_value=text):
            self.assertEqual(write(a,'model','',{}),text)
        text['water']['title']='A 46% reduction'
        self.assertRaises(ValueError,validate,text,a)
        self.assertRaises(ValueError,validate,{},a)
    def test_evidence(self):
        ev={('007622025',INFO['water'][2]):dict(value=99,blocked=False,data_year=2025)}
        self.assertNotIn('water',prepare(self.data,self.rules,ev)[0]['007622025'])
    def test_version(self):
        self.rules['007622025']['revision']='old'
        self.assertRaises(ValueError,self.one,'00762')
    def test_no_history(self):
        self.assertEqual(self.one('00008')['topics'],[])
    def test_minimum(self):
        self.assertRaises(ValueError,analyse,self.data,self.prep,self.rules,'00762',2025,50)
if __name__=='__main__':unittest.main()
