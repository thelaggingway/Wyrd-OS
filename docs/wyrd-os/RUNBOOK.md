# Wyrd-OS runbook

How Wyrd-OS is built, deployed, updated, woken and tested. It covers what is in the repository and what isn't.
Last updated 2026-12-18. Code changes, with dates and reasons, are in [MODIFICATIONS.md](../../MODIFICATIONS.md).

## What it is

Wyrd-OS is a fork of agentes.chat 0.1.31: a team chat where people and AI agents work together. It adds three
things on top:

- **The Chief of Staff**: the workspace's general assistant, called "the right hand" in the code
  (`right-hand.ts`).
- **Team templates**, such as "Indian SME" (`india-team.ts`). A template's specialist agents each have their own
  channel and read-and-report routine.
- **The Librarian** (`librarian.ts`). Each night it records the day's decisions, facts, open questions and files
  in the wiki, with a source for every line. On Sundays it tidies the wiki.

Every template agent ends with `NO_GUESSING`: it states nothing without a source, and anything it heard secondhand
goes to Open questions marked "(unconfirmed)".

Changes go straight to `main`, with no pull requests. Every push runs CI (`ci.yml`) and builds an image
(`wyrd-image.yml`).

## Maintenance workflows

- **CLI pins** checks vendor releases daily with read-only repository access. Instead of opening a PR as
  upstream does (ADR 0228 §6), it lists changes in the run summary and uploads `cli-pins.patch` for seven days
  when versions or hashes change. Download the `cli-pins` artifact from a trusted `main` run, review the diff
  and hashes, then use `git apply --check cli-pins.patch` and `git apply cli-pins.patch` on a clean checkout.
  Run `bun test packages/providers/test/cli-pins.test.ts` before committing. Nothing is applied automatically.
- **Model catalog** also offers a daily patch (`model-catalog.patch`). Verify each price and tier against
  the provider before applying it. **Geometry baseline** includes `geometry-baseline.patch` in the weekly
  report. `--prune-for-review` drops only entries no longer seen in a full run; new violations still fail.
  Neither job can push branches or open PRs.
- **Desktop bench** runs on Mondays and can also be started by hand. Each build uses a temporary updater
  key pair on its own runner and no update endpoints. Otherwise the app can replace itself with an upstream
  release during the 03:00–05:00 local update window. No release secrets are passed. These artifacts are
  for measurement only, never for distribution. The separate **Desktop** release workflow still needs
  the real signing keys (ADR 0036).
- **CLA** reads `signatures/version1/cla.json` on the separate `cla-signatures` branch (ADR 0180).
  Preserve that branch across upstream updates. GitHub blocks `pull_request_target` by default on public
  repositories. If a run says **Startup failure**, check its annotations. Only `.github/workflows/cla.yml`
  needs that event; it uses PR metadata, never a checkout of contributor code. To start a fresh check,
  apply the `cla` label to the open PR.

## The image

- **Where it's published:** `ghcr.io/thelaggingway/wyrd-os`, with tags `main`, `sha-<7 chars>` and versions.
  There is no `stable` tag yet.
- **Version tags:** use `v<server version>-wyrd.<revision>` (for example, `v0.1.31-wyrd.1`). CI checks
  the server version but leaves upstream's installer and native releases to the upstream repository.
- **How it's built:** a two-stage `Dockerfile` of about 1.2 GB. The phone and desktop apps are left out, and the
  final stage holds only the server's production dependencies.
- **Checking a build:** `gh run list -R thelaggingway/Wyrd-OS --workflow wyrd-image --commit <sha>`.
- **Deploy by `sha-` tag**, so every server says exactly which commit it runs.

## Running a server

Wyrd-OS runs as Docker Compose ([docker-compose.yml](../../docker-compose.yml)): `postgres` plus `agentes`.
Nothing runs under systemd. PostgreSQL is the only dependency. The same image runs on any machine with Docker:
a cloud VM, a sandbox provider or a client's PC. Podman should run the same image, but it is untested.

### Settings Wyrd-OS needs in `.env`

| Setting | Value | Why |
|---|---|---|
| `AGENTES_IMAGE` | `ghcr.io/thelaggingway/wyrd-os:sha-<7>` | The release this server runs. |
| `AGENT_MAX_OUTPUT_TOKENS` | `128000`, which is now the default | The limit counts thinking as well as the answer. At 16,000, GLM-5.3 used it all on thinking and called no tool. |
| `FEEDBACK_RELAY` | `false` on wyrd-os-1 | Left on, the feedback form sends what people write to upstream agentes.chat's inbox (`FEEDBACK_URL`). Off, the form is hidden. To get feedback by email instead, set `FEEDBACK_EMAIL` and an email sender (`MILLIONSEND_API_KEY` or `SMTP_URL`, with `EMAIL_FROM`). |
| `HOST_COMPUTER_PORT` | default `3901` | The agents' computer reaches the app on its own loopback port, so a host that counts web traffic as activity can still pause an idle machine. |

