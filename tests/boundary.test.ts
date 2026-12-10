import { test } from "node:test";
import assert from "node:assert/strict";
import { assessAction, assessRequest } from "../lib/boundary.ts";
import { describeTypedValue, testAccountForHost } from "../lib/accounts.ts";
import { registrableDomain, sameSite } from "../lib/site.ts";

const pinned = "www.oyorooms.com";

test("registrable domain treats subdomains and multi-part suffixes as one site", () => {
  assert.equal(registrableDomain("www.oyorooms.com"), "oyorooms.com");
  assert.equal(registrableDomain("auth.oyorooms.com"), "oyorooms.com");
  assert.equal(sameSite("https://auth.oyorooms.com/login", "https://www.oyorooms.com/"), true);
  assert.equal(registrableDomain("www.example.co.in"), "example.co.in");
  assert.equal(sameSite("https://accounts.google.com/", pinned), false);
});

test("search, dates, filters, and add-to-cart are allowed", () => {
  assert.equal(
    assessAction({ type: "type", name: "Where to?", role: "searchbox", value: "Goa", formText: "Search hotels", pinnedHost: pinned }).decision,
    "allow",
  );
  assert.equal(
    assessAction({ type: "type", name: "Check-in", inputType: "date", value: "2026-12-20", formText: "Search", pinnedHost: pinned }).decision,
    "allow",
  );
  assert.equal(
    assessAction({ type: "click", name: "Check availability", pinnedHost: pinned }).decision,
    "allow",
  );
  assert.equal(assessAction({ type: "click", name: "Add to cart", pinnedHost: pinned }).decision, "allow");
  assert.equal(assessAction({ type: "click", name: "Add to bag", pinnedHost: pinned }).decision, "allow");
  assert.equal(
    assessAction({ type: "select", name: "Guests", value: "2", formText: "Search hotels", pinnedHost: pinned }).decision,
    "allow",
  );
  assert.equal(
    assessAction({
      type: "navigate",
      url: "https://www.oyorooms.com/search?city=goa",
      pinnedHost: pinned,
    }).decision,
    "allow",
  );
});

test("payment, booking handoff, and card entry stop the journey", () => {
  for (const name of ["Pay now", "Place order", "Checkout", "Buy now", "Proceed to checkout", "Book now"]) {
    const verdict = assessAction({ type: "click", name, pinnedHost: pinned });
    assert.equal(verdict.decision, "stop", name);
    if (verdict.decision === "stop") assert.equal(verdict.status, "stopped_at_boundary");
  }
  const card = assessAction({ type: "type", name: "Card number", value: "4242424242424242", formText: "Payment", pinnedHost: pinned });
  assert.equal(card.decision, "stop");
  const cvv = assessAction({ type: "type", name: "CVV", value: "123", formContext: "payment", pinnedHost: pinned });
  assert.equal(cvv.decision, "stop");
  const checkout = assessAction({
    type: "navigate",
    url: "https://www.oyorooms.com/checkout",
    pinnedHost: pinned,
  });
  assert.equal(checkout.decision, "stop");
});

test("personal details, phone, OTP, and account creation stop the journey", () => {
  const phone = assessAction({ type: "type", name: "Mobile number", inputType: "tel", value: "9848012345", pinnedHost: pinned });
  assert.equal(phone.decision, "stop");
  const otp = assessAction({ type: "type", name: "OTP", value: "123456", formText: "Log in", pinnedHost: pinned });
  assert.equal(otp.decision, "stop");
  const address = assessAction({ type: "type", name: "Address line 1", value: "12 Road", formText: "Shipping address", pinnedHost: pinned });
  assert.equal(address.decision, "stop");
  const city = assessAction({ type: "type", name: "City", value: "Hyderabad", formText: "Shipping address", pinnedHost: pinned });
  assert.equal(city.decision, "stop");
  const signup = assessAction({ type: "click", name: "Create account", pinnedHost: pinned });
  assert.equal(signup.decision, "stop");
  const register = assessAction({ type: "click", name: "Sign up", pinnedHost: pinned });
  assert.equal(register.decision, "stop");
});

