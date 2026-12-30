# This is NOT the Next.js you know

This version has breaking changes. APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

Two that matter here: the request gate lives in `src/proxy.ts` (the old `middleware` file is deprecated), and `params` and `cookies()` are promises.
