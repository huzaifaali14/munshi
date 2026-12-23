#!/bin/bash
cd ~/Projects/munshi
unset COMPOSE_FILE
for i in 1 2 3 4; do
  docker pull -q --platform linux/amd64 node:22-slim; docker pull -q --platform linux/amd64 python:3.12-slim
  DEPLOY_SSH=ubuntu@80.225.252.2 SSH_KEY="$HOME/Documents/oracle-ssh-2/ssh-key-2026-10-29.key" DOMAIN=80-225-252-2.sslip.io ./deploy/k8s/deploy.sh && { echo DEPLOYED; exit 0; }
  echo "attempt $i failed"; sleep 20
done
exit 1
