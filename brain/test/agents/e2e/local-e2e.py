"""
End-to-end proof of the agents + connectors modules against a local Brain (real core, harness, tools; real models).

    cd brain && npx wrangler dev --port 8790          # .dev.vars: OPENROUTER_API_KEY, OWNER_TOKEN, SECRETS_KEY, PUBLIC_URL
    python3 test/agents/e2e/local-e2e.py [setup|cockpit|research|council|task|schedule|approval|usage|all]

Switches the local Brain to cheap models first. Reads OWNER_TOKEN from brain/.dev.vars, the GitHub token from the gh CLI
and the Vercel token from the Vercel CLI (local only). Prints trimmed real outputs; never prints secrets.
Costs roughly $0.30 for "all" (web search dominates). Never run against the deployed Brain.
"""
import json, os, subprocess, sys, time, urllib.request

BASE = os.environ.get('BRAIN_URL', 'http://127.0.0.1:8790')
if not BASE.startswith('http://127.0.0.1') and not BASE.startswith('http://localhost'):
    sys.exit('local-e2e only talks to a local Brain')
_vars = os.path.join(os.path.dirname(__file__), '..', '..', '..', '.dev.vars')
TOKEN = next(l.split('=', 1)[1].strip() for l in open(_vars) if l.startswith('OWNER_TOKEN='))
STEP = sys.argv[1] if len(sys.argv) > 1 else 'all'


