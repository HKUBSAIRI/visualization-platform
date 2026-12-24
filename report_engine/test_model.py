from fixtures import sample, ruleset
"""Test the actual OpenAI client against a temporary loopback server, no external model."""
import json,threading,unittest,os
from http.server import BaseHTTPRequestHandler,HTTPServer
from unittest.mock import patch
from batch import ROOT,HERE,read
from research import prepare,analyse
from writer import write

class Integration(unittest.TestCase):
    def test_http_client(self):
        data=sample()
        rules=ruleset()
        a=analyse(data,prepare(data,rules,{}),rules,'00762',2025)
        wanted=rules['007622025']['copy']
        seen=[]
        class Stub(BaseHTTPRequestHandler):
            def do_POST(self):
                seen.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'id':'test','model':'offline','object':'chat.completion','created':0,
                  'choices':[{'index':0,'finish_reason':'stop','message':{'role':'assistant','content':json.dumps(wanted)}}]}).encode())
        with HTTPServer(('127.0.0.1',0),Stub) as srv:
            t=threading.Thread(target=srv.serve_forever,daemon=True);t.start()
            try:
                with patch.dict(os.environ,{'OPENAI_API_KEY':'local-test','ESG_MODEL':'offline',
                     'OPENAI_BASE_URL':f'http://127.0.0.1:{srv.server_port}/v1','NO_PROXY':'127.0.0.1'}):
                    self.assertEqual(write(a,'model','editorial requirements',{}),wanted)
                self.assertNotIn('members',seen[0]['messages'][1]['content'])
                self.assertNotIn('source_revision',seen[0]['messages'][1]['content'])
            finally:srv.shutdown();t.join()