Secret values go only in the server's `.env`. Never commit them.

### Model keys through InstaBox Org Secrets

On InstaBox a model key can stay out of the machine entirely. An Org Secret (scoped to its API's host) is attached
to the machine, which then sees only a placeholder (`ibsec_…`) in login shells; InstaBox's outbound proxy swaps
in the real key on HTTPS requests to that host, in any header.

- **Attach it.** A machine made before the secret keeps its old selection. `PATCH /v1/machines/{id}/secrets`
  (or `instabox secrets select`) replaces the whole list, so read it first with `GET` and send every name back.
- **The container must trust the proxy.** The app's `docker-compose.override.yml` mounts the proxy's CA and sets
  `NODE_EXTRA_CA_CERTS` (wyrd-os-1 has this). Without it, calls fail with `UNABLE_TO_VERIFY_LEAF_SIGNATURE`.
- **Store the placeholder as the key.** In the workspace, add the provider with the placeholder as its API key
  (Settings › AI, or `POST /api/app/organizations/{org}/credentials`); the real key never reaches the app or its
  database.
- **Each machine has its own placeholders.** A machine made from a snapshot gets new `ibsec_…` values, so the
  keys saved in its workspace (copied from the old machine) fail with `403 secret proxy request failed`. Attach
  the same secrets to the new machine (`PATCH /v1/machines/{id}/secrets`), then re-save each key with that
  machine's own placeholder (`POST …/credentials/{id}/rotate`, run on the machine itself). Its public port also
  has to be opened again (`POST /v1/machines/{id}/ports`), and `PUBLIC_URL` in its `.env` changed to the new
  address.

wyrd-os-1 has `ZAI_API_KEY`, `DEEPSEEK_API_KEY` and `LAGGINGWAY_API_KEY` attached. The last is WyrdWerk's Bifrost
gateway, saved in the demo workspace as the custom provider "Laggingway" (`https://api.laggingway.com/v1`,
OpenAI style, not the default): 74 chat models named `Provider/model` (such as `Openkodo/glm-5.3`), with the
gateway's prices (72 priced; the gateway lists no price for the other two). The app's tool-call check passed on 71;
three opencode-go contributor or free models failed it.

The app API takes an endpoint's prices in **US dollars per million tokens** (it stores nano-USD per token, 1,000
times that, and shows dollars again). The gateway's `/v1/models` gives USD per token, so multiply by 1,000,000.
Until 2026-11-28 the demo's prices were saved 1,000 times too high, so its usage views count about US$ 13.5 that
was never spent (two routine runs of @theo and @nina on `Coralbricks/deepseek-v4.1-flash`).

### Two ways to update a server

1. **Image swap** (how wyrd-os-1 runs now). Before changing the image, stop writes, back up PostgreSQL
   and the files volume together, and save the matching `.env` and Compose files securely. Verify the backups
   on a separate machine. Keep the server closed to writes until the upgrade passes its checks. On the server:
   ```sh
   cd /opt/wyrd-os
   sudo cp .env .env.wyrdN          # rollback copy; N goes up by one each deploy
   sudo sed -i 's|^AGENTES_IMAGE=.*|AGENTES_IMAGE=ghcr.io/thelaggingway/wyrd-os:sha-<7>|' .env
   sudo docker compose pull agentes && sudo docker compose up -d agentes
   sudo docker compose ps agentes   # wait for "(healthy)"
   ```
   Migrations run when the app boots. **Changing the image back alone is not a rollback once migrations
   have run.** The v0.1.18 boot guard rejects a v0.1.31 database (453 migrations instead of 360). Stop the
   app, keep the upgraded data intact, and restore the pre-upgrade dump into a separate empty database and
   the matching files into a separate volume. Point the saved configuration at the restored pair and start
   the old image. Verify sign-in, workspace data and a file download before reopening access. If writes
   resumed after the backup, reconcile them first: restoring the old snapshot alone would lose them.
2. **`deploy/deploy.sh`** (tested on `wyrd-os-test`, not yet used on wyrd-os-1). It needs a git checkout plus
   `AGENTES_IMAGE=agentes:current` and `RUN_MIGRATIONS_ON_BOOT=false` in `.env`. Run it as
   `DEPLOY_IMAGE=ghcr.io/thelaggingway/wyrd-os:sha-<7> bash deploy/deploy.sh <full sha>`. It migrates, swaps the
   image, waits for it to be healthy, and rolls back by itself if it isn't healthy within 150 s. In testing, an
   update took 11 s with about 2 s of downtime, and a fresh install took under a minute. Over SSH, a key line in
   `authorized_keys` can be limited to running this script alone (see its header). This is the intended path for
   client servers.

