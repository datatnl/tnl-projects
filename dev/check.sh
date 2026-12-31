#!/usr/bin/env bash
# Runs the built app against the stand-in for Productive and checks sign-in, reads,
# writes and each failure case. Run `npm run build` first, then `bash dev/check.sh`.
# Uses ports 3210 (app) and 4010 (stand-in). Stops only the servers it starts.
set -u
cd "$(dirname "$0")/.."

APP=http://127.0.0.1:3210
MOCK=http://127.0.0.1:4010/api/v2
N="--noproxy 127.0.0.1,localhost"
PW="check-$(head -c 9 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9')"
JAR="$(mktemp)"
FAILS=0
APP_PID=""
MOCK_PID=""

listening() { fuser "$1/tcp" 2>/dev/null | tr -s ' ' '\n' | grep -E '^[0-9]+$' | head -1; }

start_app() { # usage: start_app VAR=value ...
  env "$@" node_modules/.bin/next start -p 3210 >/tmp/tnl-check-app.log 2>&1 &
  for _ in $(seq 1 40); do
    APP_PID="$(listening 3210)"
    [ -n "$APP_PID" ] && return 0
    sleep 0.25
  done
  echo "app did not start"; tail -5 /tmp/tnl-check-app.log; exit 1
}
stop_app() {
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null
  for _ in $(seq 1 40); do [ -z "$(listening 3210)" ] && break; sleep 0.25; done
  APP_PID=""
}
cleanup() { stop_app; [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null; rm -f "$JAR"; }
trap cleanup EXIT

check() { # usage: check "name" "expected" "actual"
  if [ "$2" = "$3" ]; then echo "  pass  $1"; else echo "  FAIL  $1: expected [$2], got [$3]"; FAILS=$((FAILS + 1)); fi
}
code() { curl -s $N -o /dev/null -w '%{http_code}' "$@"; }
field() { python3 -I -c "import json,sys
try:
    d=json.load(sys.stdin)
    for k in sys.argv[1].split('.'): d=d[int(k)] if isinstance(d,list) else d[k]
    print(d)
except Exception as e: print('unreadable')" "$1"; }
login() { curl -s $N -c "$JAR" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' --data-binary "{\"password\":\"$PW\"}" "$APP/api/auth/login"; }
patch() { curl -s $N -b "$JAR" -X PATCH -H 'Content-Type: application/json' -d "$2" "$APP/api/projects/$1"; }

if [ -n "$(listening 3210)" ] || [ -n "$(listening 4010)" ]; then echo "ports 3210 or 4010 are in use"; exit 1; fi
MOCK_PORT=4010 node dev/mock-productive.mjs >/tmp/tnl-check-mock.log 2>&1 &
MOCK_PID=$!
sleep 0.5

echo "Normal running"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=mock APP_PASSWORD="$PW"
check "home page sends a signed-out visitor to sign-in" "307" "$(code "$APP/")"
check "projects are refused without a session" "401" "$(code "$APP/api/projects")"
check "tasks are refused without a session" "401" "$(code "$APP/api/projects/101/tasks")"
check "a change is refused without a session" "401" "$(code -X PATCH -H 'Content-Type: application/json' -d '{"field":"status","value":"514201"}' "$APP/api/projects/101")"
check "a hand-made cookie is refused" "401" "$(code -H 'Cookie: tnl_session=authenticated' "$APP/api/projects")"
check "a cookie with a made-up signature is refused" "401" "$(code -H 'Cookie: tnl_session=99999999999999.deadbeef' "$APP/api/projects")"
check "the wrong password is refused" "401" "$(code -H 'Content-Type: application/json' -d '{"password":"nope"}' "$APP/api/auth/login")"
check "the right password signs in" "200" "$(login)"
check "projects load" "13" "$(curl -s $N -b "$JAR" "$APP/api/projects" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['projects']))")"
check "option lists come from Productive" "True" "$(curl -s $N -b "$JAR" "$APP/api/projects" | field fields.0.liveOptions)"
check "the client name comes from the company" "Harbourline Hotels" "$(curl -s $N -b "$JAR" "$APP/api/projects" | field projects.0.client)"
check "tasks load, earliest due first" "Publish consent mode changes" "$(curl -s $N -b "$JAR" "$APP/api/projects/101/tasks" | field tasks.0.title)"
check "a change is saved" "515569" "$(patch 101 '{"field":"flag","value":"515569"}' | field project.values.flag)"
check "the other fields survive a change" "515573" "$(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/projects/101" | field data.attributes.custom_fields.292050)"
check "a field can be cleared" "None" "$(patch 101 '{"field":"status","value":null}' | field project.values.status)"
check "clearing removes the key in Productive" "unreadable" "$(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/projects/101" | field data.attributes.custom_fields.290673)"
check "a cleared field can be set again" "514202" "$(patch 101 '{"field":"status","value":"514202"}' | field project.values.status)"
check "status and place are saved in one write" "514203" "$(patch 102 '{"changes":{"status":"514203","order":2048}}' | field project.values.status)"
check "the place came back with it" "2048" "$(curl -s $N -b "$JAR" "$APP/api/projects" | python3 -I -c "import json,sys; print([p for p in json.load(sys.stdin)['projects'] if p['id']=='102'][0]['values']['order'])")"
check "the place is stored in Productive as a number" "int" "$(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/projects/102" | python3 -I -c "import json,sys; print(type(json.load(sys.stdin)['data']['attributes']['custom_fields']['434631']).__name__)")"
check "a place that is not a number is refused" "bad_value" "$(patch 102 '{"changes":{"order":"abc"}}' | field error)"
check "one bad field stops the whole change" "bad_value 514203" "$(patch 102 '{"changes":{"status":"514201","order":"abc"}}' | field error) $(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/projects/102" | field data.attributes.custom_fields.290673)"
check "a place can be cleared" "None" "$(patch 102 '{"changes":{"order":null}}' | field project.values.order)"
check "an empty change is refused" "bad_request" "$(patch 102 '{"changes":{}}' | field error)"
check "the place field is not shown in the sidebar" "True" "$(curl -s $N -b "$JAR" "$APP/api/projects" | python3 -I -c "import json,sys; print([f for f in json.load(sys.stdin)['fields'] if f['key']=='order'][0]['hidden'])")"
check "the attention flag can be turned on" "515567" "$(patch 103 '{"changes":{"flag":"515567"}}' | field project.values.flag)"
check "and turned off, which clears it in Productive" "None unreadable" "$(patch 103 '{"changes":{"flag":null}}' | field project.values.flag) $(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/projects/103" | field data.attributes.custom_fields.292049)"
check "a field the app no longer lists cannot be changed" "bad_request" "$(patch 103 '{"field":"funded","value":"515573"}' | field error)"
check "and its value in Productive survives other saves" "515572" "$(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/projects/103" | field data.attributes.custom_fields.292050)"
check "every field the app reads is hidden from the right panel" "True" "$(curl -s $N -b "$JAR" "$APP/api/projects" | python3 -I -c "import json,sys; f=json.load(sys.stdin)['fields']; print(sorted(x['key'] for x in f)==['flag','order','status'] and all(x['hidden'] for x in f))")"
check "an option that is not on the field is refused" "bad_value" "$(patch 101 '{"field":"status","value":"999"}' | field error)"
check "a field that is not in the list is refused" "bad_request" "$(patch 101 '{"field":"name","value":"x"}' | field error)"
check "a project id that is not a number is refused" "400" "$(code -b "$JAR" -X PATCH -H 'Content-Type: application/json' -d '{"field":"status","value":"514201"}' "$APP/api/projects/abc")"
check "a project that does not exist gives 404" "404" "$(code -b "$JAR" -X PATCH -H 'Content-Type: application/json' -d '{"field":"status","value":"514201"}' "$APP/api/projects/999")"
check "sign-in page sends a signed-in visitor home" "307" "$(code -b "$JAR" "$APP/login")"
OLD_JAR="$(mktemp)"; cp "$JAR" "$OLD_JAR"
check "signing out clears the session" "401" "$(curl -s $N -b "$JAR" -c "$JAR" -o /dev/null -X POST "$APP/api/auth/logout"; code -b "$JAR" "$APP/api/projects")"
stop_app

