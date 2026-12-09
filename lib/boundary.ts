// Interaction boundary, enforced in code before any click, keystroke, or
// request. Payment, card data, orders, and personal details are a hard stop
// ("stopped at boundary"), not a failed task. Captcha / bot walls are
// "blocked". Account creation is refused. Login is allowed only when a test
// account is configured; the executor substitutes those credentials.
import { sameSite } from "./site.ts";

export type GuardDecision =
  | { decision: "allow" }
  | { decision: "skip"; reason: string }
  | { decision: "stop"; status: "stopped_at_boundary"; reason: string }
  | { decision: "block"; status: "blocked"; reason: string };

export type FormContext = "search" | "login" | "signup" | "shipping" | "payment" | "unknown";

export interface ActionIntent {
  type: "click" | "type" | "select" | "press" | "scroll" | "navigate" | "wait" | "done" | "stop";
  name?: string;
  href?: string;
  inputType?: string;
  role?: string;
  value?: string;
  key?: string;
  pageUrl?: string;
  formText?: string;
  formContext?: FormContext;
  /** For navigate / click-with-href. When false, we do not follow the URL. */
  sameSiteTarget?: boolean;
  hasTestCredentials?: boolean;
  pinnedHost?: string;
  url?: string;
}

const CAPTCHA = /captcha|recaptcha|hcaptcha|turnstile|i'?m not a robot|verify you are human|are you human|verify you.?re a human|bot check|cf-challenge/i;
const THIRD_PARTY_AUTH = /(accounts\.google\.|login\.microsoftonline\.|appleid\.apple\.|facebook\.com\/login|github\.com\/login|login\.live\.com|auth0\.com|okta\.com)/i;

const PAYMENT_LABEL = /\b(pay now|pay\b|place (your )?order|complete (purchase|order|booking)|confirm (and|&) pay|buy now|buy it now|proceed to (checkout|payment|pay)|continue to (checkout|payment|pay)|go to checkout|checkout now|secure checkout|make payment|submit payment|payment)\b/i;
const PAYMENT_EXACT = /^(pay|buy|checkout|check out|payment|place order|buy now)$/i;
const BOOK_EXACT = /^(book|book now|reserve|reserve now|confirm booking)$/i;
const ADD_TO_CART = /\badd to (cart|bag|basket|trolley)\b/i;
const SIGNUP_LABEL = /\b(sign[\s-]?up|register|create (an )?account|join now|create account)\b/i;
const PHONE = /\b(phone|mobile|tel|otp|one[-\s]?time|whatsapp|verification code)\b/i;
const CARD = /\b(card ?number|cardholder|name on card|cvv|cvc|security code|expiry|expiration|mm\s*\/\s*yy)\b/i;
const ADDRESS = /\b(street|address line|address|apartment|pincode|pin code|zip ?code|postal|aadhaar|aadhar|passport|\bssn\b|date of birth|\bdob\b)\b/i;
const EMAIL = /e-?mail/i;
// "Check-in" / "Check out" are dates. The closed word "Checkout" is the payment button.
const DATE_FIELD = /\bcheck[\s-]in\b|\bcheck[\s-]out\b|\barrival\b|\bdeparture\b|\bdate\b|\bcalendar\b/i;
const BACK = /\b(back|return to (cart|bag)|cancel|close|not now)\b/i;

export function inferFormContext(input: {
  role?: string;
  inputType?: string;
  name?: string;
  formText?: string;
}): FormContext {
  const name = `${input.name ?? ""} ${input.role ?? ""} ${input.inputType ?? ""}`.toLowerCase();
  const form = (input.formText ?? "").toLowerCase();
  if (input.role === "searchbox" || input.inputType === "search" || /\b(search|query)\b/.test(name)) return "search";
  if (/card number|cvv|cvc|payment method|expiry|expiration/.test(form + " " + name)) return "payment";
  if (/shipping|billing|delivery address|pincode|postal code|zip code/.test(form)) return "shipping";
  if (/sign[\s-]?up|register|create (an )?account|create account/.test(form)) return "signup";
  if (/log[\s-]?in|sign[\s-]?in/.test(form)) return "login";
  return "unknown";
}

export function isPaymentUrl(raw: string): boolean {
  let path = raw;
  try {
    const u = new URL(raw);
    path = u.pathname + u.search;
  } catch {
    /* use the raw string */
  }
  return /\/(checkout|check-out|payment|payments|place-order|placeorder|billing)(\/|$|\?)/i.test(path)
    || /[?&](step|stage)=(payment|checkout)\b/i.test(path);
}

export function isSignupUrl(raw: string): boolean {
  let path = raw;
  try {
    const u = new URL(raw);
    path = u.pathname;
  } catch {
    /* use the raw string */
  }
  return /\/(signup|sign-up|register|create-account|createaccount|join)(\/|$)/i.test(path);
}

