#!/usr/bin/env python3
"""Read-only provider checks; never print credentials or send messages."""

import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ENV = Path('/srv/alina-preprod/backend/.env')


def values():
    result = {}
    for line in ENV.read_text().splitlines():
        if not line or line.lstrip().startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
            value = value[1:-1]
        result[key.strip()] = value
    return result


def request_json(url, *, headers=None, data=None):
    request = Request(url, headers=headers or {}, data=data)
    try:
        with urlopen(request, timeout=12) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, None
    except (URLError, TimeoutError, ValueError):
        return None, None


def main():
    if os.geteuid() != 0:
        raise SystemExit('Run with sudo in the server terminal')
    config = values()
    site_key = config.get('TURNSTILE_SITE_KEY', '')
    turnstile_secret = config.get('TURNSTILE_SECRET_KEY', '')
    sender = config.get('CONTACT_FROM', '')
    sender_match = re.search(r'@([A-Za-z0-9.-]+)', sender)
    sender_domain = sender_match.group(1).lower() if sender_match else None
    recipients = [part.strip() for part in config.get('CONTACT_TO', '').split(',') if part.strip()]
    telegram_chats = [part.strip() for part in config.get('TELEGRAM_CHAT_IDS', '').split(',') if part.strip()]
    print('Configured key presence (no key values shown):')
    for key in ('TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'RESEND_API_KEY',
                'TELEGRAM_BOT_TOKEN', 'PUSH_VAPID_PUBLIC_KEY', 'PUSH_VAPID_PRIVATE_KEY'):
        print(f'  {key}: {bool(config.get(key))}')
    print('Turnstile public site key suffix:', site_key[-6:] if site_key else 'missing')
    print('Sender domain:', sender_domain or 'missing', '; recipient count:', len(recipients))

    if turnstile_secret:
        payload = json.dumps({'secret': turnstile_secret, 'response': 'invalid-production-preflight'}).encode()
        status, response = request_json('https://challenges.cloudflare.com/turnstile/v0/siteverify',
                                        headers={'Content-Type': 'application/json'}, data=payload)
        errors = response.get('error-codes', []) if isinstance(response, dict) else []
        accepted = status == 200 and isinstance(response, dict) and response.get('success') is False \
            and 'invalid-input-secret' not in errors and 'missing-input-secret' not in errors
        print('Turnstile secret accepted by siteverify:', accepted, '; HTTP:', status)
    else:
        print('Turnstile secret accepted by siteverify: False')

    resend_key = config.get('RESEND_API_KEY', '')
    if resend_key and sender_domain:
        status, response = request_json('https://api.resend.com/domains',
                                        headers={'Authorization': 'Bearer ' + resend_key,
                                                 'User-Agent': 'curl/8.5.0'})
        domains = response.get('data', []) if isinstance(response, dict) else []
        verified = any(item.get('name', '').lower() == sender_domain and
                       item.get('status') == 'verified' for item in domains if isinstance(item, dict))
        print('Resend sender domain verified:', verified, '; HTTP:', status)
    else:
        print('Resend sender domain verified: False')

    token = config.get('TELEGRAM_BOT_TOKEN', '')
    if token:
        status, response = request_json(f'https://api.telegram.org/bot{token}/getMe')
        bot_valid = status == 200 and isinstance(response, dict) and response.get('ok') is True
        reachable = 0
        if bot_valid:
            for chat in telegram_chats:
                chat_status, chat_response = request_json(
                    f'https://api.telegram.org/bot{token}/getChat?chat_id={chat}')
                reachable += int(chat_status == 200 and isinstance(chat_response, dict) and
                                 chat_response.get('ok') is True)
        print('Telegram bot valid:', bot_valid, '; chats reachable:',
              f'{reachable}/{len(telegram_chats)}')
    else:
        print('Telegram bot valid: False')
    print('This preflight does not send email or Telegram messages.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Provider preflight failed: {type(error).__name__}', file=sys.stderr)
        raise SystemExit(1)
