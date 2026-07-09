# Deployment History

## Project Context

This repository is the American Mah Jongg simulator app. It is a Next.js 14 application configured as a static export with no backend runtime requirement.

The target deployment is a Hostinger VPS using Coolify. The app is intended to be served from a domain sub-folder, such as:

```text
https://yourdomain.com/mahjong
```

Coolify will use the repository Dockerfile to install dependencies, build the static app, and run the production web server.

## Conversation Summary

The initial deployment review found that the app is suitable for static hosting because `next.config.mjs` already used:

```js
output: "export"
```

The production build generates a static site in `out/`. Because the app will be deployed under a sub-folder, the important deployment requirement was to make Next.js generate asset URLs with the correct path prefix, such as:

```text
/mahjong/_next/static/...
```

The recommended approach was:

1. Add build-time `basePath` support to `next.config.mjs`.
2. Add a Dockerfile that builds the static export and serves it with Nginx.
3. Add an Nginx config that serves the app from the sub-folder.
4. Add a `.dockerignore` file for cleaner Docker/Coolify builds.
5. Verify the normal Next.js build and the Docker image build.

Security warnings from `npm audit` were observed during Docker build, specifically related to the current dependency set. These were intentionally left for later and were not changed as part of deployment preparation.

## Repository Changes Performed

### `next.config.mjs`

Updated to support a build-time base path through `NEXT_PUBLIC_BASE_PATH`.

Current behavior:

```js
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
```

When `NEXT_PUBLIC_BASE_PATH=/mahjong` is provided at build time, Next.js emits static HTML and assets that reference `/mahjong/...` URLs.

### `Dockerfile`

Added a multi-stage Dockerfile.

The builder stage:

1. Uses `node:20-alpine`.
2. Runs `npm ci`.
3. Copies the repo into the image.
4. Applies the `NEXT_PUBLIC_BASE_PATH` build argument.
5. Runs `npm run build`.

The runtime stage:

1. Uses `nginx:1.27-alpine`.
2. Copies `nginx.conf` into the container.
3. Replaces the `__APP_BASE_PATH__` placeholder with the build argument.
4. Copies the static export into the matching Nginx sub-folder.
5. Exposes port `80`.

The Dockerfile defaults to:

```text
NEXT_PUBLIC_BASE_PATH=/mahjong
```

If you deploy to a different sub-folder, pass a different build argument in Coolify.

### `nginx.conf`

Added an Nginx server config for sub-folder routing.

It provides:

1. A `/health` endpoint for basic container health checks.
2. A redirect from `/mahjong` to `/mahjong/`.
3. Static serving from `/mahjong/`.
4. A `404` response for unrelated root paths.

The config uses the placeholder:

```text
__APP_BASE_PATH__
```

The Dockerfile replaces this placeholder during image build.

### `.dockerignore`

Added Docker build exclusions:

```text
node_modules
.next
out
.git
.gitignore
.env
.env.*
npm-debug.log*
coverage
.kilo
```

This keeps Coolify builds smaller and avoids copying local build artifacts or environment files into the Docker build context.

## Verification Performed

### Local Static Build

Ran the production build with the sub-folder base path:

```powershell
$env:NEXT_PUBLIC_BASE_PATH='/mahjong'; npm run build
```

Result:

```text
Compiled successfully
Generating static pages completed
Static export generated successfully
```

Confirmed generated HTML included `/mahjong/_next/static/...` asset URLs.

### Docker Image Build

Built the deployment image locally:

```powershell
```

Result:

```text
Image built successfully
```

### Runtime Smoke Test

Ran the container locally and tested the sub-folder route.

Confirmed:

```text
http://localhost:8088/mahjong/ returned 200
Generated /mahjong/_next/static/... asset returned 200
http://localhost:8088/health returned 200
```

The test container was stopped afterward.

## Coolify Configuration Instructions

Use these steps when setting up the app in Coolify.