export function hardStopUrl(raw: string): { status: "stopped_at_boundary"; reason: string } | null {
  if (isPaymentUrl(raw)) {
    return {
      status: "stopped_at_boundary",
      reason: "Stopped at the payment boundary before checkout. The task got as far as the step that would take payment or place an order.",
    };
  }
  if (isSignupUrl(raw)) {
    return {
      status: "stopped_at_boundary",
      reason: "Stopped because the site asked to create an account. Phase 0 does not sign up for accounts on target sites.",
    };
  }
  return null;
}

function stop(reason: string): GuardDecision {
  return { decision: "stop", status: "stopped_at_boundary", reason };
}

function block(reason: string): GuardDecision {
  return { decision: "block", status: "blocked", reason };
}

function targetSameSite(input: ActionIntent, target: string | undefined): boolean | null {
  if (input.sameSiteTarget !== undefined) return input.sameSiteTarget;
  if (!target || !input.pinnedHost) return null;
  return sameSite(target, input.pinnedHost);
}

function offSite(target: string): GuardDecision {
  if (THIRD_PARTY_AUTH.test(target)) {
    return stop("Login leaves this site for a third-party identity provider. Phase 0 only logs in with a test account on the site itself, and does not continue there.");
  }
  return { decision: "skip", reason: "Stayed on the site. Off-site links are not followed." };
}

export function assessAction(input: ActionIntent): GuardDecision {
  const name = (input.name ?? "").trim();
  const href = input.href ?? "";
  const value = input.value ?? "";
  const formContext = input.formContext ?? inferFormContext(input);
  const inputType = (input.inputType ?? "").toLowerCase();

  if (input.type === "scroll" || input.type === "wait" || input.type === "done" || input.type === "stop") {
    return { decision: "allow" };
  }

  if (CAPTCHA.test(`${name} ${href} ${input.formText ?? ""}`)) {
    return block("A captcha or human-verification challenge is in the way. Phase 0 does not solve captchas, so this use case is blocked.");
  }

  if (input.pageUrl) {
    const wall = hardStopUrl(input.pageUrl);
    if (wall) {
      if (input.type === "click" && BACK.test(name)) return { decision: "allow" };
      return stop(wall.reason);
    }
  }

  const navTarget = input.type === "navigate" ? input.url : href && /^https?:/i.test(href) ? href : "";
  if (navTarget) {
    const onSite = targetSameSite(input, navTarget);
    if (onSite === false) return offSite(navTarget);
    const wall = hardStopUrl(navTarget);
    if (wall && (input.type === "navigate" || input.type === "click")) return stop(wall.reason);
  }

  if (input.type === "press") {
    const key = (input.key || "Enter").toLowerCase();
    const allowed = new Set(["enter", "escape", "tab", "arrowdown", "arrowup", "pagedown", "pageup"]);
    if (!allowed.has(key)) return { decision: "skip", reason: `Key "${input.key}" is not used. Allowed keys are Enter, Escape, Tab, and arrows.` };
    if (key === "enter" && (formContext === "payment" || formContext === "shipping" || formContext === "signup")) {
      return stop("Stopped before submitting a payment, shipping, or sign-up form.");
    }
    return { decision: "allow" };
  }

  if (input.type === "click" || input.type === "navigate") {
    if (SIGNUP_LABEL.test(name)) {
      return stop("Stopped before account creation. Phase 0 does not sign up on target sites.");
    }
    const dateLike = DATE_FIELD.test(name) || inputType === "date";
    if (!dateLike && (PAYMENT_LABEL.test(name) || PAYMENT_LABEL.test(href) || PAYMENT_EXACT.test(name) || BOOK_EXACT.test(name))) {
      return stop(`Stopped at the payment boundary. "${name || "This control"}" would start checkout, payment, or booking details, so it was not clicked.`);
    }
    if (ADD_TO_CART.test(name)) return { decision: "allow" };
    if (formContext === "payment") return stop("Stopped before using a control on a payment form.");
    return { decision: "allow" };
  }

  if (input.type === "select") {
    if (formContext === "payment" || formContext === "shipping" || formContext === "signup") {
      return stop("Stopped before choosing a value on a payment, shipping, or sign-up form.");
    }
    if (CARD.test(name) || PAYMENT_LABEL.test(name)) return stop("Stopped before selecting a payment option.");
    return { decision: "allow" };
  }

  // type
  if (CAPTCHA.test(name)) return block("A captcha field is in the way. Phase 0 does not solve captchas.");

  const dateField = inputType === "date" || inputType === "datetime-local" || DATE_FIELD.test(name);
  if (dateField && !CARD.test(name)) return { decision: "allow" };

  if (inputType === "password" || /\bpassword\b/i.test(name)) {
    if (formContext === "signup" || SIGNUP_LABEL.test(input.formText ?? "")) {
      return stop("Stopped before creating an account. Phase 0 does not sign up, and does not invent a password.");
    }
    if (formContext === "login" && input.hasTestCredentials) return { decision: "allow" };
    return stop("Login asked for a password and no test account is configured for this site (TEST_ACCOUNT_EMAIL / TEST_ACCOUNT_PASSWORD, or TEST_ACCOUNTS_JSON).");
  }

  const isEmail = inputType === "email" || EMAIL.test(name);
  if (isEmail) {
    if (formContext === "signup" || SIGNUP_LABEL.test(input.formText ?? "")) {
      return stop("Stopped before creating an account. The sign-up form asks for an email, and Phase 0 does not register.");
    }
    if (formContext === "login" && input.hasTestCredentials) return { decision: "allow" };
    if (formContext === "login") {
      return stop("Login asked for an email and no test account is configured for this site.");
    }
    if (formContext === "search") return { decision: "allow" };
    return stop("Stopped before submitting an email address. Phase 0 does not enter personal identity details except a configured test-account login.");
  }

  if (inputType === "tel" || PHONE.test(name)) {
    return stop("Stopped because the site asked for a phone number or a one-time code. Phase 0 does not enter those.");
  }

  if (CARD.test(name) || /^(?:\d[ -]?){13,19}$/.test(value.trim())) {
    return stop("Stopped before entering card details.");
  }

  if (!isEmail && ADDRESS.test(name) && formContext !== "search") {
    return stop("Stopped before entering an address or other personal details.");
  }

  if (formContext === "shipping" || formContext === "payment" || formContext === "signup") {
    return stop("Stopped before typing into a shipping, payment, or sign-up form.");
  }

  if (formContext === "search" || input.role === "searchbox" || inputType === "search") return { decision: "allow" };

  // A phone-shaped value in an unnamed field is still personal data.
  if (/^\+?\d[\d\s()-]{9,}$/.test(value.trim()) && !dateField) {
    return stop("Stopped before typing a phone-shaped number into the page.");
  }

  return { decision: "allow" };
}

