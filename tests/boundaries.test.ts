import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import test from "node:test";
import { parseSync, Visitor } from "vite";

const packages = {
  "packages/contracts": [],
  "apps/web": ["@together/contracts", "qr", "react", "react-dom"],
  "apps/api": ["@simplewebauthn/server", "@together/contracts", "fastify", "jose", "pg"],
};
test("runtime dependencies, literal imports and re-exports respect workspace boundaries", () => {
  for (const [dir, allowed] of Object.entries(packages)) {
    const manifest = JSON.parse(readFileSync(`${dir}/package.json`, "utf8"));
    assert.deepEqual(Object.keys(manifest.dependencies ?? {}).sort(), allowed);
    const root = resolve(dir, "src") + sep;
    const files = globSync("**/*.{ts,tsx}", { cwd: root });
    assert.ok(files.length > 0);
    for (const file of files) {
      const path = resolve(root, file);
      const { program, errors } = parseSync(file, readFileSync(path, "utf8"));
      assert.deepEqual(errors, []);
      const names: string[] = [];
      const dynamic = new Set<string>();
      new Visitor({
        ImportDeclaration(node) {
          names.push(node.source.value);
        },
        ExportAllDeclaration(node) {
          names.push(node.source.value);
        },
        ExportNamedDeclaration(node) {
          if (node.source) names.push(node.source.value);
        },
        ImportExpression({ source }) {
          if (source.type === "Literal" && typeof source.value === "string") {
            dynamic.add(source.value);
            names.push(source.value);
          } else assert.equal(path, resolve("apps/web/src/hot.ts"), "Unexpected computed import");
        },
      }).visit(program);
      for (const name of names) {
        if (name === "qr" || name.startsWith("qr/")) {
          assert.equal(name, "qr");
          assert.equal(path, resolve("apps/web/src/invitation-qr.tsx"));
          assert.ok(dynamic.has(name));
        }
        if (name.startsWith("@simplewebauthn/"))
          assert.equal(path, resolve("apps/api/src/passkeys.ts"));
        if (name === "jose" || name.startsWith("jose/"))
          assert.equal(path, resolve("apps/api/src/providers.ts"));
        if (name === "pg" || name.startsWith("pg/"))
          assert.ok(path.startsWith(resolve("apps/api/src/database") + sep));
        if (path.startsWith(resolve("apps/api/src/domain") + sep))
          assert.ok(
            name.startsWith(".") &&
              resolve(dirname(path), name).startsWith(resolve("apps/api/src/domain") + sep),
          );
        if (name.startsWith(".")) {
          assert.ok(resolve(dirname(path), name).startsWith(root), `${file} imports ${name}`);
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
