import test from "node:test";
import assert from "node:assert/strict";
import { createStorage } from "../lib/storage.ts";

function backing() {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test("normal storage persists provider choices and removes tokens", () => {
  const disk = backing();
  const storage = createStorage(() => disk);
  storage.setItem("twiggy_provider", "gemini");
  assert.equal(disk.values.get("twiggy_provider"), "gemini");
  assert.equal(storage.getItem("twiggy_provider"), "gemini");
  storage.setItem("twiggy_token", "token");
  storage.removeItem("twiggy_token");
  assert.equal(storage.getItem("twiggy_token"), null);
});

test("quota-exceeded writes keep every provider selection usable in memory", () => {
  const disk = backing();
  disk.values.set("twiggy_provider", "groq");
  disk.setItem = () => {
    throw new DOMException(
      "The quota has been exceeded.",
      "QuotaExceededError",
    );
  };
  const storage = createStorage(() => disk);
  for (const provider of ["groq", "gemini", "openai"]) {
    assert.doesNotThrow(() => storage.setItem("twiggy_provider", provider));
    assert.equal(storage.getItem("twiggy_provider"), provider);
  }
  assert.equal(disk.values.get("twiggy_provider"), "groq");
});

test("blocked browser storage does not break authentication or preferences", () => {
  const storage = createStorage(() => {
    throw new DOMException("Access denied.", "SecurityError");
  });
  assert.equal(storage.getItem("unknown"), null);
  storage.setItem("twiggy_token", "current-session");
  storage.setItem("twiggy_preferences", "{}");
  assert.equal(storage.getItem("twiggy_token"), "current-session");
  assert.equal(storage.getItem("twiggy_preferences"), "{}");
  storage.removeItem("twiggy_token");
  assert.equal(storage.getItem("twiggy_token"), null);
});

test("failed removal cannot return an old signed-out token in this tab", () => {
  const disk = backing();
  disk.values.set("twiggy_token", "old-session");
  disk.removeItem = () => {
    throw new Error("Storage unavailable");
  };
  const storage = createStorage(() => disk);
  storage.removeItem("twiggy_token");
  assert.equal(storage.getItem("twiggy_token"), null);
  assert.equal(disk.values.get("twiggy_token"), "old-session");
});

test("persistence resumes after storage becomes writable", () => {
  const disk = backing();
  let blocked = true;
  const storage = createStorage(() => ({
    ...disk,
    setItem: (key, value) => {
      if (blocked) throw new Error("Full");
      disk.setItem(key, value);
    },
  }));
  storage.setItem("twiggy_provider", "gemini");
  assert.equal(storage.getItem("twiggy_provider"), "gemini");
  blocked = false;
  storage.setItem("twiggy_provider", "openai");
  assert.equal(disk.values.get("twiggy_provider"), "openai");
  disk.values.set("twiggy_provider", "groq");
  assert.equal(storage.getItem("twiggy_provider"), "groq");
});

test("quota recovery never clears unrelated browser data", () => {
  const disk = backing();
  disk.values.set("unrelated", "keep this");
  disk.setItem = () => {
    throw new DOMException("Full", "QuotaExceededError");
  };
  const storage = createStorage(() => disk);
  storage.setItem("twiggy_provider", "openai");
  assert.equal(disk.values.get("unrelated"), "keep this");
});
