import { authClient } from "./auth-client";

export const OPENID_PROVIDER = "openid-connect";

export async function signInWithOpenIdConnect(callbackURL: string, invitationToken?: string) {
	return authClient.signIn.social({
		provider: OPENID_PROVIDER,
		callbackURL,
		...(invitationToken ? { additionalData: { invitationToken } } : {}),
	});
}
