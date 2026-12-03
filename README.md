# TalentFlow

AI candidate-screening demo: n8n workflows + PostgreSQL (pgvector) + an LLM,
with recruiter feedback on AI scores. **All data is synthetic. No real people's data.**

## Architecture

    Internet ──► ufw (22, 80, 443) ──► Caddy (only container with published ports)
                                        ├─ n8n.178-128-247-104.sslip.io        ──► n8n:5678
                                        └─ talentflow.178-128-247-104.sslip.io ──► web/ (static)
                                                       n8n ──► postgres:5432 (internal only)

## Setup (fresh Ubuntu 24.04 server)

1. Harden the server: SSH keys only, ufw allowing 22/80/443, 2 GB swap.
2. Install Docker Engine + Compose plugin from Docker's official apt repository.
3. On your Mac: `cp .env.example .env` and fill it in (secrets: `openssl rand -hex 32`).
4. Copy to the server: `rsync -av --exclude .git --exclude backups/ ./ root@<server>:/opt/talentflow/`
5. On the server: `cd /opt/talentflow && chmod 600 .env && docker compose pull && docker compose up -d`
6. Open n8n, create the owner account, and enable two-factor authentication.

## Decisions

- **SSH keys only.** Password login is off; root may log in with a key only.
- **Only Caddy publishes ports.** Docker's port rules bypass ufw, so Postgres and n8n
  publish nothing and are reachable only inside Docker's network.
- **First-owner race.** A fresh n8n lets the first visitor create the owner account,
  and new HTTPS names appear in public Certificate Transparency logs within minutes.
  On first deploy, n8n was limited to one IP until the owner account and 2FA existed;
  after that the lock was removed, so n8n is reachable for demos and webhooks and is
  protected by its login and 2FA.
- **Pinned n8n version (3.4.3).** n8n migrates its database on upgrade; upgrades are
  deliberate and done after a backup. Caddy and Postgres are pinned to a major version.
- **Secrets in `.env`.** Never committed, permissions 600 on the server.
  `N8N_ENCRYPTION_KEY` is also kept in a password manager.
- **Two databases in one Postgres.** `n8n` for n8n's own data, `talentflow` for app data.
- **sslip.io instead of a domain.** Free hostnames that map to the server IP,
  enough for automatic HTTPS in a demo.
