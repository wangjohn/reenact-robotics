/** Accounts and organizations, browser side. */
import { createAuthClient } from "better-auth/react";
import { jwtClient, organizationClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({ plugins: [organizationClient(), jwtClient()] });
