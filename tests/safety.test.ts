import { test } from "node:test";
import assert from "node:assert/strict";
import { decideLookup, DNS_LOOKUP_MS, isBlockedIp, parseTargetUrl, preflight, UnsafeUrlError, withDeadline } from "../lib/safety.ts";

test("blocks loopback, private, link-local and metadata IPs", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
});

test("benchmark range stays blocked unless the trusted-proxy flag is set", () => {
  const previous = process.env.SSRF_ALLOW_BENCHMARK_IPS;
  try {
    delete process.env.SSRF_ALLOW_BENCHMARK_IPS;
    assert.equal(isBlockedIp("198.18.0.1"), true);
    assert.equal(isBlockedIp("198.19.1.1"), true);
    process.env.SSRF_ALLOW_BENCHMARK_IPS = "1";
    assert.equal(isBlockedIp("198.18.0.1"), false);
    assert.equal(isBlockedIp("10.1.2.3"), true);
  } finally {
    if (previous === undefined) delete process.env.SSRF_ALLOW_BENCHMARK_IPS;
    else process.env.SSRF_ALLOW_BENCHMARK_IPS = previous;
  }
});

test("allows public IPs", () => {
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111"]) {
    assert.equal(isBlockedIp(ip), false, ip);
  }
});

test("rejects bad schemes, credentials, odd ports and local hostnames", () => {
  const bad = [
    "ftp://example.com",
    "file:///etc/hosts",
    "https://user:pw@example.com",
    "https://example.com:22",
    "http://localhost:3000",
    "http://127.0.0.1",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data",
    "http://printer.local",
  ];
  for (const u of bad) assert.throws(() => parseTargetUrl(u), UnsafeUrlError, u);
});

test("adds https:// when missing and accepts normal sites", () => {
  assert.equal(parseTargetUrl("example.com").toString(), "https://example.com/");
  assert.equal(parseTargetUrl(" https://www.example.org/pricing ").hostname, "www.example.org");
});

test("a DNS lookup that never returns does not stall", async () => {
  assert.ok(DNS_LOOKUP_MS <= 2_000);
  const started = Date.now();
  const value = await withDeadline(new Promise<boolean | null>(() => {}), 40, null);
  assert.equal(value, null);
  assert.ok(Date.now() - started < 500);
  assert.equal(decideLookup([null, null]), false);
  assert.equal(decideLookup([null, false]), false);
  assert.equal(decideLookup([true]), true);
});

test("preflight rejects private IP targets", async () => {
  await assert.rejects(() => preflight("http://10.0.0.5"), UnsafeUrlError);
});