echo "Productive refuses the token"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=bad APP_PASSWORD="$PW"
check "a session made under another token is refused" "401" "$(code -b "$OLD_JAR" "$APP/api/projects")"
login >/dev/null
check "the page is told the token was rejected" "token_rejected" "$(curl -s $N -b "$JAR" "$APP/api/projects" | field error)"
check "and not told it is signed out (no redirect loop)" "502" "$(code -b "$JAR" "$APP/api/projects")"
check "a change says the same" "502" "$(code -b "$JAR" -X PATCH -H 'Content-Type: application/json' -d '{"field":"status","value":"514201"}' "$APP/api/projects/101")"
check "the Finance screen is told the same, not that it is signed out" "502" "$(code -b "$JAR" "$APP/api/finance")"
check "and so is the Deals screen" "502" "$(code -b "$JAR" "$APP/api/deals")"
stop_app

echo "Recently done and the panel docs"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=mock APP_PASSWORD="$PW"
login >/dev/null
check "closed tasks are refused without a session" "401" "$(code "$APP/api/projects/101/done")"
check "docs are refused without a session" "401" "$(code "$APP/api/projects/101/docs")"
DONE_JSON="$(curl -s $N -b "$JAR" "$APP/api/projects/101/done")"
check "closed tasks come newest first" "Send the weekly numbers|Rebuild the purchase tag|Check consent defaults" "$(echo "$DONE_JSON" | python3 -I -c "import json,sys; d=json.load(sys.stdin)['done']; print('|'.join(t['title'] for t in d[:3]))")"
check "the list stops at 12" "12" "$(echo "$DONE_JSON" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['done']))")"
check "a project with no closed tasks gives an empty list" "0" "$(curl -s $N -b "$JAR" "$APP/api/projects/102/done" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['done']))")"
DOCS_JSON="$(curl -s $N -b "$JAR" "$APP/api/projects/101/docs")"
check "both docs are found by title, in the set order" "status:Status log|email:Email summary" "$(echo "$DOCS_JSON" | python3 -I -c "import json,sys; print('|'.join(d['key']+':'+d['title'] for d in json.load(sys.stdin)['docs']))")"
check "the newest doc wins when two share a title, and a child page is ignored" "Newest first. Do not rename this doc." "$(echo "$DOCS_JSON" | python3 -I -c "import json,sys; b=json.load(sys.stdin)['docs'][0]['blocks'][0]; print(''.join(s['text'] for s in b['spans']))")"
check "headings, list items, bold and links come through" "h:2|li:True|https://example.com/plan" "$(echo "$DOCS_JSON" | python3 -I -c "import json,sys; b=json.load(sys.stdin)['docs'][0]['blocks']; li=[x for x in b if x['kind']=='li']; print('h:%s|li:%s|%s' % (b[1].get('level'), li[0]['spans'][0].get('bold'), [s.get('href') for x in li for s in x['spans'] if s.get('href')][0]))")"
check "three list items, a quoted banner, a rule and an unknown block all come through" "3|1|1|True" "$(echo "$DOCS_JSON" | python3 -I -c "import json,sys; b=json.load(sys.stdin)['docs'][0]['blocks']; k=[x['kind'] for x in b]; print('%d|%d|%d|%s' % (k.count('li'), k.count('quote'), k.count('rule'), any('nobody has seen' in s['text'] for x in b for s in x['spans'])))")"
check "a link that is not a web address is dropped" "0" "$(echo "$DOCS_JSON" | python3 -I -c "import json,sys; b=json.load(sys.stdin)['docs'][0]['blocks']; print(sum(1 for x in b for s in x['spans'] if 'javascript' in (s.get('href') or '')))")"
check "a doc body that is not JSON shows as plain paragraphs, and capitals in the title do not matter" "email|2" "$(curl -s $N -b "$JAR" "$APP/api/projects/104/docs" | python3 -I -c "import json,sys; d=json.load(sys.stdin)['docs']; print(d[0]['key']+'|'+str(len(d[0]['blocks'])))")"
check "a project with neither doc gives none" "0" "$(curl -s $N -b "$JAR" "$APP/api/projects/102/docs" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['docs']))")"
check "a bad project id is refused" "400" "$(code -b "$JAR" "$APP/api/projects/abc/docs")"
stop_app

