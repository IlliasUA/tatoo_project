#!/usr/bin/env python3
"""Authenticated monitor status/check/test without placing secrets on the CLI."""
import json
from pathlib import Path
import sys
import urllib.parse
import urllib.request


def main():
    action = sys.argv[1] if len(sys.argv) == 2 else 'status'
    if action not in ('status', 'check', 'test') or len(sys.argv) > 2:
        raise ValueError('action')
    path = Path(__file__).resolve().parent.parent / '.env.monitoring'
    if path.stat().st_mode & 0o077:
        raise ValueError('permissions')
    config = json.loads(path.read_text())
    url = urllib.parse.urlsplit(config['url'])
    if (url.scheme != 'https' or url.username or url.password or url.query or url.fragment
            or not url.hostname or not url.hostname.endswith('.workers.dev') or url.path not in ('', '/')):
        raise ValueError('url')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    request = urllib.request.Request(config['url'].rstrip('/') + '/' + action,
                                     method='GET' if action == 'status' else 'POST',
                                     headers={'Authorization': 'Bearer ' + config['adminToken'], 'User-Agent': 'Alina-Monitor-Admin/1.0'})
    with urllib.request.build_opener(NoRedirect).open(request, timeout=40) as response:
        print(json.dumps(json.load(response), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Monitor command failed; check access and private configuration.', file=sys.stderr)
        sys.exit(1)
