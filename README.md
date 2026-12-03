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

## Backups

- Nightly at 03:00 server time (UTC), `scripts/backup.sh` runs `pg_dumpall` inside the
  postgres container: every database (`n8n`, `talentflow`) and every role, in one
  gzip file in `/opt/talentflow/backups/`.
- Each file is checked with `gzip -t` before it gets its final name, so a failed run
  never leaves a half-written backup. Files are readable by root only (they contain
  password hashes). Backups older than 7 days are deleted.
- Schedule: `scripts/talentflow-backup.cron`, installed as `/etc/cron.d/talentflow-backup`.
  Log: `/var/log/talentflow-backup.log`.
- Off-server copy, to your Mac:

      scp "root@178.128.247.104:$(ssh root@178.128.247.104 'ls -t /opt/talentflow/backups/talentflow_*.sql.gz | head -1')" ~/talentflow/backups/

- Production next step: DigitalOcean Backups (weekly snapshots of the whole server) or
  uploading each nightly file to object storage (DigitalOcean Spaces / S3).

## Restore

Into an empty Postgres (fresh `postgres_data` volume), with n8n stopped:

    gunzip -c backups/talentflow_<timestamp>.sql.gz \
      | docker compose exec -T postgres psql -U talentflow -d postgres

n8n's saved credentials can only be decrypted with the same `N8N_ENCRYPTION_KEY`,
so a restore needs the database backup **and** that key (kept in a password manager).

## Run locally

Needs Docker Desktop. n8n + Postgres only, at http://localhost:5678:

    cp .env.example .env    # then fill in the secrets
    docker compose -f docker-compose.yml -f docker-compose.local.yml up -d postgres n8n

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
- **Backups.** Nightly `pg_dumpall`, 7 days kept on the server, copied to a laptop by hand
  for this demo. A backup is only half the story: restoring needs the encryption key too.