echo "A Productive that refuses the closed-date sort and the doc search"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=plain APP_PASSWORD="$PW"
login >/dev/null
check "closed tasks are still newest first" "Send the weekly numbers|12" "$(curl -s $N -b "$JAR" "$APP/api/projects/101/done" | python3 -I -c "import json,sys; d=json.load(sys.stdin)['done']; print(d[0]['title']+'|'+str(len(d)))")"
check "docs are still found" "status|email" "$(curl -s $N -b "$JAR" "$APP/api/projects/101/docs" | python3 -I -c "import json,sys; print('|'.join(d['key'] for d in json.load(sys.stdin)['docs']))")"
stop_app

echo "A Productive whose doc search finds nothing"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=deaf APP_PASSWORD="$PW"
login >/dev/null
check "docs are found by reading the project's docs instead" "status|email" "$(curl -s $N -b "$JAR" "$APP/api/projects/101/docs" | python3 -I -c "import json,sys; print('|'.join(d['key'] for d in json.load(sys.stdin)['docs']))")"
stop_app

echo "The Finance screen"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=mock APP_PASSWORD="$PW"
check "budgets are refused without a session" "401" "$(code "$APP/api/finance")"
check "the Finance page sends a signed-out visitor to sign-in" "307" "$(code "$APP/finance")"
login >/dev/null
FIN="$(curl -s $N -b "$JAR" "$APP/api/finance")"
fin() { printf '%s' "$FIN" | python3 -I -c "import json,sys
d=json.load(sys.stdin); B={b['id']:b for b in d['budgets']}
print(eval(sys.argv[1]))" "$1"; }
check "the Finance page loads when signed in" "200" "$(code -b "$JAR" "$APP/finance")"
check "every budget loads, open and closed, and the sales deal is dropped" "16" "$(fin "len(d['budgets'])")"
check "a closed budget is there, from the second list" "True" "$(fin "bool(B['9003']['closedAt'])")"
check "the charge type comes from the budget's field" "retainer block fixed" "$(fin "' '.join([B['9001']['type'],B['9006']['type'],B['9008']['type']])")"
check "a budget on an internal project is marked internal, and a client one is not" "True False" "$(fin "str(B['9014']['internal'])+' '+str(B['9015']['internal'])")"
check "a budget with no project is not internal" "False" "$(fin "B['9013']['internal']")"
check "a budget with no charge type says so" "unset" "$(fin "B['9012']['type']")"
check "the price is in dollars" "7500" "$(fin "B['9008']['price']")"
check "the price is the whole budget, not what has been earned so far" "1750" "$(fin "B['9010']['price']")"
check "a budget with no total falls back to its revenue" "2160" "$(fin "B['9005']['price']")"
check "hours come from minutes" "54.5 45" "$(fin "str(B['9008']['hoursWorked'])+' '+str(B['9008']['hoursAgreed'])")"
check "two Xero invoices recorded on one budget are both read" "2 1900" "$(fin "str(len(B['9004']['recorded']))+' '+str(sum(i['amount'] for i in B['9004']['recorded']))")"
check "a recorded amount with a thousands comma is read whole" "2160" "$(fin "B['9005']['recorded'][0]['amount']")"
check "a recorded invoice keeps its number and date" "INV-2001 True" "$(fin "B['9001']['recorded'][0]['number']+' '+str(len(B['9001']['recorded'][0]['date'])==10)")"
check "every invoice in Productive loads, and the credit note is dropped" "10" "$(fin "len(d['invoices'])")"
check "a budget's invoices are the sent Productive ones linked to it" "2026-41 5940 0" "$(fin "B['9001']['invoices'][0]['number']+' '+str(B['9001']['invoiced'])+' '+str(B['9001']['open'])")"
check "a draft linked to a budget counts as open, not as invoiced" "0 2160" "$(fin "str(B['9002']['invoiced'])+' '+str(B['9002']['open'])")"
check "a budget with no Productive invoice falls back to the Xero invoices recorded on it" "INV-1960 9875 0" "$(fin "B['9009']['invoices'][0]['number']+' '+str(B['9009']['invoiced'])+' '+str(B['9009']['open'])")"
check "an invoice knows its budget, and whether it is open" "9002 True False" "$(fin "[i for i in d['invoices'] if i['id']=='7102'][0]['budgetIds'][0]+' '+str([i for i in d['invoices'] if i['id']=='7102'][0]['open'])+' '+str([i for i in d['invoices'] if i['id']=='7101'][0]['open'])")"
check "an invoice with no budget takes its client from its own company" "Northgate Dental 0" "$(fin "[i for i in d['invoices'] if i['id']=='7110'][0]['client']+' '+str(len([i for i in d['invoices'] if i['id']=='7110'][0]['budgetIds']))")"
check "an invoice amount is in dollars" "7500" "$(fin "[i for i in d['invoices'] if i['id']=='7107'][0]['amount']")"
check "a budget with no invoices has none" "0 0" "$(fin "str(len(B['9002']['invoices']))+' '+str(int(B['9002']['invoiced']))")"
check "the client name comes from the company" "Harbourline Hotels" "$(fin "B['9001']['client']")"
check "each budget links to Productive" "True" "$(fin "B['9001']['url'].endswith('/go/deals/9001')")"
check "the screen is told how many months to show" "6" "$(fin "d['months']")"
stop_app

echo "The Deals screen"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=mock APP_PASSWORD="$PW"
check "deals are refused without a session" "401" "$(code "$APP/api/deals")"
check "the Deals page sends a signed-out visitor to sign-in" "307" "$(code "$APP/deals")"
login >/dev/null
DEALS="$(curl -s $N -b "$JAR" "$APP/api/deals")"
dl() { printf '%s' "$DEALS" | python3 -I -c "import json,sys
d=json.load(sys.stdin); D={x['id']:x for x in d['deals']}
print(eval(sys.argv[1]))" "$1"; }
check "the Deals page loads when signed in" "200" "$(code -b "$JAR" "$APP/deals")"
check "every sales deal loads, and the budget in the list is dropped" "10" "$(dl "len(d['deals'])")"
check "a deal knows its stage" "687311 Real and Progressing" "$(dl "D['9203']['stageId']+' '+D['9203']['stageName']")"
check "a deal's value is in dollars" "12000" "$(dl "D['9203']['value']")"
check "last contacted is read as a date" "True" "$(dl "len(D['9203']['lastContacted'])==10")"
check "a deal never contacted has no date" "None" "$(dl "D['9201']['lastContacted']")"
check "a deal's note comes as blocks to draw" "True p" "$(dl "str(len(D['9203']['note'])>=3)+' '+D['9203']['note'][0]['kind']")"
check "a note sent as HTML is turned into plain lines, with no markup left" "True" "$(dl "len(D['9207']['note'])>=2 and not any('<' in s['text'] for b in D['9207']['note'] for s in b['spans'])")"
check "a deal with no note has none" "0" "$(dl "len(D['9201']['note'])")"
check "the next step is read" "Chase the sign-off" "$(dl "D['9203']['nextStep']")"
check "a deal's client comes from its company" "Northgate Dental" "$(dl "D['9203']['client']")"
check "each deal links to Productive" "True" "$(dl "D['9203']['url'].endswith('/go/deals/9203')")"
check "the stages come with the deals, in order" "10 687310 board" "$(dl "str(len(d['stages']))+' '+d['stages'][0]['id']+' '+d['stages'][0]['kind']")"
check "the quiet limit comes with the deals" "14" "$(dl "d['quietDays']")"

echo "Moving a deal to another stage"
move() { curl -s $N -b "$JAR" -X PATCH -H 'Content-Type: application/json' -d "$2" "$APP/api/deals/$1"; }
movecode() { code -b "$JAR" -X PATCH -H 'Content-Type: application/json' -d "$2" "$APP/api/deals/$1"; }
# The stage the stand-in holds for a deal.
held() { curl -s $N -H 'X-Auth-Token: mock' "$MOCK/deals/$1?include=deal_status" | field data.relationships.deal_status.data.id; }
# Like Productive, the stand-in does not name a deal's stage in a plain read or in the answer to a write.
check "a plain read of one deal does not say its stage, as in Productive" "False" "$(curl -s $N -H 'X-Auth-Token: mock' "$MOCK/deals/9201" | field data.relationships.deal_status.meta.included)"
check "a move is refused without a session" "401" "$(code -X PATCH -H 'Content-Type: application/json' -d '{"stage":"687311"}' "$APP/api/deals/9201")"
check "and the deal stays where it was" "687310" "$(held 9201)"
check "a move answers with the new stage" "687311 Real and Progressing" "$(move 9201 '{"stage":"687311"}' | python3 -I -c "import json,sys; d=json.load(sys.stdin)['deal']; print(d['stageId'], d['stageName'])")"
check "and Productive holds it" "687311" "$(held 9201)"
check "the deals list shows the deal in its new stage" "687311" "$(curl -s $N -b "$JAR" "$APP/api/deals" | python3 -I -c "import json,sys; print([x for x in json.load(sys.stdin)['deals'] if x['id']=='9201'][0]['stageId'])")"
check "a prospect can move across to Active Deals" "687310 687310" "$(move 9206 '{"stage":"687310"}' | field deal.stageId) $(held 9206)"
check "a deal can be marked won" "687313 687313" "$(move 9201 '{"stage":"687313"}' | field deal.stageId) $(held 9201)"
check "and reopened by moving it back" "687310 687310" "$(move 9201 '{"stage":"687310"}' | field deal.stageId) $(held 9201)"
check "a move to the stage a deal is already in is accepted" "200" "$(movecode 9201 '{"stage":"687310"}')"
move 9206 '{"stage":"712677"}' >/dev/null
check "a stage the app does not list is refused" "400 712677" "$(movecode 9206 '{"stage":"999999"}') $(held 9206)"
check "a move with no stage is refused" "400" "$(movecode 9206 '{}')"
check "a move that cannot be read is refused" "400" "$(movecode 9206 'not json')"
check "a made-up deal id is refused" "400" "$(movecode abc '{"stage":"687311"}')"
check "a budget is never moved into a sales stage" "400 That is a budget, not a sales deal." "$(movecode 9001 '{"stage":"687311"}') $(move 9001 '{"stage":"687311"}' | field message)"
check "a deal Productive does not have answers 404" "404" "$(movecode 9999 '{"stage":"687311"}')"
REFUSED="$(move 9209 '{"stage":"687314"}')"
check "a move Productive refuses is passed on with its reason" "422 True" "$(movecode 9209 '{"stage":"687314"}') $(printf '%s' "$REFUSED" | python3 -I -c "import json,sys; print('Lost reason' in json.load(sys.stdin)['message'])")"
check "and the deal stays where it was" "712681" "$(held 9209)"
stop_app

echo "A Productive that refuses the newer budget filter"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=plain APP_PASSWORD="$PW"
login >/dev/null
check "budgets still load, by the older filter name" "16" "$(curl -s $N -b "$JAR" "$APP/api/finance" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['budgets']))")"
check "deals still load, by the older filter name" "10" "$(curl -s $N -b "$JAR" "$APP/api/deals" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['deals']))")"
check "a deal still moves when Productive refuses the stage as an attribute" "687311 687311" "$(move 9201 '{"stage":"687311"}' | field deal.stageId) $(held 9201)"
check "a refusal that is not about the request's shape is still passed on" "422 712681" "$(movecode 9209 '{"stage":"687314"}') $(held 9209)"
move 9201 '{"stage":"687310"}' >/dev/null
stop_app

