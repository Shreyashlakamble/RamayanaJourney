# Ramayana Journey public gallery

Use Node 24. Keep originals and the upload journal backed up separately. Only use approved public photos and videos. Filenames become captions. This is a local batch publisher, with no public write or delete route.

## Preview on Windows

Save local edits before switching branches. From the repository root in PowerShell, with FFmpeg on PATH for videos, run

```powershell
git fetch origin
git switch feature/r2-media-gallery
cd media
npm ci
npm test
node import.mjs "D:\Journey\ayodhya" ayodhya preview
```

Use one folder per exact slug from client/src/features/locations/data/sampleLocations.ts. Repeat per location. The importer reads direct children only. Supported extensions are JPG, JPEG, PNG, WebP, AVIF, MOV, M4V, MP4 and WebM. Use still photos. Animated inputs are flattened. Check errors and add successful preview totals across folders. Preview makes temporary files and needs no account.

## Publish optimised copies

1. In Cloudflare R2 use Standard storage and a dedicated public media bucket with a custom domain. Keep original files private on your own backup. Use a bucket-scoped object read/write token on your PC only.
2. Copy .env.example to .env in media. Fill the four R2 values locally. Never put secrets in client variables or Git. Use the R2 account ID, not the zone ID.
3. Check total account usage in Cloudflare first. Set MEDIA_BUDGET_BYTES to a cumulative project limit in bytes after allowing for other usage and a safety margin. For example 8000000000 is 8 decimal GB. Zero blocks uploads. The journal tracks this project only. It cannot enforce an account billing cap or count failed partial uploads, other jobs, or request fees.
4. Start with a few files. Run one process at a time from media. Keep published.ndjson between runs. Resume with the same command. Completed entries are skipped by destination, location and file hash. Duplicate files across locations share object keys but count conservatively against the limit.

```powershell
node --env-file=.env import.mjs "D:\Journey\ayodhya" ayodhya upload
```

Only derivatives go to R2. Each photo gets a 480 and 1920 pixel bounding box in WebP and AVIF. Videos get a fast-start MP4 up to 1920 by 1080 plus poster images. This does not produce adaptive streaming. Inspect output quality and sizes before processing the full collection. Deleting a local file does not remove published objects.

## Hostinger Unlimited and MySQL

Use a staging Node 24 app first. In client set VITE_MEDIA_API=/api/media in .env.production.local and keep VITE_IMAGE_BASE_URL empty for bundled artwork. From client run npm ci and npm run build. Copy the contents of dist into media/public. Deploy the media app with public, api.mjs, package.json and package-lock.json. Exclude node_modules, local .env, source media and the journal from public files. Install dependencies with npm ci on the target. Start with npm start from the media application directory.

Set these server environment values in hPanel. The running API needs no R2 keys.

- DATABASE_URL uses the MySQL connection URL shown in .env.example. URL-encode special characters in credentials.
- MEDIA_ORIGIN is the HTTPS origin of the R2 custom domain without a path.
- CLIENT_DIST is public. Only point it at the built frontend directory.
- MEDIA_DESTINATION for sync equals the exact account ID, slash, and bucket name, such as abc123/mybucket.

For sync only, place published.ndjson privately beside api.mjs outside the static directory. From that directory run node api.mjs sync with the database and destination variables set in the shell or a private .env. This creates journey_media if absent and upserts entries. Use a database user with CREATE, INSERT and UPDATE for sync, and SELECT for serving. Remove the server journal after sync and keep your local copy. Repeat after each batch. Sync never deletes rows.

Check /api/media/ayodhya and /locations/ayodhya on staging. Confirm thumbnails, next page, full photos, MP4 playback and seeking. If the endpoint is off, empty or unavailable, local gallery entries remain available. To revert to local data, rebuild the client with VITE_MEDIA_API empty. No changes to existing tables are required.
