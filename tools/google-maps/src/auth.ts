// OAuth 2.0 for the Google Business Profile APIs (installed-app / loopback
// flow with PKCE). The refresh token is kept outside the repository, because
// everything in the repository is published by GitHub Pages.

import { chmod, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const SCOPE = "https://www.googleapis.com/auth/business.manage";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const tokenFile = () =>
  process.env.GBP_TOKEN_FILE ?? join(homedir(), ".config", "gabels-gefluegelhof", "gbp-token.json");

function clientCredentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret)
    throw new Error(
      "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set (OAuth client of type “Desktop app”, see README).",
    );
  return { clientId, clientSecret };
}

async function readRefreshToken(): Promise<string | undefined> {
  if (process.env.GBP_REFRESH_TOKEN) return process.env.GBP_REFRESH_TOKEN;
  const f = Bun.file(tokenFile());
  if (!(await f.exists())) return undefined;
  return ((await f.json()) as { refresh_token?: string }).refresh_token;
}

export async function hasCredentials(): Promise<boolean> {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && (await readRefreshToken()));
}

let cached: { token: string; expires: number } | undefined;

export async function getAccessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const { clientId, clientSecret } = clientCredentials();
  const refreshToken = await readRefreshToken();
  if (!refreshToken) throw new Error(`Not signed in. Run \`bun run gbp auth\` first (token file: ${tokenFile()}).`);
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token)
    throw new Error(
      `Token refresh failed: ${body.error ?? res.status} ${body.error_description ?? ""}`.trim() +
        (body.error === "invalid_grant" ? " – sign in again with `bun run gbp auth`." : ""),
    );
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return cached.token;
}

const b64url = (buf: ArrayBuffer | Uint8Array) => Buffer.from(buf as ArrayBuffer).toString("base64url");

/** Interactive sign-in: opens a loopback server and stores the refresh token. */
export async function authorize(): Promise<void> {
  const { clientId, clientSecret } = clientCredentials();
  const port = Number(process.env.GBP_OAUTH_PORT ?? 8085);
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));

  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  const code = await new Promise<string>((resolve, reject) => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname !== "/callback") return new Response("Not found", { status: 404 });
        const finish = (msg: string, err?: Error) => {
          setTimeout(() => server.stop(), 100);
          err ? reject(err) : resolve(u.searchParams.get("code")!);
          return new Response(msg, { headers: { "content-type": "text/plain; charset=utf-8" } });
        };
        if (u.searchParams.get("state") !== state) return finish("State mismatch.", new Error("OAuth state mismatch"));
        if (u.searchParams.get("error"))
          return finish("Sign-in cancelled.", new Error(`OAuth error: ${u.searchParams.get("error")}`));
        if (!u.searchParams.get("code")) return finish("No code.", new Error("OAuth callback without code"));
        return finish("Signed in – you can close this tab and return to the terminal.");
      },
    });
    console.log(`Open this URL in a browser and sign in with the account that manages the business:\n\n${url}\n`);
    console.log(`Waiting for the redirect to ${redirectUri} …`);
  });

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const body = (await res.json()) as { refresh_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.refresh_token)
    throw new Error(`Code exchange failed: ${body.error ?? res.status} ${body.error_description ?? ""}`.trim());

  const path = tokenFile();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await Bun.write(path, JSON.stringify({ refresh_token: body.refresh_token }, null, 2) + "\n");
  await chmod(path, 0o600);
  console.log(`Refresh token saved to ${path}`);
}
