import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyWebhook } from "../src/lib/abacatepay";

const PUBLIC_KEY =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";
const body = JSON.stringify({ event: "transparent.completed", data: { transparent: { id: "pix_char_1" } } });
const sign = (b: string) => crypto.createHmac("sha256", PUBLIC_KEY).update(b).digest("base64");

describe("verifyWebhook", () => {
  it("aceita segredo e assinatura corretos", () => {
    expect(
      verifyWebhook({ rawBody: body, secretReceived: "s3", signature: sign(body), expectedSecret: "s3" }),
    ).toBe(true);
  });
  it("recusa segredo errado", () => {
    expect(
      verifyWebhook({ rawBody: body, secretReceived: "x", signature: sign(body), expectedSecret: "s3" }),
    ).toBe(false);
  });
  it("recusa corpo alterado", () => {
    expect(
      verifyWebhook({ rawBody: body + " ", secretReceived: "s3", signature: sign(body), expectedSecret: "s3" }),
    ).toBe(false);
  });
  it("recusa quando o app não tem segredo configurado", () => {
    expect(
      verifyWebhook({ rawBody: body, secretReceived: "s3", signature: sign(body), expectedSecret: undefined }),
    ).toBe(false);
  });
  it("recusa sem assinatura", () => {
    expect(verifyWebhook({ rawBody: body, secretReceived: "s3", signature: null, expectedSecret: "s3" })).toBe(false);
  });
  it("recusa assinatura de outro corpo", () => {
    expect(
      verifyWebhook({ rawBody: body, secretReceived: "s3", signature: sign("{}"), expectedSecret: "s3" }),
    ).toBe(false);
  });
});
