# Deployment

Use the Cloudflare Pages Git integration for the repository, with these project settings.

| Setting           | Value                                |
| ----------------- | ------------------------------------ |
| Production branch | `main`                               |
| Root directory    | Repository root                      |
| Build command     | `pnpm --filter @scalelab/web build`  |
| Output directory  | `apps/web/dist`                      |
| Node.js           | 22.16 or a compatible later release  |
| pnpm              | 10.28.2, as pinned in the repository |

The application needs static files and browser Web Workers. The distribution includes caching and security headers for Pages. Pages serves matching assets directly and uses its default single-page fallback for unmatched paths. There are no Pages Functions, service accounts, secrets, or API endpoints. Fonts are bundled locally. [Cloudflare Pages serving behavior](https://developers.cloudflare.com/pages/configuration/serving-pages/#single-page-application-spa-rendering)

Build and preview with `pnpm build` then `pnpm preview`. The browser tests validate this production bundle, including worker loading. To upload directly, build and upload the contents of `apps/web/dist` with the Pages dashboard or Wrangler using an authorized account.

A Chromium smoke test against the local Pages emulator in Wrangler 4.50.0 loaded a deep link, received the configured headers, fetched the bundled worker as JavaScript, stepped the simulator, and refreshed successfully.

Cloudflare documents repository-root builds and output directories in its [monorepo setup](https://developers.cloudflare.com/pages/configuration/monorepos/) and [build settings](https://developers.cloudflare.com/pages/configuration/build-configuration/).