echo "A Productive that refuses the closed-budget filter"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=deaf APP_PASSWORD="$PW"
login >/dev/null
check "the open budgets still load" "11" "$(curl -s $N -b "$JAR" "$APP/api/finance" | python3 -I -c "import json,sys; print(len(json.load(sys.stdin)['budgets']))")"
check "invoices still load when their budget links will not, with no budget" "10 0" "$(curl -s $N -b "$JAR" "$APP/api/finance" | python3 -I -c "import json,sys; d=json.load(sys.stdin); print(len(d['invoices']), sum(len(i['budgetIds']) for i in d['invoices']))")"
check "a deal still moves when Productive ignores the attribute and will only give its stage in the list" "687311 687311" "$(move 9201 '{"stage":"687311"}' | field deal.stageId) $(held 9201)"
check "a move to the stage it is already in is still accepted there" "200 687311" "$(movecode 9201 '{"stage":"687311"}') $(held 9201)"
move 9201 '{"stage":"687310"}' >/dev/null
check "and moves back" "687310" "$(held 9201)"
stop_app

echo "A Productive that sends money in dollars"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=dollars APP_PASSWORD="$PW"
login >/dev/null
check "the price is still read in dollars" "7500" "$(curl -s $N -b "$JAR" "$APP/api/finance" | python3 -I -c "import json,sys; print([b for b in json.load(sys.stdin)['budgets'] if b['id']=='9008'][0]['price'])")"
check "and so is an invoice amount" "7500" "$(curl -s $N -b "$JAR" "$APP/api/finance" | python3 -I -c "import json,sys; print([i for i in json.load(sys.stdin)['invoices'] if i['id']=='7107'][0]['amount'])")"
check "and so is a deal's value" "12000" "$(curl -s $N -b "$JAR" "$APP/api/deals" | python3 -I -c "import json,sys; print([x for x in json.load(sys.stdin)['deals'] if x['id']=='9203'][0]['value'])")"
check "a move Productive takes but does not make is reported as not saved" "502 not_moved 687310" "$(movecode 9201 '{"stage":"687311"}') $(move 9201 '{"stage":"687311"}' | field error) $(held 9201)"
stop_app

