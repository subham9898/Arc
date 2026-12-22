# Repository Guidelines

## Project Structure

Arc is a Next.js 14 app with a Supabase backend and Capacitor mobile shells.

- Put App Router pages in `src/app/<route>/page.tsx` and API handlers in `src/app/api/<route>/route.ts`.
- Keep shared React components in `src/components/`. Put challenge rules, offline sync, and notification logic in `src/lib/`.
- Store icons, the web manifest, and the service worker in `public/`. Capacitor reads web assets from `capacitor-dist/` for `android/` and `ios/`.
- Add database changes under `supabase/migrations/` using `YYYYMMDDHHMMSS_short_description.sql`.

## Setup and Development

Run `npm ci` to install locked dependencies. If `.env.local` is missing, copy `.env.local.example` and configure Supabase. Keep the service role key, VAPID private key, and cron secret server-side.

- `npm run dev` starts the development server at `http://localhost:3000`.
- `npm run build` creates the production build. Run `npm start` to serve it locally.
- `npm run cap:sync` copies Capacitor assets and updates native dependencies. Use `npm run cap:android` or `npm run cap:ios` to open the native project.

## Coding Style

Use strict TypeScript, two-space indentation, single quotes, and semicolons. Prefer `@/` for imports rooted at `src/`. Use PascalCase for components and their files (`TodayScreen.tsx`) and camelCase for functions and utility modules (`challengeLogic.ts`). Follow existing Tailwind patterns. No lint or formatting script is configured.

## Testing

Run `npm test` with Node.js supporting `--experimental-strip-types`. Tests use `node:test` and `node:assert`. The script runs only `src/lib/challengeLogic.test.ts`. Name new suites `<module>.test.ts`, place them beside the module, and update the test script to include them.

For date-sensitive rules, use fixed timestamps and explicit time zones. Test both sides of the rollover hour. No coverage threshold is configured.

## Commits and Pull Requests

History mixes imperative summaries with `feat:` and `chore:` prefixes. Keep subjects specific, such as `Fix streak calculation after rollover`.

In pull requests, explain the behavior change, link related issues, and report test results. Include screenshots for UI changes and flag any required migrations or environment changes.
