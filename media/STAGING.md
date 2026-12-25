# Hostinger testing checklist

## Step 1. Private preview

Use a new Node.js web app and a temporary domain. Keep the existing production domain, DNS and databases unchanged. Use Node 24 and HTTPS. For the prebuilt sample preview ZIP use server.js as the entry point, npm start, and set STAGING_PASSWORD in hPanel to a unique random password of 24 or more ASCII characters. The username is preview. This archive has no database connection. It is only for interface testing.

Check the login prompt in a private browser window before sharing any preview. Use the HTTPS address only. If Hostinger serves public files directly, verify the hosting layer also requires authentication for private assets. Never put unpublished content in a public bucket. Avoid caching the staging hostname at the CDN.

## Step 2. Full integration staging

Use the current application source and the setup guide in README.md for real media. Do not reuse the sample server.js wrapper. Start media/api.mjs using npm start from media. Keep the server root separate from the web directory. Put only the compiled frontend in public. Use these settings in the host environment.

- NODE_ENV=production
- CLIENT_DIST=public
- STAGING=true
- STAGING_PASSWORD set to a new unique random value
- MEDIA_ORIGIN set to the HTTPS origin of a test media domain
- DATABASE_URL pointing to an isolated test database with a read-only application account

Run the importer locally with separate credentials. Use a separate database account for sync. Never add database credentials or R2 keys to VITE variables. Browser API routes remain observable. Restrict private data on the server through authentication and authorization before adding any private endpoints.

## Step 3. Test before launch

- Check homepage, direct navigation, refresh, back button, map, search, mobile layout and gallery pagination. Test video seeking on mobile.
- Check HTTPS and password protection. Check response headers, privacy of server files, and no indexing. Keep secrets out of logs and screenshots.
- Use a few public test files first. Compare original and optimized sizes and check request counts. Verify a repeat image request gets a cache hit on the public media domain after the cache warms.
- Verify database permissions, backups and a restore on a separate database. Test against realistic traffic only within plan limits. Set traffic controls at the trusted proxy for public APIs.
- Record the last working build and keep a rollback copy before switching domains. Revert the build and restore data only if needed.
- Disable staging mode only for the intentional public deployment. Review access controls again for any additional login, admin, write or upload endpoints.
