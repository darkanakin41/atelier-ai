# Releasing and updates

## How a release ships

1. A merge to `main` runs `.github/workflows/ci.yml`. Once the checks pass, its `release` job runs semantic-release. semantic-release tags the next version from the conventional commits and creates the GitHub release with its notes.
2. The `changelog` job commits those notes to `CHANGELOG.md` on `main`.
3. The `bundles` job calls `.github/workflows/release.yml` with the new tag. It builds the Linux AppImage and `.deb`, and the Windows NSIS installer, from the tag.
4. The `publish` job attaches the bundles, their signatures and `latest.json` to the GitHub release.

The build injects the tag version into the Tauri config (`--config '{"version":"…"}'`). The version in `tauri.conf.json` and `Cargo.toml` stays a placeholder. The build also prepends the tag's notes to its copy of `CHANGELOG.md` (`scripts/prepend-release-notes.sh`), because the tag predates the commit of step 2. The app bundles the recent entries of that file.

To rebuild the bundles of an existing tag, run the Release workflow by hand with the tag. A tag pushed by hand also starts it.

## How the app updates

Installed apps read `latest.json` from the latest GitHub release (`plugins.updater.endpoints` in `tauri.conf.json`). They check at startup and every six hours, unless the user turns it off in Settings > About. A new version shows as a header chip and in Settings > About. Nothing installs without a click, and a confirm dialog warns that the restart ends the running sessions.

| Install | Update |
| --- | --- |
| Windows (NSIS) | Downloads, runs the installer, restarts. |
| Linux AppImage | Downloads, replaces the AppImage, restarts. |
| Linux `.deb` | Opens the releases page. The updater does not replace a package that dpkg owns. |
| Dev build | No check: `check_update` refuses debug builds. |

After an update, the What's new dialog lists the changelog entries since the last version the user saw (`lastSeenVersion` in `settings.json`).

## The signing key

The updater installs a bundle only when its signature matches the public key built into the app.

| Part | Where |
| --- | --- |
| Public key | `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json` |
| Private key | GitHub secret `TAURI_SIGNING_PRIVATE_KEY` |
| Private key password | GitHub secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |

The release build fails when the private key is not set or the public key is empty, so a release never ships unsigned bundles. Local builds (`pnpm build:desktop:*`) do not sign and need no key. Keep an offline copy of the private key and its password in a password manager.

### Create the key pair

Create the pair in the worktree root, which the dev container mounts at `/app`. Set a password when asked: GitHub refuses an empty secret.

```sh
docker compose run --rm dev sh -c 'corepack pnpm install --frozen-lockfile && corepack pnpm --filter @atelier/desktop tauri signer generate -w /app/.updater.key'
```

Upload the private key from its file, so no copy from the terminal can cut it short. Store the file and the password in a password manager, then delete the file.

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY < .updater.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
shred -u .updater.key
```

Copy the content of `.updater.key.pub` to `plugins.updater.pubkey` in `tauri.conf.json`, then delete the file. Git ignores both files.

### Lose or rotate the key

**WARNING:** an installed app accepts only bundles signed with the key it was built with. If the private key is lost, existing installs can no longer update. Their users must download and install the next release by hand.

To rotate the key:

1. Create a new key pair, as above.
2. Release one version that still signs with the old key but carries the new public key in `tauri.conf.json`.
3. Wait until most users run that version. Then replace the two secrets with the new private key and its password.

Installs older than step 2 then stop updating and must install the next release by hand.
