"""Exercise the gateway with no backend: only an isolated nginx and temporary flag."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
IMAGE = 'nginx@sha256:785835ea65db4bba6f021acc0f3be91b0fef76a53fe41f8588c6698d2aed0606'

class MaintenanceGateway(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state = Path(tempfile.mkdtemp(prefix='alina-maintenance-nginx-'))
        cls.state.chmod(0o755)
        cls.name = 'alina-maintenance-test-' + uuid.uuid4().hex[:8]
        subprocess.run(['docker', 'run', '--rm', '-d', '--name', cls.name, '-p', '127.0.0.1::80',
                        '-v', str(ROOT/'preview/nginx-default.conf')+':/etc/nginx/conf.d/default.conf:ro',
                        '-v', str(ROOT/'public')+':/usr/share/nginx/html:ro',
                        '-v', str(cls.state)+':/var/lib/alina-site-state:ro', IMAGE], check=True, stdout=subprocess.DEVNULL)
        port = subprocess.check_output(['docker','port',cls.name,'80/tcp'],text=True).strip().rsplit(':',1)[1]
        cls.base = 'http://127.0.0.1:' + port
        for _ in range(60):
            try:
                if cls.request('/api/site/status')[0] == 200: return
            except OSError: pass
            time.sleep(.1)
        raise RuntimeError('Test nginx did not start')
    @classmethod
    def tearDownClass(cls):
        subprocess.run(['docker','rm','-f',cls.name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        shutil.rmtree(cls.state)
    def tearDown(self):
        (self.state/'maintenance.flag').unlink(missing_ok=True)
        self.wait_state(False)
    @classmethod
    def request(cls,path,method='GET'):
        req=urllib.request.Request(cls.base+path,data=b'{}' if method=='POST' else None,method=method)
        try: response=urllib.request.urlopen(req,timeout=10)
        except urllib.error.HTTPError as error: response=error
        with response: return response.status,response.headers,response.read()
    def close(self):
        (self.state/'maintenance.flag').write_text('enabled\n')
        self.wait_state(True)
    def wait_state(self,enabled):
        # Docker Desktop bind mounts can propagate host writes asynchronously.
        for _ in range(60):
            if json.loads(self.request('/api/site/status')[2])['maintenance'] == enabled:return
            time.sleep(.1)
        self.fail('Flag update did not reach nginx')
    def test_public_pages_and_mutations_close_without_backend_but_admin_assets_stay_accessible(self):
        self.assertEqual(self.request('/')[0],200)
        self.close()
        for path,method in [('/','GET'),('/formation.html','GET'),('/portfolio.html','GET'),('/api/gallery','GET'),('/api/contact','POST'),('/api/hero','GET')]:
            status,headers,body=self.request(path,method)
            self.assertEqual(status,503,path)
            self.assertIn(b'temporairement',body)
            self.assertEqual(headers['Retry-After'],'300')
            self.assertEqual(headers['Cache-Control'],'no-store')
            self.assertEqual(headers['X-Content-Type-Options'],'nosniff')
            self.assertIn("frame-ancestors 'none'",headers['Content-Security-Policy'])
        for path in ['/admin/','/admin/maintenance.js','/css/admin-workspace.css','/js/admin-workspace.js','/js/site-maintenance.js','/images/hero-photo-artist.webp']:
            self.assertEqual(self.request(path)[0],200,path)
        status,headers,body=self.request('/api/site/status')
        self.assertEqual(status,200);self.assertEqual(json.loads(body),{'maintenance':True})
        self.assertEqual(headers['Cache-Control'],'no-store')
        self.assertEqual(self.request('/maintenance.html')[0],404)
    def test_flag_survives_nginx_restart_and_reopening_restores_pages(self):
        self.close()
        subprocess.run(['docker','restart',self.name],check=True,stdout=subprocess.DEVNULL)
        port = subprocess.check_output(['docker','port',self.name,'80/tcp'],text=True).strip().rsplit(':',1)[1]
        type(self).base = 'http://127.0.0.1:' + port
        for _ in range(60):
            try:
                if self.request('/')[0]==503: break
            except OSError: pass
            time.sleep(.1)
        self.assertEqual(self.request('/')[0],503)
        (self.state/'maintenance.flag').unlink()
        self.wait_state(False)
        self.assertEqual(self.request('/')[0],200)
        self.assertEqual(json.loads(self.request('/api/site/status')[2]),{'maintenance':False})

if __name__=='__main__':unittest.main()
