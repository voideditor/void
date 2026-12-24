import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { verifySignature } from "../src/signature";

const secret = "It's a Secret to Everybody";
const body = "Hello, World!";
// GitHub's own example (docs: "Validating webhook deliveries").
const signature = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";

test("GitHub's example signature is valid", () => {
  assert.equal(createHmac("sha256", secret).update(body).digest("hex"), signature.slice(7));
  assert.equal(verifySignature(secret, body, signature), true);
  assert.equal(verifySignature(secret, Buffer.from(body), signature), true);
});

test("another secret, body or signature isn't", () => {
  assert.equal(verifySignature("another secret", body, signature), false);
  assert.equal(verifySignature(secret, `${body} `, signature), false);
  assert.equal(verifySignature(secret, body, signature.replace(/7$/, "8")), false);
  assert.equal(verifySignature(secret, body, signature.toUpperCase()), false);
});

test("no signature, the wrong kind, or the wrong length isn't, and nor is any with no secret", () => {
  assert.equal(verifySignature(secret, body, undefined), false);
  assert.equal(verifySignature(secret, body, ""), false);
  assert.equal(verifySignature(secret, body, `sha1=${signature.slice(7)}`), false);
  assert.equal(verifySignature(secret, body, signature.slice(0, -2)), false);
  assert.equal(verifySignature("", body, `sha256=${createHmac("sha256", "").update(body).digest("hex")}`), false);
});
