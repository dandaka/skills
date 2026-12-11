# Infisical on this machine (~/.claude/infisical.local.md)

Verified: <date>

## Profiles (orgs)
| Profile | Org | Region | Default |
|---|---|---|---|
| you@example.com | Main org | US (app.infisical.com) | yes |
| you@example.com--client-xyz | Client org | EU (eu.infisical.com) | no |

## Projects
| Project | Id | Org | Envs | Layout |
|---|---|---|---|---|
| Projects (shared) | <uuid> | Main | dev, prod | folder per repo |
| Personal | <uuid> | Main | prod | `/` only, keys for personal skills |
| CLIENT | <uuid> | Client | dev, staging, prod | `/` only |

## Repos
| Repo | Project | Folder | Envs used | How it runs |
|---|---|---|---|---|
| ~/projects/app-a | Projects | /app-a | dev, prod | your login, `infisical run --env=… --path=/app-a` |
| ~/projects/client | CLIENT | / | dev, prod | `scripts/infisical-run.sh` (machine identity, read-only) |

## Folders (shared project)
- `/app-a`: what it holds (names only, no values)