### Taking a new upstream release

Wyrd-OS is based on upstream v0.1.31 since 2026-12-18 (previously v0.1.18). To take the next server release:

```sh
git remote add upstream https://github.com/agentes-chat/agentes-chat   # once; then
git remote set-url --push upstream DISABLED                            # never push there
git fetch upstream --tags && git merge --no-ff v0.1.<n>
```

Conflicts land where Wyrd-OS edits upstream files (the `Dockerfile`, `right-hand-prompt.ts`, the config schema,
a few tests). Keep both sides. Upstream tests that name the right hand `@lodi` become `@chief`. Regenerate the
operator contract with `UPDATE_OPERATOR_OPENAPI=1 bun test apps/server/test/operator.test.ts`, then format it
with `bunx biome format --write apps/server/test/operator-openapi.json`. Dry-run the branding with
`bun brand/apply.ts` in a disposable copy of the merged tree, and run the checks in `CLAUDE.md`. Then
test the image on a machine made from a snapshot before changing a live server, and read the release notes'
"For operators" part: a release can change `docker-compose.yml`, which each server keeps its own copy of.

Upgrading to [v0.1.31](https://github.com/agentes-chat/agentes-chat/releases/tag/v0.1.31):

- Check the running image and migration count, not just the last release merged into the fork. The demo copy
  tested on 2026-12-18 ran v0.1.8 (`sha-4a62c9b`, 304 migrations), not v0.1.18 (360). It upgraded directly
  to `sha-de729cb` (453). Both old builds refuse that database. For a server still on v0.1.8, include the
  Compose changes below, especially the `speech-local` volume, and review PostgreSQL's new `shm_size: 1gb`
  before the maintenance window: applying that setting recreates the database container.
- Back up the database and files and test a restore before changing a live server. The image runs migrations
  through `0468` on startup. Allow a quiet window: `0440` builds five indexes while writes to those tables
  wait. `0467` grants `record_calls` to roles with `post`. Review role access before enabling calls.
- `0398` stops the Chief of Staff's old weekly check and notifies its creator once. The weekly card or
  daily summary replaces it. This is separate from the Librarian's nightly wiki update and weekly tidy.
- Keep the server's own Compose overrides. The backup service now accepts optional `BACKUP_PART_SIZE`.
  `SCREEN_JUDGMENTS` and `SCREEN_JUDGMENTS_ORGS` are obsolete. For a pooler that rejects the new connection
  timeouts, set `DATABASE_STATEMENT_TIMEOUT_MS`, `DATABASE_LOCK_TIMEOUT_MS` and
  `DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS` to `0`. See `.env.example` for the optional services.
- Before merging future updates, check new scheduled jobs for upstream-only write permissions and keep the
  desktop benchmark isolated from release signing and update endpoints.

From v0.1.18 on:

- **Compose:** the app mounts a `speech-local` volume at `/data/speech`. Copy the new `docker-compose.yml` to
  the server (keep its `docker-compose.override.yml`) before pulling the image.
- **Behind a public proxy such as Cloudflare:** the app trusts `X-Forwarded-For` only from loopback, a private
  network or `TRUSTED_PROXIES`. List the proxy's address ranges there, or every rate limit counts the proxy's
  address as one person.

### Backups

Upstream's backup profile is in `deploy/backup`. wyrd-os-1 instead runs a small `localbackup` service from
`docker-compose.override.yml`, which exists only on that machine. It checks hourly while running for a daily
`pg_dump` in `/data/backups` and keeps about a week. The dump does not contain Drive file bytes and stays on
the same machine. The compose file from before the service was added is saved as `.prebackup`.

On a cold boot the first dump can fail with `Connection refused` before PostgreSQL is ready. A running
`localbackup` container or an empty temporary file is not proof of a backup. Check `docker compose ps postgres`
for health and `docker compose logs --tail 20 localbackup` for failures. If today's dump is missing, restart
`localbackup` after PostgreSQL is healthy rather than waiting an hour. Verify the completed `.dump` by restoring
it into an empty test database. For an upgrade, always take a fresh dump with writes stopped and save the
matching files volume, even if today's scheduled dump succeeded.

## Sleeping and waking (InstaBox)

The demo server runs on InstaBox. Its machine pauses itself after 30 minutes idle (`autoSuspendAfterSeconds:
1800`). A paused machine runs no routine. Once it wakes, a run it missed starts straight away, so the run is late,
not lost.

- **Waking:** call the InstaBox API or CLI to resume the machine, about 10 minutes before a routine is due. For
  the nightly at 23:30 IST, wake it at 23:20 IST. Webhooks can't wake an InstaBox machine. Opening the app's URL
  may not wake a machine that was paused by hand.
- **The scheduler can live anywhere:** an Amp schedule, LuckyFox, or a cron job somewhere else. On
  2026-11-25 a one-off Amp schedule woke it and the nightly ran. **No daily wake schedule is set up yet.**
- **`.github/workflows/demo-wake.yml`** is another option. It resumes through the API and holds the machine
  awake for an hour. It does nothing until the `INSTABOX_API_KEY` and `INSTABOX_MACHINE_ID` repository secrets
  are set, and they aren't.
- **Pausing by hand:** prefer letting it auto-pause. Operator `GET /activity` reports whether the app is busy.
  `deploy/orble/` is the same idea for Orble boxes, using Orble's own API.

## Servers in use

| Name | Where | What it is |
|---|---|---|
| wyrd-os-1 | InstaBox `m_agq7g2s4b4hbytvmifjqdlfvwq`, app at `https://3000-agq7g2s4b4hbytvmifjqdlfvwq.instabox.tech`, compose in `/opt/wyrd-os` (needs sudo) | The demo. Workspace "WyrdWerk Demo" on Asia/Kolkata, with the Indian SME team and the Librarian on GLM-5.3 (Z.ai), model "Automático". Change how it is deployed only after agreeing it first. |
| wyrd-os-test | InstaBox `m_agrbhjjunqnyuvp7gaj5hgew5m`, checkout in `/data/wyrd-os` | A scratch machine for `deploy.sh` and rollback tests, with an empty database. It can be deleted. |

The demo's owner signs in as `owner@wyrdwerk.test`. The password is in the Amp secret `WYRD_OS_OWNER_PASSWORD`.

## Routines and cost

- **Effort:** routine runs on "Automático" think at low effort (`forRoutine` in `auto-model.ts`); the judge
  still picks the model tier. For GLM-5.3, Z.ai takes only `low`, `high` and `max`, and the adapter sends
  "medium" as `high`.
- **Measured cost of a heavy nightly** (about 10 messages of updates, corrections and hearsay): about US$ 1.09 at
  high effort, and about US$ 0.41 in about 3½ minutes at low effort.
- **Cut-off replies:** a reply cut off at `max_tokens` before any tool call is retried at most twice, with a nudge
  to act one step at a time (`CUT_OFF_NUDGE` in `executor.ts`).

## Testing the Librarian

1. Post a day of sample messages to the demo's channels (#general, #sales, #billing, #schedule). Include
   decisions, a reversal, corrections, a date that doesn't match its weekday, and hearsay ("as discussed…",
   "I heard…").
