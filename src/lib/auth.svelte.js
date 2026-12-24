import { api, whenSignInNeeded } from './api.js';

/**
 * Signing in (server/auth.js). `needed` turns on when the server answers "sign in" (any request,
 * any time, e.g. after the session ran out); the page then shows SignIn instead of the app.
 */
export const auth = $state({ needed: false, required: false, signedIn: true, fromEnv: false, open: false, local: true });
whenSignInNeeded(() => {
  auth.needed = true;
  auth.required = true;
  auth.signedIn = false;
});

/** What the server says: is a password needed, and are we signed in? */
export async function loadAuth() {
  try {
    Object.assign(auth, await api('/auth', { background: true }));
    if (auth.required && !auth.signedIn) auth.needed = true;
  } catch {}
  return auth;
}

/** Signs in (throws "That’s not the password", or "Too many wrong passwords…"), then starts the app afresh. */
export async function signIn(password) {
  await api('/auth/login', { method: 'POST', body: { password }, background: true });
  location.reload();
}

export async function signOut() {
  await api('/auth/logout', { method: 'POST', background: true });
  location.reload();
}

/** Sets, changes or removes ('') the password. → the new auth state */
export async function setPassword(current, password) {
  Object.assign(auth, await api('/auth/password', { method: 'PUT', body: { current, password }, background: true }));
  return auth;
}