echo "No token set"
start_app PRODUCTIVE_API_BASE=$MOCK APP_PASSWORD="$PW"
login >/dev/null
check "the page is told the token is missing" "not_configured" "$(curl -s $N -b "$JAR" "$APP/api/projects" | field error)"
check "with status 503" "503" "$(code -b "$JAR" "$APP/api/projects")"
check "the Finance screen gets 503 too" "503" "$(code -b "$JAR" "$APP/api/finance")"
check "and the Deals screen" "503" "$(code -b "$JAR" "$APP/api/deals")"
stop_app

echo "No password set"
start_app PRODUCTIVE_API_BASE=$MOCK PRODUCTIVE_API_TOKEN=mock
check "sign-in says it is not set up" "not_configured" "$(curl -s $N -H 'Content-Type: application/json' -d '{"password":""}' "$APP/api/auth/login" | field error)"
check "an empty password does not sign in" "503" "$(code -H 'Content-Type: application/json' -d '{"password":""}' "$APP/api/auth/login")"
check "nothing loads without a password set" "401" "$(code -b "$OLD_JAR" "$APP/api/projects")"
stop_app

echo "Productive cannot be reached"
start_app PRODUCTIVE_API_BASE=http://127.0.0.1:4999/api/v2 PRODUCTIVE_API_TOKEN=mock APP_PASSWORD="$PW"
login >/dev/null
check "the page is told Productive is unreachable" "unreachable" "$(curl -s $N -b "$JAR" "$APP/api/projects" | field error)"
check "the Finance screen is told the same" "unreachable" "$(curl -s $N -b "$JAR" "$APP/api/finance" | field error)"
stop_app
rm -f "$OLD_JAR"

echo
if [ "$FAILS" -eq 0 ]; then echo "All checks passed."; else echo "$FAILS check(s) failed."; exit 1; fi
