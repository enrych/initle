import { requireSigningSecret } from "../platform/signing-secret";

/** The secret that signs a sign-in's cookies (its state, a merge waiting for a yes), or a 503 when the Worker has none. */
export const requireSignInSecret = (env: Pick<Env, "PROGRESS_SECRET">): string => requireSigningSecret(env, "PROGRESS_SECRET", "Sign-in");