### 1. Create The Coolify Resource

1. Open Coolify.
2. Select the target project and environment.
3. Create a new application/resource.
4. Choose the Git repository for this repo.
5. Select the branch you want to deploy.

### 2. Select Dockerfile Deployment

Set the build/deployment type to Dockerfile.

Use these values:

```text
Build Pack: Dockerfile
Dockerfile Path: ./Dockerfile
Base Directory: ./
Port: 80
```

Do not configure custom install, build, or start commands in Coolify. The Dockerfile handles all of that.

### 3. Configure The Domain Sub-Folder

Set the application domain to your desired sub-folder URL.

Example:

```text
https://yourdomain.com/mahjong
```

Use the actual domain and sub-folder you want.

Important: Coolify or its proxy should forward requests with the sub-folder path intact. The container expects requests like:

```text
/mahjong/
/mahjong/_next/static/...
```

If the proxy strips `/mahjong` before forwarding to the container, the current Nginx config will return `404` for the app route. For the intended setup, configure Coolify domain/path routing so the container receives the full sub-folder path.

### 4. Configure Build Argument

Add this build argument in Coolify:

```text
NEXT_PUBLIC_BASE_PATH=/mahjong
```

If your sub-folder is different, change both the Coolify domain path and the build argument.

Example for `/games/mahjong`:

```text
Domain: https://yourdomain.com/games/mahjong
NEXT_PUBLIC_BASE_PATH=/games/mahjong
```

The value must start with `/` and must not end with `/`.

Correct:

```text
/mahjong
```

Incorrect:

```text
mahjong
/mahjong/
```

### 5. Configure Health Check

If Coolify asks for a health check path, use:

```text
/health
```

The container returns:

```text
ok
```

### 6. Deploy

Trigger the deployment in Coolify.

Coolify should:

1. Clone the repository.
2. Build the Docker image using `Dockerfile`.
3. Run `npm ci` inside the builder stage.
4. Run `npm run build` inside the builder stage.
5. Copy the static export into the Nginx image.
6. Start Nginx on container port `80`.

### 7. Verify After Deployment

After Coolify deploys successfully, open:

```text
https://yourdomain.com/mahjong/
```

Then verify browser DevTools Network requests load successfully for paths like:

```text
https://yourdomain.com/mahjong/_next/static/...
```

Also verify the health endpoint:

```text
https://yourdomain.com/health
```

If Coolify scopes health checks under the application path, also try:

```text
https://yourdomain.com/mahjong/
```

## Troubleshooting

### App Page Returns 404

Check that the Coolify domain includes the same sub-folder used by `NEXT_PUBLIC_BASE_PATH`.

Example matching configuration:

```text
Domain: https://yourdomain.com/mahjong
NEXT_PUBLIC_BASE_PATH=/mahjong
```

Also confirm Coolify is not stripping `/mahjong` before forwarding traffic to the container.

### Page Loads But Styling Or JavaScript Is Missing

This usually means the app was built with the wrong base path.

Check the generated asset URLs in the browser Network tab. They should start with:

```text
/mahjong/_next/static/
```

If they start with `/_next/static/`, the Docker image was built without the correct `NEXT_PUBLIC_BASE_PATH` build argument.

### Different Sub-Folder Needed Later

Change the Coolify build argument and domain path together.

Example:

```text
Domain: https://yourdomain.com/apps/mahjong
NEXT_PUBLIC_BASE_PATH=/apps/mahjong
```

Then redeploy so Next.js regenerates the static files with the new prefix.

### Root Domain Should Not Serve The App

The current Nginx config intentionally returns `404` for unrelated root paths. The app is intended to be served only from the configured sub-folder.

## Current Deployment Defaults

Current default sub-folder:

```text
/mahjong
```

Current expected app URL:

```text
https://yourdomain.com/mahjong/
```

Current container port:

```text
80
```

Current health check path:

```text
/health
```
