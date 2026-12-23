#!/bin/bash
# api.sh DB live|fake|mock : creates/migrates DB and starts the API on it (port 4000).
S=$HOME/Projects/munshi/.claude/handoff-tools
. $S/env.sh
cd ~/Projects/munshi || exit 1
D=$1; MODE=$2
export DATABASE_URL=$TEST_BASE/$D
docker compose exec -T postgres psql -U munshi -d postgres -qc "CREATE DATABASE $D OWNER munshi" >/dev/null 2>&1
pnpm --silent db:migrate >/dev/null 2>&1 || { echo "migrate failed"; exit 1; }
pkill -f "node apps/api/dist/main.js"; sleep 1
export PORT=4000 THROTTLE_LIMIT=5000 WHATSAPP_APP_SECRET=dev-app-secret
export FX_RATES_URL=http://localhost:4012/rates
if [ "$3" != "nowa" ]; then export GRAPH_API_BASE=http://localhost:4010 WHATSAPP_ACCESS_TOKEN=test WHATSAPP_PHONE_NUMBER_ID=1; else export WHATSAPP_ACCESS_TOKEN= WHATSAPP_PHONE_NUMBER_ID=; fi
case $MODE in
  live) export READER_URL=http://localhost:4020 DEBUG_AGENT_ARGS=1;;
  fake) export AI_PROVIDER=openai OPENAI_API_KEY=test OPENAI_BASE_URL=http://localhost:4011/v1;;
  mock) export AI_PROVIDER=mock;;
esac
nohup node apps/api/dist/main.js > $S/api-$D.log 2>&1 &
disown
for i in $(seq 40); do curl -s -m 2 localhost:4000/health >/dev/null && { echo "api up on $D"; exit 0; }; sleep 1; done
echo "api did not start"; tail -5 $S/api-$D.log; exit 1