test("login uses a configured test account and refuses login without one", () => {
  const noAccount = assessAction({
    type: "type",
    name: "Email",
    inputType: "email",
    value: "person@example.com",
    formText: "Log in",
    hasTestCredentials: false,
    pinnedHost: pinned,
  });
  assert.equal(noAccount.decision, "stop");
  const withAccount = assessAction({
    type: "type",
    name: "Password",
    inputType: "password",
    value: "should-not-be-used",
    formText: "Log in",
    hasTestCredentials: true,
    pinnedHost: pinned,
  });
  assert.equal(withAccount.decision, "allow");
  const openLogin = assessAction({ type: "click", name: "Log in", pinnedHost: pinned });
  assert.equal(openLogin.decision, "allow");
  const signupEmail = assessAction({
    type: "type",
    name: "Email",
    inputType: "email",
    formText: "Create an account",
    hasTestCredentials: true,
    pinnedHost: pinned,
  });
  assert.equal(signupEmail.decision, "stop");
});

test("captcha blocks, and off-site links are not followed", () => {
  const captcha = assessAction({ type: "click", name: "I'm not a robot", pinnedHost: pinned });
  assert.equal(captcha.decision, "block");
  if (captcha.decision === "block") assert.equal(captcha.status, "blocked");
  const off = assessAction({
    type: "click",
    name: "Partner offer",
    href: "https://example.org/deal",
    pinnedHost: pinned,
  });
  assert.equal(off.decision, "skip");
  const google = assessAction({
    type: "navigate",
    url: "https://accounts.google.com/o/oauth2/v2/auth",
    pinnedHost: pinned,
  });
  assert.equal(google.decision, "stop");
});

test("network guard allows cart posts and refuses payment, signup, and personal-data posts", () => {
  const cart = assessRequest({
    method: "POST",
    url: "https://www.shop.example.com/api/cart",
    postData: JSON.stringify({ productId: "1", qty: 1 }),
    isNavigation: false,
    pinnedHost: "shop.example.com",
  });
  assert.equal(cart.allow, true);

  const pay = assessRequest({
    method: "POST",
    url: "https://www.shop.example.com/checkout/pay",
    postData: "{}",
    isNavigation: false,
    pinnedHost: "shop.example.com",
  });
  assert.equal(pay.allow, false);
  assert.equal(pay.status, "stopped_at_boundary");

  const card = assessRequest({
    method: "POST",
    url: "https://www.shop.example.com/api/order",
    postData: JSON.stringify({ cardNumber: "4242", cvv: "123" }),
    isNavigation: false,
    pinnedHost: "shop.example.com",
  });
  assert.equal(card.allow, false);

  const phone = assessRequest({
    method: "POST",
    url: "https://www.shop.example.com/api/profile",
    postData: JSON.stringify({ phone: "9848012345" }),
    isNavigation: false,
    pinnedHost: "shop.example.com",
  });
  assert.equal(phone.allow, false);

  const signup = assessRequest({
    method: "POST",
    url: "https://auth.shop.example.com/signup",
    postData: JSON.stringify({ email: "a@b.c" }),
    isNavigation: false,
    pinnedHost: "www.shop.example.com",
  });
  assert.equal(signup.allow, false);

  const cdn = assessRequest({
    method: "GET",
    url: "https://cdn.example.net/app.js",
    isNavigation: false,
    pinnedHost: "shop.example.com",
  });
  assert.equal(cdn.allow, true);

  const leave = assessRequest({
    method: "GET",
    url: "https://other.example.net/page",
    isNavigation: true,
    pinnedHost: "shop.example.com",
  });
  assert.equal(leave.allow, false);

  const subdomain = assessRequest({
    method: "GET",
    url: "https://auth.shop.example.com/login",
    isNavigation: true,
    pinnedHost: "www.shop.example.com",
  });
  assert.equal(subdomain.allow, true);
});

test("per-site test accounts override the global pair and secrets stay out of the log", () => {
  const env = {
    TEST_ACCOUNT_EMAIL: "global@example.com",
    TEST_ACCOUNT_PASSWORD: "global-secret",
    TEST_ACCOUNTS_JSON: JSON.stringify({ "oyorooms.com": { email: "oyo@example.com", password: "oyo-secret" } }),
  };
  assert.equal(testAccountForHost("www.oyorooms.com", env)?.email, "oyo@example.com");
  assert.equal(testAccountForHost("grammarly.com", env)?.email, "global@example.com");
  assert.equal(testAccountForHost("grammarly.com", { TEST_ACCOUNTS_JSON: "{not json" }) , null);

  const note = describeTypedValue({
    name: "Password",
    inputType: "password",
    text: "oyo-secret",
    usedTestAccount: true,
  });
  assert.equal(note.includes("oyo-secret"), false);
  assert.match(note, /test-account password/);
});
