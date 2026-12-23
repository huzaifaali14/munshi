#!/bin/bash
S=$HOME/Projects/munshi/.claude/handoff-tools; . $S/env.sh; cd ~/Projects/munshi
for n in "$@"; do
  f=scripts/smoke/$n.py
  # Suites query the database named "munshi"; here that is the throwaway container's, never the dev one.
  pkill -f "node apps/api/dist/main.js"; sleep 1
  docker compose exec -T postgres psql -U munshi -d postgres -qc "DROP DATABASE IF EXISTS munshi WITH (FORCE)" >/dev/null
  docker compose exec -T redis redis-cli flushall >/dev/null
  m=mock; grep -q 4011 $f && m=fake; w=; grep -q 4010 $f || w=nowa
  $S/api.sh munshi $m $w >/dev/null || { echo "$n: API failed"; continue; }
  DATABASE_URL=$TEST_BASE/munshi python3 $f > $S/s-$n.txt 2>&1
  echo "$n: exit $? pass $(grep -c ^PASS $S/s-$n.txt) fail $(grep -c ^FAIL $S/s-$n.txt)"; grep -h "^FAIL\|Error" $S/s-$n.txt | cut -c1-400
done
