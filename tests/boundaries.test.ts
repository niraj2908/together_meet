import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import test from "node:test";

const packages = {
  "packages/contracts": [],
  "apps/web": ["@together/contracts", "react", "react-dom"],
  "apps/api": ["@together/contracts", "fastify"],
};
test("runtime dependencies and source imports respect workspace boundaries", () => {
  for (const [dir, allowed] of Object.entries(packages)) {
    const manifest = JSON.parse(readFileSync(`${dir}/package.json`, "utf8"));
    assert.deepEqual(Object.keys(manifest.dependencies ?? {}).sort(), allowed);
    const root = resolve(dir, "src") + sep;
    for (const file of globSync("**/*.{ts,tsx}", { cwd: root })) {
      const source = readFileSync(resolve(root, file), "utf8");
      const imports = source.matchAll(/\b(?:from\s+|import\s*(?:\(\s*)?)["']([^"']+)["']/g);
      for (const [, name] of imports) {
        assert.ok(name);
        if (name.startsWith(".")) {
          assert.ok(resolve(root, file, "..", name).startsWith(root), `${file} imports ${name}`);
        } else {
          assert.ok(
            allowed.some((pkg) => name === pkg || name.startsWith(`${pkg}/`)) ||
              (dir === "apps/api" && name.startsWith("node:")),
            `${file} imports ${name}`,
          );
        }
      }
    }
  }
});
