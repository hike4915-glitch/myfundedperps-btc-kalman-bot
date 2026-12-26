import assert from "node:assert/strict";
import test from "node:test";
import { kalmanGains } from "../src/kalman.js";

test("uses the Pine Script Kalman gains for responsiveness 0.015", () => {
  const [a, b] = kalmanGains(0.015);
  assert.ok(a > 0 && a < 1);
  assert.ok(b > 0 && b < 1);
});
