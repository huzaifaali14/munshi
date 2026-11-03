set -u
B=localhost:4000/api/v1
SECRET=dev-app-secret
PSQL="docker compose exec -T postgres psql -U munshi -d munshi -At"
sign() { printf %s "$1" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //'; }
payload() { # id from text
  printf '{"object":"whatsapp_business_account","entry":[{"changes":[{"field":"messages","value":{"metadata":{"phone_number_id":"1"},"messages":[{"from":"%s","id":"%s","timestamp":"%s","type":"text","text":{"body":"%s"}}]}}]}]}' "$2" "$1" "$(date +%s)" "$3"
}
post() { curl -s -o /dev/null -w "%{http_code}" -X POST $B/webhooks/whatsapp -H 'content-type: application/json' -H "x-hub-signature-256: sha256=$(sign "$1")" -d "$1"; }

echo "verify good: $(curl -s "$B/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=dev-verify-token&hub.challenge=abc123")"
echo "verify bad:  $(curl -s -o /dev/null -w %{http_code} "$B/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=abc123")"
P=$(payload wamid.A 923001112233 hello)
echo "unsigned:    $(curl -s -o /dev/null -w %{http_code} -X POST $B/webhooks/whatsapp -H 'content-type: application/json' -d "$P")"
echo "bad sig:     $(curl -s -o /dev/null -w %{http_code} -X POST $B/webhooks/whatsapp -H 'content-type: application/json' -H 'x-hub-signature-256: sha256=00' -d "$P")"

TOKEN=walink-token; HASH=$(printf %s $TOKEN | shasum -a 256 | cut -d' ' -f1)
$PSQL -q -c "INSERT INTO users(google_sub,email,name) VALUES ('wa-smoke','wa@x.com','WA') ON CONFLICT DO NOTHING; INSERT INTO auth_sessions(user_id,token_hash,expires_at) SELECT id,'$HASH',now()+interval '1 day' FROM users WHERE google_sub='wa-smoke';"
CODE=$(curl -s -X POST -H "Origin: http://localhost:3000" -b munshi_session=$TOKEN $B/whatsapp/link-code | sed 's/.*"code":"\([A-Z0-9]*\)".*/\1/')
echo "code: $CODE"

echo "unknown sender, no code: $(post "$P")"
sleep 1
P2=$(payload wamid.B 923001112233 "link $CODE")
echo "link msg:   $(post "$P2")"; sleep 2
echo "replay link msg: $(post "$P2")"; sleep 1
echo "inbound rows for wamid.B: $($PSQL -c "SELECT count(*) FROM inbound_messages WHERE provider_message_id='wamid.B'")"
echo "account: $($PSQL -c "SELECT status, length(phone_e164_enc), phone_e164_enc::text LIKE '%923001112233%' FROM whatsapp_accounts")"
echo "consent rows: $($PSQL -c "SELECT count(*) FROM user_consents")"
echo "code reuse (other number): $(post "$(payload wamid.C 923009998877 "$CODE")")"; sleep 2
echo "other number linked?: $($PSQL -c "SELECT count(*) FROM whatsapp_accounts WHERE phone_hash = (SELECT wa_hash FROM inbound_messages WHERE provider_message_id='wamid.C')")"
echo "linked user msg: $(post "$(payload wamid.D 923001112233 "spent 500 on lunch")")"; sleep 2
echo "inbound: $($PSQL -c "SELECT provider_message_id||':'||status||':'||coalesce(error,'-')||':'||(user_id IS NOT NULL) FROM inbound_messages ORDER BY received_at, provider_message_id" | tr '\n' ' ')"
echo "outbound: $($PSQL -c "SELECT status||'/'||(recipient_hash IS NOT NULL) FROM outbound_messages" | tr '\n' ' ')"
echo "link-code again (already linked): $(curl -s -o /dev/null -w %{http_code} -X POST -H "Origin: http://localhost:3000" -b munshi_session=$TOKEN $B/whatsapp/link-code)"
echo "status: $(curl -s -b munshi_session=$TOKEN $B/whatsapp/status)"
# delivery status events: out-of-order must not regress
$PSQL -q -c "UPDATE outbound_messages SET provider_message_id='wamid.OUT1', status='sent' WHERE id=(SELECT id FROM outbound_messages ORDER BY id LIMIT 1)"
st() { printf '{"object":"whatsapp_business_account","entry":[{"changes":[{"field":"messages","value":{"statuses":[{"id":"wamid.OUT1","status":"%s"}]}}]}]}' "$1"; }
post "$(st read)" >/dev/null; post "$(st delivered)" >/dev/null
echo "status after read then delivered: $($PSQL -c "SELECT status FROM outbound_messages WHERE provider_message_id='wamid.OUT1'")"
echo "dev simulator: $(curl -s -X POST $B/webhooks/whatsapp/test -H 'content-type: application/json' -d '{"from":"923001112233","text":"hi"}')"