2. Run the routine now: `POST /api/app/organizations/{org}/routines/{id}/run`, signed in as the owner.
3. Follow it in the database:
   ```sh
   cd /opt/wyrd-os
   cat <<'EOF' | sudo docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'
   select rr.status, ar.turns, now() - ar.created_at from routine_runs rr
   join agent_runs ar on ar.id = rr.agent_run_id order by rr.created_at desc limit 1;
   EOF
   ```
   The useful tables are `routine_runs` (`status`, `summary`), `agent_run_steps` (`kind` `model_call` holds
   `stopReason`, `outputTokens` and `costNanoUsd`) and `wiki_pages`.
4. Check the results:
   - a `Log <date>` page exists;
   - hearsay appears only in Open questions, marked "(unconfirmed)", with the searches the Librarian ran;
   - replaced facts are marked "superseded", not deleted;
   - nothing is stated without a source.

The scripts for these steps are in [scripts/wyrd/](../../scripts/wyrd/README.md): `post-day.ts` with the sample
days in `days/`, `run-routine.ts`, `wiki-dump.ts`, `set-timezone.ts` and `smoke.ts` (a check after a deploy). They
take the server and account from `WYRD_URL`, `WYRD_EMAIL` and `WYRD_PASSWORD`.

## Still open

- A daily wake schedule for wyrd-os-1.
- A `stable` image tag and a per-server auto-update timer. Both are planned but not built.
- Per-model output ceilings. `AGENT_MAX_OUTPUT_TOKENS` is one number for every model, and a model whose API allows
  less output may refuse the request.
- Podman is untested.
- Backups don't copy anything off the machine.
- Orble's isolation between projects is untested. The demo stays on InstaBox.
