"""Makes the meeting that look.mjs opens, and prints a guest link. Test server only."""
import datetime, json, re, sys, urllib.error, urllib.request
HOST = 'http://127.0.0.1:18080'
pw = re.search(r'SchachDemo![0-9]+', open('README.md', encoding='utf8').read())[0]
def api(path, body=None, token=''):
    head = {'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + token} if token else {})}
    try: return json.load(urllib.request.urlopen(urllib.request.Request(HOST + '/api' + path, json.dumps(body).encode() if body is not None else None, head), timeout=20))
    except urllib.error.HTTPError as e: sys.exit(f'{path}: {e.code} {e.read()[:300]}')
t = api('/auth/mobile-login', dict(email=(sys.argv[1:] or ['ceo'])[0] + '@schach.demo', password=pw, code='', recoveryCode=''))['token']
C = '/companies/c-schach'
people = ['u-kabir', 'u-finance', 'u-member']
room = api(C + '/conversations', dict(kind='group', title='Crane look', public=False, participantIds=people), t)['id']
soon = datetime.datetime.now() + datetime.timedelta(minutes=2)
stamp = soon.strftime('%Y-%m-%dT%H:%M')
m = api(C + '/meetings', dict(conversationId=room, kind='one_time', title='Look at the crane', description='Bring the plan of level 9.', timeZone='Asia/Kolkata', localStart=stamp, durationMinutes=240, reminderMinutes=10, inviteeIds=people, retryKey='look-' + stamp), t)
m = m.get('meeting', m)
o = m['occurrences'][0]['id']
link = api(f"{C}/meetings/{m['id']}/guest-links", dict(occurrenceId=o, maxUses=10), t) if '--guest' in sys.argv else {}
found = re.search(r'https?://[^"]+', json.dumps(link))
print(found[0] if found else 'made')