def req(method, path, body=None, timeout=120):
    data = None if body is None else json.dumps(body).encode()
    r = urllib.request.Request(BASE + path, data=data, method=method, headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as res:
            raw = res.read().decode()
            return res.status, (json.loads(raw) if raw and raw[0] in '{[' else raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        return e.code, (json.loads(raw) if raw and raw[0] in '{[' else raw)


def sse(method, path, body=None, on_event=None, timeout=600):
    data = None if body is None else json.dumps(body).encode()
    r = urllib.request.Request(BASE + path, data=data, method=method, headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json', 'Accept': 'text/event-stream'})
    events = []
    with urllib.request.urlopen(r, timeout=timeout) as res:
        buf = ''
        for raw in res:
            line = raw.decode()
            if line.startswith('data:'):
                buf += line[5:].strip()
            elif line.strip() == '' and buf:
                ev = json.loads(buf)
                buf = ''
                events.append(ev)
                if on_event:
                    on_event(ev)
                if ev.get('type') in ('done', 'error'):
                    break
    return events


def summarize(events):
    steps = {}
    text = ''
    for e in events:
        if e['type'] == 'step':
            steps[e['step']['id']] = e['step']
        elif e['type'] == 'text':
            text += e['delta']
        elif e['type'] == 'replace':
            text = e['text']
    done = next((e for e in events if e['type'] == 'done'), None)
    err = next((e for e in events if e['type'] == 'error'), None)
    route = next((e for e in events if e['type'] == 'route'), None)
    final = done['message']['text'] if done else text
    usage = done['message'].get('usage') if done else None
    return {'route': route, 'steps': [f"{s['kind']}/{s.get('name','')} [{s['status']}] {s['title'][:90]}" + (f" ({s.get('model')})" if s.get('model') else '') for s in steps.values()], 'text': final, 'usage': usage, 'error': err}


def show(title, obj):
    print(f"\n===== {title} =====")
    print(obj if isinstance(obj, str) else json.dumps(obj, indent=2, ensure_ascii=False)[:6000])


CHEAP = {
    'routing': {
        'chat': 'anthropic/claude-haiku-5.5', 'quick': 'anthropic/claude-haiku-5.5', 'coding': 'anthropic/claude-haiku-5.5',
        'research': 'google/gemini-2.5-flash-lite', 'writing': 'anthropic/claude-haiku-5.5', 'analysis': 'anthropic/claude-haiku-5.5',
        'vision': 'google/gemini-2.5-flash-lite', 'image': 'google/gemini-2.5-flash-image', 'math': 'anthropic/claude-haiku-5.5',
        'planning': 'google/gemini-2.5-flash-lite',
    },
    'helperModel': 'google/gemini-2.5-flash-lite',
    'criticModel': 'openai/gpt-5-mini',
    'budget': {'dailyUsd': 2, 'monthlyUsd': 20, 'perTaskUsd': 0.5},
}

if STEP in ('all', 'setup'):
    s, body = req('PATCH', '/v1/settings', CHEAP)
    show('PATCH /v1/settings (cheap models for the proof)', {'status': s, 'routing.chat': body.get('routing', {}).get('chat') if isinstance(body, dict) else body})
    s, body = req('GET', '/v1/assistants')
    show('GET /v1/assistants', {'status': s, 'names': [a['name'] for a in body['assistants']]})
    gh = subprocess.check_output(['gh', 'auth', 'token']).decode().strip()
    vt = json.load(open(os.path.expanduser('~/Library/Application Support/com.vercel.cli/auth.json')))['token']
    s1, c1 = req('PUT', '/v1/connectors/github', {'token': gh})
    s2, c2 = req('PUT', '/v1/connectors/vercel', {'token': vt})
    show('PUT /v1/connectors/github + vercel', [{'status': s1, 'account': c1.get('account'), 'state': c1.get('status')}, {'status': s2, 'account': c2.get('account'), 'state': c2.get('status')}])
    s, body = req('GET', '/v1/connectors')
    show('GET /v1/connectors', [(c['id'], c['status'], c.get('account'), len(c['tools'])) for c in body['connectors']])

if STEP in ('all', 'cockpit'):
    t0 = time.time()
    ev = sse('POST', '/v1/chat', {'text': "What's broken across my GitHub repos and Vercel projects right now, and what's waiting on me? Be brief."})
    show(f'CHAT with connector tools ({int(time.time()-t0)}s)', summarize(ev))

if STEP in ('all', 'research'):
    t0 = time.time()
    ev = sse('POST', '/v1/chat', {'text': 'Do a deep research report with sources: what are the current (2026) monthly prices of ACT Fibernet vs Airtel Xstream Fiber 300 Mbps plans in Hyderabad, and which is better value?', 'options': {'effort': 'deep'}})
    show(f'CHAT research turn ({int(time.time()-t0)}s)', summarize(ev))

if STEP in ('all', 'council'):
    t0 = time.time()
    ev = sse('POST', '/v1/chat', {'text': 'In under 100 words: should a solo developer in India host a side project on Cloudflare Workers or Vercel?', 'options': {'council': ['google/gemini-2.5-flash-lite', 'deepseek/deepseek-v4-flash', 'openai/gpt-5-mini']}})
    show(f'CHAT council turn ({int(time.time()-t0)}s)', summarize(ev))

if STEP in ('all', 'task'):
    s, task = req('POST', '/v1/tasks', {'kind': 'research', 'prompt': 'What is the current price of the Raspberry Pi 5 8GB in India (INR) at official resellers?', 'depth': 'quick'})
    show('POST /v1/tasks', {'status': s, 'id': task.get('id'), 'state': task.get('status'), 'title': task.get('title')})
    t0 = time.time()
    ev = sse('GET', f"/v1/tasks/{task['id']}/events")
    show(f'GET /v1/tasks/:id/events ({int(time.time()-t0)}s, {len(ev)} events)', summarize(ev))
    s, one = req('GET', f"/v1/tasks/{task['id']}")
    t = one['task']
    show('GET /v1/tasks/:id', {'status': t['status'], 'costUsd': t['costUsd'], 'steps': len(t['steps']), 'citations': len(t.get('citations') or []), 'result': (t.get('result') or '')[:600]})

if STEP in ('all', 'schedule'):
    s, sch = req('POST', '/v1/schedules', {'kind': 'prompt', 'cron': '* * * * *', 'title': 'E2E minute check', 'prompt': 'Reply with one short line: the current time in IST (use get_time if available).', 'notify': False})
    show('POST /v1/schedules (every minute)', {'status': s, 'id': sch.get('id'), 'nextRunAt': sch.get('nextRunAt'), 'nextRunIn': round((sch.get('nextRunAt', 0) / 1000) - time.time())})
    deadline = time.time() + 150
    fired = None
    while time.time() < deadline:
        time.sleep(10)
        _, tl = req('GET', '/v1/tasks?status=done,error,running')
        mine = [x for x in tl['tasks'] if x.get('scheduleId') == sch['id']]
        if mine and mine[0]['status'] in ('done', 'error'):
            fired = mine[0]
            break
    _, after = req('GET', f"/v1/schedules/{sch['id']}")
    show('schedule fired by the DO alarm', {'task': fired and {'status': fired['status'], 'kind': fired['kind'], 'result': (fired.get('result') or fired.get('error') or '')[:300]}, 'lastRunAt': after.get('lastRunAt'), 'nextRunAt': after.get('nextRunAt'), 'lastResult': (after.get('lastResult') or '')[:200]})
    s, _ = req('DELETE', f"/v1/schedules/{sch['id']}")
    show('DELETE schedule', s)

if STEP in ('all', 'approval'):
    decided = []

    def on_event(ev):
        if ev['type'] == 'approval' and ev['approval']['status'] == 'pending':
            a = ev['approval']
            body = {'decision': 'approve', 'edits': {'title': 'PR review hour (approved with edit)'}} if a['tool'] == 'create_schedule' else {'decision': 'reject'}
            s, res = req('POST', f"/v1/approvals/{a['id']}", body)
            decided.append({'tool': a['tool'], 'risk': a['risk'], 'title': a['title'], 'editable': a.get('editable'), 'preview': a['preview'][:400], 'decision': body['decision'], 'status': s, 'after': res.get('status') if isinstance(res, dict) else res})

    ev = sse('POST', '/v1/chat', {'text': 'Set up a weekly schedule: every Monday at 09:00 remind me to review open pull requests (kind prompt, cron "0 9 * * 1"). Use the create_schedule tool now.'}, on_event)
    show('CHAT approval round-trip (approve with edit)', {'decisions': decided, 'turn': summarize(ev)})
    _, sl = req('GET', '/v1/schedules')
    made = [x for x in sl['schedules'] if x['cron'] == '0 9 * * 1']
    show('schedule created after approval', [{'title': x['title'], 'cron': x['cron'], 'nextRunAt': x.get('nextRunAt')} for x in made])
    for x in made:
        req('DELETE', f"/v1/schedules/{x['id']}")
    decided.clear()
    ev = sse('POST', '/v1/chat', {'text': 'Open a GitHub issue in kaushikmaddula/pocketmind titled "E2E approval test" with body "testing approvals". Use github_create_issue now.'}, on_event)
    show('CHAT approval round-trip (reject)', {'decisions': decided, 'turn': summarize(ev)})
    out = subprocess.check_output(['gh', 'issue', 'list', '-R', 'kaushikmaddula/pocketmind', '--search', 'E2E approval test', '--state', 'all', '--json', 'number,title']).decode()
    show('gh issue list (must be empty after reject)', out.strip())

if STEP in ('all', 'usage'):
    s, u = req('GET', '/v1/usage?days=1')
    show('GET /v1/usage', {'todayUsd': u.get('todayUsd'), 'byFeature': u.get('byFeature', [])[:12]})
