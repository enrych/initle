import { describe, expect, it, vi } from "vitest";

const d1 = vi.hoisted(() => ({ applySql: vi.fn() }));
vi.mock("../src/d1", () => d1);

const { applySqlFiles, planSqlFiles } = await import("../src/apply");

const statements = (count: number) => Array.from({ length: count }, (_, n) => `INSERT INTO t VALUES (${n + 1});`);

describe("the import's SQL files", () => {
  it("are one file when the statements fit in it", () => {
    expect(planSqlFiles("/out", "names", statements(2), 2)).toEqual([{ path: "/out/names.sql", sql: "INSERT INTO t VALUES (1);\nINSERT INTO t VALUES (2);\n" }]);
    expect(planSqlFiles("/out", "names", [], 2)).toEqual([{ path: "/out/names.sql", sql: "" }]);
  });

  it("are numbered parts past that, every statement once and in order", () => {
    const files = planSqlFiles("/out", "names", statements(5), 2);
    expect(files.map((file) => file.path)).toEqual(["/out/names-1.sql", "/out/names-2.sql", "/out/names-3.sql"]);
    expect(files.map((file) => file.sql).join("")).toBe(statements(5).map((statement) => `${statement}\n`).join(""));
  });

  it("are applied to the database in order", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    applySqlFiles(planSqlFiles("/out", "names", statements(3), 2), "local");
    expect(d1.applySql.mock.calls).toEqual([
      ["/out/names-1.sql", "local"],
      ["/out/names-2.sql", "local"],
    ]);
  });
});
