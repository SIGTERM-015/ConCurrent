# Deploy ConCurrent

ConCurrent ships as a single Cloudflare Worker that serves the REST API, WebSocket sessions, MCP endpoint, inbound webhooks, and the compiled web app. This guide covers deploying your own instance from scratch, choosing a channel, updating, and backing up your encryption key.

## Prerequisites

- A Cloudflare account with Workers and D1 enabled.
- A [Clerk](https://clerk.com) application.
- Node 22+, pnpm 11, and the Cloudflare CLI (`cf` 1.1.0, installed in the repository via `pnpm install` or globally).

## 1. Sign in to Cloudflare

Sign in interactively with the Cloudflare CLI:

```sh
cf auth login
```

For headless or CI environments, export `CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_ACCOUNT_ID` if your token has access to more than one account) instead of running `cf auth login`.

## 2. Set up Clerk

A **Clerk development instance** (`pk_test_...`) is enough for a first try on `*.workers.dev`. You do not need a custom domain or a custom JWT template.

In the Clerk Dashboard:

1. Create an application (or open an existing one).
2. Under **User & Authentication**, enable whichever sign-in methods you want to offer on your instance (for example **Discord**, **Email address**, **Google** or **Passkeys**). Our own servers offer Discord and email.
3. Copy the **Publishable Key** (`pk_test_...` for development, or `pk_live_...` once you move to a production instance on your own domain).

You only configure `CLERK_PUBLISHABLE_KEY` on the Worker. The Worker derives the Clerk issuer and JWKS URL (`https://<host>/.well-known/jwks.json`) from that key and serves it to the web app from `GET /config` at runtime.

## 3. Create the D1 database and apply migrations

Create a D1 database named `concurrent`:

```sh
cf d1 create --name concurrent
```

Note the **database UUID** printed by `cf d1 create` (you can always find it again with `cf d1 list`).

Apply every migration in `apps/worker/migrations/`:

```sh
cd apps/worker
cf d1 migrations apply <DATABASE_UUID> --dir migrations
```

`cf d1 migrations apply` expects the D1 database **UUID**, not the database name or binding name.

## 4. Generate secrets and back up `CREDENTIALS_KEY`

ConCurrent needs two cryptographic secrets and your Clerk publishable key:

- `GUEST_TOKEN_SECRET`: at least 32 random bytes, used to derive webhook signing secrets and to find links and API keys by their code. With fewer than 32 characters webhooks do not work, their stops included, and nobody can make a link or a key. The log of the Worker says so.
- `CREDENTIALS_KEY`: standard base64 encoding of **exactly 32 random bytes**, used for AES-256-GCM encryption of stored PiShock/OpenShock connection credentials, device links, the codes of links and API keys, and the Web Push signing key in D1.
- `CLERK_PUBLISHABLE_KEY`: the `pk_test_...` or `pk_live_...` key from Clerk.

Optional text settings (environment variables when building):

