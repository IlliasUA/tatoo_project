#!/usr/bin/env python3
"""Send one clearly labelled technical mail and Telegram message using existing keys."""

import json
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ENV = Path('/srv/alina-preprod/backend/.env')
TEST_MAILBOX = 'alinastoronina@gmail.com'
OWNER_MAILBOX = 'ilija.airdrop@gmail.com'


def config():
    result = {}
    for line in ENV.read_text().splitlines():
        if '=' not in line or line.lstrip().startswith('#'):
            continue
        key, value = line.split('=', 1)
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
            value = value[1:-1]
        result[key.strip()] = value
    return result


def post(url, payload, headers=None):
    request = Request(url, data=json.dumps(payload).encode(),
                      headers={'Content-Type': 'application/json', **(headers or {})})
    try:
        with urlopen(request, timeout=15) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        content_type = error.headers.get('Content-Type', '')
        body = error.read(4096)
        try:
            return error.code, json.loads(body)
        except (ValueError, OSError):
            return error.code, {'name': 'non_json_response',
                                'message': f'content-type={content_type}; bytes={len(body)}'}
    except (URLError, TimeoutError, ValueError):
        return None, None


def main():
    owner_only = sys.argv[1:] == ['--owner-only']
    if sys.argv[1:] and not owner_only:
        raise SystemExit('Only --owner-only is supported')
    mailbox = OWNER_MAILBOX if owner_only else TEST_MAILBOX
    values = config()
    recipients = [part.strip().lower() for part in values.get('CONTACT_TO', '').split(',')]
    if mailbox not in recipients:
        raise RuntimeError('Expected owner test mailbox is not among configured recipients')
    sender = values.get('CONTACT_FROM', '')
    resend = values.get('RESEND_API_KEY', '')
    telegram = values.get('TELEGRAM_BOT_TOKEN', '')
    chats = [part.strip() for part in values.get('TELEGRAM_CHAT_IDS', '').split(',') if part.strip()]
    if not sender or not resend or (not owner_only and (not telegram or len(chats) != 1)):
        raise RuntimeError('Existing provider configuration is incomplete')

    mail_status, mail_response = post('https://api.resend.com/emails', {
        'from': sender,
        'to': [mailbox],
        'subject': 'Vérification technique du site Alina — aucune demande client',
        'text': 'Test de livraison pour le futur site alina-storonina.fr. '
                'Le domaine public est encore fermé. Aucune action nécessaire.',
    }, {'Authorization': 'Bearer ' + resend,
        'User-Agent': 'curl/8.5.0',
        'Idempotency-Key': 'alina-production-preflight-2026-12-13-owner'
        if owner_only else 'alina-production-preflight-2026-12-13'})
    mail_ok = mail_status in (200, 201) and isinstance(mail_response, dict) and bool(mail_response.get('id'))
    print('Resend test accepted:', mail_ok, '; HTTP:', mail_status, flush=True)
    if not mail_ok:
        if isinstance(mail_response, dict):
            detail = str(mail_response.get('message', ''))[:240]
            detail = re.sub(r'[\w.+-]+@[\w.-]+', '[email]', detail)
            print('Resend error:', str(mail_response.get('name', 'unknown'))[:60], detail)
        raise RuntimeError('Resend test was not accepted; Telegram test was not sent')
    if owner_only:
        return

    telegram_status, telegram_response = post(f'https://api.telegram.org/bot{telegram}/sendMessage', {
        'chat_id': chats[0],
        'text': 'Техническая проверка уведомлений Alina production. '
                'Сайт пока закрыт; это не заявка клиента.',
        'disable_notification': True,
    })
    telegram_ok = telegram_status == 200 and isinstance(telegram_response, dict) \
        and telegram_response.get('ok') is True
    print('Telegram test delivered:', telegram_ok, '; HTTP:', telegram_status)
    if not telegram_ok:
        raise RuntimeError('Telegram test was not delivered')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Delivery check stopped: {error}', file=sys.stderr)
        raise SystemExit(1)
