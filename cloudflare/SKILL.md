---
name: cloudflare
description: Use when managing Cloudflare resources — deploying Workers (wrangler deploy), DNS records, custom domains, Pages projects, Workers Builds. Triggers on mentions of Cloudflare, wrangler, DNS, deploys to *.accuraten.com or *.workers.dev, custom domains, or CDN configuration.
---

# Cloudflare (Accuraten account)

## Don't use `wrangler login`

Wrangler's OAuth token on this machine expires, and `wrangler login` can't
run in an agent's non-interactive shell ("Not logged in … set a
CLOUDFLARE_API_TOKEN"). Don't ask the user to log in. Use the account API
token from Infisical instead (below). `ni-gate` is **not installed** on this
machine either, so don't use `ni-gate run …` here.

## Credentials (Infisical)

| Secret | Infisical location | Reaches |
|---|---|---|
| `CLOUDFLARE_ACCURATEN_ACCOUNT_API_KEY` | project `ac5aae48-72b2-485f-82fb-a3c56451b279`, env `prod`, path `/` | Accuraten account: Workers deploy, custom domains, DNS |
| `CLOUDFLARE_API_TOKEN` (+ `CF_ACCOUNT_ID`, `CF_ZONE_ID`) | project `23a739ed-c089-4c36-9f86-afc6e072fc5a` (bracos), env `prod`, path `/bracos` | Accuraten account + accuraten.com zone (read checked) |

The same Infisical project `ac5aae48…` also holds `CLOUDFLARE_HIBA_ACCOUNT_API_KEY`,
`CLOUDFLARE_PIACENZA_ACCOUNT_API_KEY` and `CLOUDFLARE_MOBICRAFT_*` for client accounts.

These are **account** tokens:
- verify at `/client/v4/accounts/{account_id}/tokens/verify`, never `/user/tokens/verify` (it says "Invalid API Token");
- the Workers **Builds** API rejects them (403, code 10000). Connecting a repo to Workers Builds is a dashboard step.

Never print a token. Run commands under `infisical run … -- sh -c '…'` and
reference `$VAR` inside single quotes so the shell inside expands it.

## Known IDs

| Resource | ID |
|---|---|
| Accuraten account | `b53de6cb606f3421383a3c5018c88567` |
| accuraten.com zone | `7120559f09d13a665e40c5e2e0f36dc4` |
| workers.dev subdomain | `accuraten` → `<worker>.accuraten.workers.dev` |

Other zones: `GET /client/v4/zones?name=<domain>`.

## Deploy a Worker (static Astro site or Worker + assets)

**House standard first:** sites follow `accuratencom/layout-harness`
`defaults/deploy`: Workers Builds connected in the dashboard, and a push to
`main` deploys. If the project's CLAUDE.md says Builds is connected, just
push. Connecting is a dashboard step (Workers & Pages → `<worker>` →
Settings → Builds → Connect); the account tokens can't do it through the API.
The agent Chrome profiles (`real-browser` skill, ports 9223/9222) were not
signed in to Cloudflare as of 2026-11-18, so ask the user to connect it or to
sign in there first.

Before Builds is connected, deploy directly with the account token. This
created ac-web → v4.accuraten.com on 2026-11-18:

```bash
pnpm build && infisical run --env=prod --path=/ --projectId=ac5aae48-72b2-485f-82fb-a3c56451b279 -- \
  sh -c 'CLOUDFLARE_API_TOKEN="$CLOUDFLARE_ACCURATEN_ACCOUNT_API_KEY" CLOUDFLARE_ACCOUNT_ID=b53de6cb606f3421383a3c5018c88567 npx wrangler deploy'
```

- `name` in `wrangler.jsonc` must be the **repo name** (Workers Builds will deploy under that name later; a different name makes a second Worker).
- Run it as a one-off; don't add a token-based `deploy` script to `package.json` (layout-harness pitfall).
- A Worker created this way has **no secrets**. Set them with the same wrapper: `… sh -c 'CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… npx wrangler secret put NAME'` (value on stdin).

### Custom domain on a Worker

Put it in `wrangler.jsonc`; `wrangler deploy` then creates the DNS record and
the certificate (the hostname must have no existing DNS record, and the zone
must be on the same account):

```jsonc
"routes": [{ "pattern": "v4.accuraten.com", "custom_domain": true }]
```

Takes about 30 s to answer. Static-asset Workers redirect `/page` → `/page/` (307), which is expected.

## REST API from the shell

Responses are multi-line JSON: save them to a file and parse the file; don't
read them line by line. A small helper that keeps the token out of the
command line:

```bash
cat > "$SCRATCH/cfget.sh" <<'EOF'
#!/bin/sh
# usage: cfget.sh <outfile> <api path>
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4$2" > "$1"
EOF
chmod +x "$SCRATCH/cfget.sh"
infisical run --env=prod --path=/bracos --projectId=23a739ed-c089-4c36-9f86-afc6e072fc5a -- \
  sh -c "$SCRATCH/cfget.sh $SCRATCH/scripts.json /accounts/b53de6cb606f3421383a3c5018c88567/workers/scripts"
```

| Operation | Endpoint |
|---|---|
| Verify token | `GET /accounts/{account_id}/tokens/verify` |
| Workers on the account | `GET /accounts/{account_id}/workers/scripts` |
| Worker custom domains | `GET /accounts/{account_id}/workers/domains` |
| Zones | `GET /zones?name=<domain>` |
| DNS records | `GET/POST /zones/{zone_id}/dns_records` |
| Pages projects | `GET /accounts/{account_id}/pages/projects` |
| Pages domains | `POST /accounts/{account_id}/pages/projects/{project}/domains` |

## Pages (older sites)

Custom domain on a Pages project: proxied CNAME `sub → <project>.pages.dev`
in the zone, then `POST …/pages/projects/<project>/domains {"name":"sub.example.com"}`;
the certificate takes 1–2 min. Deploy: `npx wrangler pages deploy dist --project-name=<project> --commit-dirty=true`
with the same Infisical token wrapper as above.

| Project | Domain |
|---|---|
| allefree | allefree.pages.dev, af.dandaka.com |
| dandaka-com | dandaka-com.pages.dev, dandaka.com, www.dandaka.com |
