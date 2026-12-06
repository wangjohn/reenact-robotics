/** Accounts and organizations, browser side. */
import { createAuthClient } from "better-auth/react";
import { emailOTPClient, jwtClient, organizationClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({ plugins: [organizationClient(), jwtClient(), emailOTPClient()] });