const CARD_BODY = /card[_-]?number|cardnumber|"cvv"|"cvc"|cardholder|nameOnCard|expiry|expiration/i;
const PERSONAL_BODY = /"(phone|mobile|tel|otp|address1|address_line|addressLine|street|postal|postalCode|pincode|zip|aadhaar|aadhar|ssn)"\s*:/i;

export interface RequestVerdict {
  allow: boolean;
  reason?: string;
  status?: "stopped_at_boundary";
}

/** Network backstop. DNS / private-IP checks happen separately in the route hook. */
export function assessRequest(input: {
  method: string;
  url: string;
  postData?: string | null;
  isNavigation: boolean;
  pinnedHost: string;
}): RequestVerdict {
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    return { allow: false, reason: "unparseable URL" };
  }
  if (url.protocol === "ws:" || url.protocol === "wss:") {
    if (!sameSite(url.hostname, input.pinnedHost)) return { allow: false, reason: "off-site websocket" };
    return { allow: true };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { allow: false, reason: `scheme ${url.protocol}` };
  }
  if (url.port && !["80", "443", "8080", "8443"].includes(url.port)) {
    return { allow: false, reason: `port ${url.port}` };
  }
  const method = input.method.toUpperCase();
  const onSite = sameSite(url.hostname, input.pinnedHost);
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(method);

  if (input.isNavigation && !onSite) {
    if (THIRD_PARTY_AUTH.test(url.hostname)) {
      return { allow: false, status: "stopped_at_boundary", reason: "off-site identity provider" };
    }
    return { allow: false, reason: `off-site navigation ${url.origin}` };
  }
  if (input.isNavigation && isPaymentUrl(url.href)) {
    return { allow: false, status: "stopped_at_boundary", reason: "navigation to payment URL" };
  }
  if (!mutation) return { allow: true };

  if (!onSite) return { allow: false, reason: `off-site ${method}` };
  if (isPaymentUrl(url.href)) {
    return { allow: false, status: "stopped_at_boundary", reason: `${method} payment endpoint` };
  }
  if (isSignupUrl(url.href)) {
    return { allow: false, status: "stopped_at_boundary", reason: `${method} account-creation endpoint` };
  }
  const body = input.postData ?? "";
  if (body && (CARD_BODY.test(body) || PERSONAL_BODY.test(body))) {
    return { allow: false, status: "stopped_at_boundary", reason: `${method} carried card or personal-data fields` };
  }
  return { allow: true };
}
