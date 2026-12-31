import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile } from "../server/env.js";

test("loads unset keys from a local env file and does not override the process environment", () => {
  const file = path.join(os.tmpdir(), `asset-analyzer-env-${process.pid}.env`);
  fs.writeFileSync(file, "KITE_API_KEY=from-file\nSETU_CLIENT_ID=file-client\n");
  const previousKey = process.env.KITE_API_KEY;
  const previousClient = process.env.SETU_CLIENT_ID;
  process.env.KITE_API_KEY = "already-set";
  delete process.env.SETU_CLIENT_ID;
  try {
    loadEnvFile(file);
    assert.equal(process.env.KITE_API_KEY, "already-set");
    assert.equal(process.env.SETU_CLIENT_ID, "file-client");
  } finally {
    if (previousKey == null) delete process.env.KITE_API_KEY;
    else process.env.KITE_API_KEY = previousKey;
    if (previousClient == null) delete process.env.SETU_CLIENT_ID;
    else process.env.SETU_CLIENT_ID = previousClient;
    fs.unlinkSync(file);
  }
});
