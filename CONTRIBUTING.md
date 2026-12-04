# Contributing

Thanks for taking a look at sprkl.

## Before you start

- Open an issue for a bug or a feature before a large pull request.
- Keep changes focused. One concern per pull request.
- Do not include secrets, `.env` files, media uploads, or production credentials.
- Do not add tracking, analytics, or third-party scripts that collect personal data.

## Development

```bash
npm install
cp .env.example .env
npx prisma migrate deploy
npm run server
npm run dev
```

Before opening a pull request:

```bash
npm run build
npx tsc -p server/tsconfig.json --noEmit
```

## Style

- Follow the existing component and API patterns.
- Keep the design system: Space Grotesk for display, Inter for body, the graphite and lime palette, and the existing spacing and shape roles.
- Add a short note to the wiki when a user-facing feature changes.
- Write commit messages in the imperative: `add message requests`, not `added`.

## Security and privacy

- Never commit a real phone number, address, access token, or private key.
- Report security issues privately using `SECURITY.md`.
- Copyright concerns go through the DMCA page at `/dmca`.