- `CONTACT`: an email address where people can reach you. With it, the app has a privacy page at `/privacy` and terms at `/terms`, and links to them. Read `apps/web/src/screens/Legal.tsx` first: they describe this code and have to be true of your server too.
- `ANDROID_CERT_SHA256`: comma-separated SHA-256 certificate fingerprints for both `app.concurrent.android` and `app.concurrent.android.nightly`. When set, the Worker serves `GET /.well-known/assetlinks.json` for full-screen Trusted Web Activity verification and `/g/...` App Links. When unset, that path returns `404`. See [An Android app of your own](#an-android-app-of-your-own).

Generate the two random secrets:

```sh
GUEST_TOKEN_SECRET=$(openssl rand -hex 32)
CREDENTIALS_KEY=$(openssl rand -base64 32)
```

> **Back up `CREDENTIALS_KEY` before storing any provider connection.** Store a copy in your password manager. If you lose `CREDENTIALS_KEY` or rotate it without re-encrypting rows, existing connection and device-link records in D1 cannot be decrypted; owners will have to delete and recreate their provider connections and re-link their devices. Links and API keys go on working, but nobody can copy them from **Access** any more.
>
> **Back up `GUEST_TOKEN_SECRET` too, and do not rotate it without need.** With another one every link and every API key stops working and has to be made again, and each webhook needs a new secret generated.

Create a temporary `secrets.env` file (never commit it, and delete it after deploying):

```ini
GUEST_TOKEN_SECRET=<your-hex-secret>
CREDENTIALS_KEY=<your-base64-32-byte-key>
CLERK_PUBLISHABLE_KEY=pk_test_...
```

People can also link accounts of an OpenShock server of their own by its address. Nothing has to be set for that. The Worker only calls public `https` names, so a server on a home network needs one, for example through a tunnel.

## 5. Choose a channel (stable vs nightly)

There is one Worker codebase and two [GitHub Release](https://github.com/SIGTERM-015/ConCurrent/releases) channels:

- **Stable** (`vX.Y.Z`, marked *Latest*): a nightly that people already ran, promoted unchanged. Recommended for day-to-day use.
- **Nightly** (`vX.Y.0-nightly.<date>.<run>`, marked *Pre-release*): built from `main` every day at 20:00 in Madrid whenever the app or Worker changed and `ci-ok` passed.

See [Releases](../developers/releases.md) for the full channel and versioning model.

## 6. Deploy

`cf` 1.1.0 supports deploying either a **prebuilt release tarball** or a **source build**. Both paths were verified with `cf deploy --dry-run`.

### Option A: Deploy a prebuilt release tarball

Download the release tarball and verify its SHA-256 checksum:

```sh
VERSION=0.1.0   # or a nightly version such as 0.1.0-nightly.20261213.4
gh release download "v$VERSION" -R SIGTERM-015/ConCurrent
sha256sum -c SHA256SUMS
tar -xzf "concurrent-$VERSION.tar.gz" -C apps/worker
```

Inside `apps/worker`, the unpacked bundle lives at `.cloudflare/output/v1/workers/default/` (containing `bundle/index.js`, `assets/index.html`, and `worker.config.json`).

**How per-deployer values and the D1 ID work in `cf` 1.1.0 `--prebuilt`:**

- `CLERK_PUBLISHABLE_KEY` is public, but it is declared as a secret, like the other two, so that later updates keep the deployed value. Pass all three with `--secrets-file` on the first deploy.
- For the D1 binding, `worker.config.json` ships with `"DB": { "type": "d1", "name": "concurrent" }` (no `id`). If you created a database named `concurrent` in step 3, `cf deploy --prebuilt` looks up that database by name and connects to it (or auto-provisions one if absent). To bind a specific D1 database UUID instead, add `"id": "<DATABASE_UUID>"` to `env.DB` in `apps/worker/.cloudflare/output/v1/workers/default/worker.config.json` before deploying.

Run a dry run first to check the bindings, then deploy:

```sh
cd apps/worker
cf deploy --prebuilt --secrets-file /path/to/secrets.env --dry-run
cf deploy --prebuilt --secrets-file /path/to/secrets.env
rm -f /path/to/secrets.env
```

### Option B: Build and deploy from source

If you prefer to build from a git checkout:

```sh
pnpm install --frozen-lockfile
pnpm build
cd apps/worker
cf deploy --prebuilt --secrets-file /path/to/secrets.env
rm -f /path/to/secrets.env
```

### Use your own domain

The domain must be a zone of the same Cloudflare account. DNS and the certificate are created on deploy. When building from source, set `CONCURRENT_DOMAINS` (comma separated) for `pnpm build`. With a release tarball, add `"domains": ["concurrent.example.com"]` to `worker.config.json` before deploying. The `workers.dev` address keeps working.

A proxy of your own in front of the Worker has to keep the name of the host. Otherwise nobody can sign in, because a session only counts at the address of its page.

## 7. Verify the deployment

Check the health and runtime config endpoints on your deployed URL:

```sh
curl -s https://<your-worker-url>/healthz
curl -s https://<your-worker-url>/config
```

`/healthz` returns `{"ok":true,"name":"concurrent","version":"...","channel":"..."}`. `/config` should return your `clerkPublishableKey` (not `null`). Opening `https://<your-worker-url>/` in a browser loads the web app.

## 8. Updating

When a new stable or nightly release is published:

1. Check the release notes for any new files under `apps/worker/migrations/`. If there are new migrations, apply them before deploying:

   ```sh
   cd apps/worker
   cf d1 migrations apply <DATABASE_UUID> --dir migrations
   ```

2. Download and verify the new tarball, unpack it into `apps/worker`, and redeploy:

   ```sh
   tar -xzf "concurrent-$NEW_VERSION.tar.gz" -C apps/worker
   cd apps/worker
   cf deploy --prebuilt
   ```

   On an existing Worker, `cf deploy --prebuilt` keeps previously deployed secrets (`GUEST_TOKEN_SECRET`, `CREDENTIALS_KEY`, and `CLERK_PUBLISHABLE_KEY`) unless you pass `--secrets-file` again. To update a single secret later without redeploying, use `cf workers secrets update <NAME> --worker concurrent`.

3. Confirm the new version appears at `GET /healthz`.

To go back to an earlier version, deploy its tarball in the same way. The database stays as it is, with the migrations of the newer one. [What going back does not undo](../developers/releases.md#go-back-to-a-release).

## An Android app of your own

The app that we publish only opens our servers. For yours you build one, and sign it with a key of your own. It requires JDK 17 and an Android SDK with API 36 (`ANDROID_HOME`). The app carries the web app, so build that first.

```sh
pnpm install && pnpm build
cd apps/android
./gradlew assembleRelease \
  -PconcurrentHost=concurrent.example.com \
  -PconcurrentVersionName=0.1.0 \
  -PconcurrentVersionCode=1 \
  -PandroidKeystoreFile=/path/to/release.jks \
  -PandroidKeystorePassword=... \
  -PandroidKeyAlias=concurrent \
  -PandroidKeyPassword=...
```

The signed APK is written to `apps/android/app/build/outputs/apk/release/app-release.apk`.

### The key to sign it

Create a release keystore once and store it safely (never commit it to git):

```sh
keytool -genkeypair -v -keystore concurrent-release.jks -storetype PKCS12 \
  -keyalg RSA -keysize 2048 -validity 10000 -alias concurrent
```

Extract its SHA-256 certificate fingerprint:

```sh
keytool -list -v -keystore concurrent-release.jks -alias concurrent | grep SHA256:
```

Set it as `ANDROID_CERT_SHA256` when you build the Worker (comma-separated if you rotate keys). Without it Chrome shows an address bar over the app, and links to your server do not open in it.
