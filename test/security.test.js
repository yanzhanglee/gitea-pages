import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { copyStaticTree } from "../src/publisher.js";
import { safeJoin, safeSegment, verifyWebhookSignature } from "../src/security.js";
import crypto from "node:crypto";

test("safeSegment keeps common Gitea path characters", () => {
  assert.equal(safeSegment("team.site_repo-1"), "team.site_repo-1");
});

test("safeJoin rejects path traversal", () => {
  const root = path.join(os.tmpdir(), "pages-root");
  assert.throws(() => safeJoin(root, "../secret"), /escapes root/);
});

test("verifyWebhookSignature accepts sha256 hmac", () => {
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const secret = "s3cret";
  const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyWebhookSignature(body, { "x-gitea-signature": signature }, secret), true);
  assert.equal(verifyWebhookSignature(body, { "x-gitea-signature": "bad" }, secret), false);
});

test("copyStaticTree rejects symbolic links", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "pages-copy-"));
  const source = path.join(temp, "source");
  const target = path.join(temp, "target");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "index.html"), "<h1>ok</h1>");
  await fs.symlink(path.join(source, "index.html"), path.join(source, "linked.html"));

  await assert.rejects(
    () => copyStaticTree(source, target, { maxFiles: 10, maxBytes: 1000, maxFileBytes: 1000 }),
    /symbolic links are not allowed/
  );
});
