import type { NextRequest } from "next/server";
import { clearPending, markProblem, readAccount, readPending, saveSignIn } from "@/lib/chatgpt/account";
import { switchToChatGpt } from "@/lib/chatgpt/models";
import { exchangeCode, OAuthError, PLAN_SCOPE, verifyIdToken } from "@/lib/chatgpt/oauth";
import { askDesktop, isDesktop } from "@/lib/desktop/bridge";
import { isLite } from "@/lib/mode";
import { getCurrentUser } from "@/lib/session";

/*
 * Where OpenAI sends the browser after "Continue with ChatGPT" (lib/chatgpt/oauth.ts). Always
 * reached at http://127.0.0.1:<port>, so it finds the sign-in in progress in the database rather
 * than a cookie (the user opened RolePort at localhost, a different site to the browser), then
 * sends the browser back to Settings where they started.
 *
 * In the desktop app the sign-in happens in the normal browser, so the result opens in the app's
 * window instead, and the browser tab says to go back to RolePort.
 */

const page = (body: string, status = 200) =>
  new Response(`<!doctype html><meta charset=utf-8><title>RolePort</title><p style="font:15px system-ui;margin:3rem;max-width:36rem;line-height:1.5">${body}</p>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

const DESKTOP_DONE: Record<string, string> = {
  welcome: "You're signed in with ChatGPT. Go back to the RolePort app to finish; you can close this tab.",
  "signed-in": "You're signed in with ChatGPT. Go back to the RolePort app; you can close this tab.",
  "no-plan": "You're signed in, but using your ChatGPT plan wasn't allowed. Go back to the RolePort app to try again; you can close this tab.",
  denied: "Sign-in cancelled. Nothing was changed. You can close this tab.",
  failed: "The sign-in didn't work. Go back to the RolePort app to see why and try again; you can close this tab.",
};

export async function GET(request: NextRequest) {
  if (isLite) return new Response(null, { status: 404 });
  const user = await getCurrentUser();
  const params = request.nextUrl.searchParams;
  const pending = readPending(await readAccount(user.id));

  if (!pending || params.get("state") !== pending.state) {
    return page("This sign-in has expired or was started somewhere else. Go back to RolePort's Settings and choose <b>Continue with ChatGPT</b> again.", 400);
  }
  const back = async (result: string) => {
    const settings = `/settings?chatgpt=${result}#ai`;
    if (!isDesktop) return Response.redirect(`${pending.returnTo}${settings}`, 303);
    const shown = await askDesktop("window:show", { path: settings }, 5000).then(
      () => true,
      () => false,
    );
    // If the app couldn't be told, this browser shows Settings instead: the same server, so it still works.
    return shown ? page(DESKTOP_DONE[result] ?? DESKTOP_DONE.failed) : Response.redirect(`${pending.returnTo}${settings}`, 303);
  };

  if (params.get("error")) {
    await clearPending(user.id);
    return back(params.get("error") === "access_denied" ? "denied" : "failed");
  }

  // A sign-in after the first keeps its client ID; the first one is issued it here.
  const issued = params.get("client_id");
  const clientId = pending.clientId ?? issued;
  const code = params.get("code");
  try {
    if (pending.clientId && issued && issued !== pending.clientId) throw new Error("OpenAI answered for a different app registration. Try again.");
    if (!clientId) throw new Error("OpenAI didn't finish registering RolePort. Try again.");
    if (!code) throw new Error("OpenAI didn't send a sign-in code. Try again.");

    const tokens = await exchangeCode(pending, clientId, code);
    if (!tokens.idToken) throw new Error("OpenAI's sign-in didn't say who signed in.");
    const { subject, email } = await verifyIdToken(tokens.idToken, clientId, pending.nonce);
    await saveSignIn(user.id, { clientId, subject, email, tokens });

    // Signed in, but plan use declined: keep the sign-in and say so in Settings.
    if (!tokens.scopes.split(/\s+/).includes(PLAN_SCOPE)) return back("no-plan");
    await switchToChatGpt(user.id, tokens.accessToken);
    return back(pending.clientId ? "signed-in" : "welcome");
  } catch (error) {
    await clearPending(user.id);
    const message =
      error instanceof OAuthError && error.code === "invalid_grant"
        ? "The sign-in code had already been used or expired. Try again."
        : error instanceof Error
          ? error.message
          : "The sign-in didn't work.";
    await markProblem(user.id, message);
    return back("failed");
  }
}
