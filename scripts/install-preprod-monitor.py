#!/usr/bin/env python3
"""Install the disk-only reporter as deploy, preserving unrelated crontab entries."""
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
REMOTE = r'''
import datetime,json,os,pathlib,subprocess,sys
os.umask(0o077)
data=json.load(sys.stdin)
home=pathlib.Path.home()
config=home/'.config/alina-monitor'
code=home/'.local/lib/alina-monitor'
config.mkdir(parents=True,exist_ok=True,mode=0o700)
code.mkdir(parents=True,exist_ok=True,mode=0o700)
config.chmod(0o700)
(config/'config.json').write_text(json.dumps(data['config']))
(config/'config.json').chmod(0o600)
(code/'report.py').write_text(data['code'])
(code/'report.py').chmod(0o700)
old=subprocess.run(['/usr/bin/crontab','-l'],capture_output=True,text=True)
if old.returncode not in (0,1): raise SystemExit('Cannot read crontab')
if old.returncode == 1 and 'no crontab' not in old.stderr.lower(): raise SystemExit('Cannot read crontab')
text=old.stdout
begin='# BEGIN alina-disk-monitor'
end='# END alina-disk-monitor'
if text.count(begin)!=text.count(end) or text.count(begin)>1: raise SystemExit('Unexpected crontab markers')
if begin in text:
    start=text.index(begin); stop=text.index(end)+len(end)
    text=text[:start]+text[stop:]
job=f'*/5 * * * * /usr/bin/python3 {code}/report.py >/dev/null 2>&1'
new=text.rstrip()+'\n'+begin+'\n'+job+'\n'+end+'\n'
backup=config/('crontab.before-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
backup.write_text(old.stdout)
subprocess.run(['/usr/bin/crontab','-'],input=new,text=True,check=True)
print('Disk reporter installed: every five minutes, deploy user, no sudo.')
subprocess.run(['/usr/bin/python3',str(code/'report.py')],check=True)
'''


def main():
    if len(sys.argv) != 1:
        raise ValueError('arguments')
    credentials = json.loads((ROOT / '.env.monitoring').read_text())
    payload = {'config': {'url': credentials['url'] + '/disk', 'token': credentials['reportToken']},
               'code': (ROOT / 'scripts/report-preprod-disk.py').read_text()}
    # The secret travels over SSH stdin, not command arguments or shell history.
    result = subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
                             '-i', str(Path.home() / '.ssh/alina_server'),
                             'deploy@45.155.171.121', 'python3 -c ' + __import__('shlex').quote(REMOTE)],
                            input=json.dumps(payload),text=True,timeout=60)
    if result.returncode:
        raise ValueError('installation')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Monitor installation failed; check SSH and the private configuration.', file=sys.stderr)
        sys.exit(1)
