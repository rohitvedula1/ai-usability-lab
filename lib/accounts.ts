// Test-account lookup. Phase 0 never creates accounts and never types a
// model-invented password. Per-site credentials override the global pair so
// more sites can be added later without a code change.
import { registrableDomain } from "./site.ts";

export interface TestAccount {
  email: string;
  password: string;
}

type Env = Record<string, string | undefined>;

export function testAccountForHost(hostname: string, env: Env = process.env): TestAccount | null {
  const domain = registrableDomain(hostname);
  const raw = env.TEST_ACCOUNTS_JSON;
  if (raw) {
    try {
      const map = JSON.parse(raw) as Record<string, { email?: string; password?: string }>;
      const keys = [hostname.toLowerCase(), hostname.toLowerCase().replace(/^www\./, ""), domain];
      for (const key of keys) {
        const hit = map[key];
        if (hit?.email && hit?.password) return { email: hit.email, password: hit.password };
      }
    } catch {
      // Bad JSON falls through to the global pair.
    }
  }
  if (env.TEST_ACCOUNT_EMAIL && env.TEST_ACCOUNT_PASSWORD) {
    return { email: env.TEST_ACCOUNT_EMAIL, password: env.TEST_ACCOUNT_PASSWORD };
  }
  return null;
}

/** Journey-log text. Never includes the password or the typed secret. */
export function describeTypedValue(input: {
  name: string;
  inputType: string;
  text: string;
  usedTestAccount: boolean;
}): string {
  const name = input.name || "";
  const type = input.inputType || "";
  if (input.usedTestAccount && (type === "password" || /password/i.test(name))) {
    return "Typed the configured test-account password.";
  }
  if (input.usedTestAccount && (type === "email" || /e-?mail/i.test(name))) {
    return "Typed the configured test-account email.";
  }
  const shown = input.text.replace(/\s+/g, " ").slice(0, 80);
  return `Typed "${shown}".`;
}
