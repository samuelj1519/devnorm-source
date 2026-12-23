import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewSnapshot } from "../scripts/eval/review-snapshot.ts";

const t = (n: number) => new Date(n).toISOString();
const plan = "c".repeat(64),
  a = "a".repeat(40),
  b = "b".repeat(40);
let dir: string;
function snapshot(sql: string) {
  dir = mkdtempSync(join(tmpdir(), "dn-snapshot-"));
  const file = join(dir, "offline.sqlite");
  const db = new Database(file);
  try {
    db.exec(`PRAGMA user_version=8;
      CREATE TABLE prior_reviews(task_id,route_revision,plan_sha256,created_at,verdict);
      CREATE TABLE reviews(id TEXT PRIMARY KEY,base_sha,verdict);
      CREATE TABLE review_meta(review_id TEXT PRIMARY KEY,task_id,route_revision);
      CREATE TABLE review_events(id INTEGER PRIMARY KEY,review_id,event_type,created_at,verdict);
      ${sql}`);
  } finally {
    db.close();
  }
  return file;
}
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("first signature stays with the first open across concurrent reviews, re-sign and handoff", () => {
  const file = snapshot(`
    INSERT INTO prior_reviews VALUES
      ('T',2,'${plan}','${t(2)}','PASS'),('T',1,'${plan}','${t(1)}','FAIL'),
      ('other',1,'${plan}','${t(0)}','PASS');
    INSERT INTO reviews VALUES ('x','${a}',NULL), ('y','${a}','PASS'), ('z','${b}','PASS'), ('s','${a}','PASS');
    INSERT INTO review_meta VALUES ('x','T',1), ('y','T',1), ('z','T',1), ('s','T',2);
    INSERT INTO review_events VALUES
      (1,'x','open','${t(3)}',NULL), (2,'y','open','${t(3)}',NULL),
      (3,'y','sign','${t(3)}','PASS'), (4,'x','sign','${t(3)}','PENDING'),
      (5,'x','sign','${t(4)}','PASS'), (6,'x','handoff','${t(5)}',NULL),
      (7,'z','open','${t(5)}',NULL), (8,'s','open','${t(5)}',NULL),
      (9,'s','sign','${t(5)}','FAIL'), (10,'z','sign','${t(6)}','PASS');`);
  const before = readFileSync(file);
  const report = reviewSnapshot(file, t(5), ["T"]);
  expect(report.tasks).toHaveLength(1);
  const task = report.tasks[0]!;
  expect(task.prior).toMatchObject({ firstBound: "FAIL", revision: 1 });
  expect(task.reviews).toMatchObject([
    {
      revision: 1,
      baseSha: a,
      firstSign: "PENDING",
      firstHandedOff: true,
      reopens: 1,
      resigns: 1,
      handoffs: 1,
      unsigned: 0,
    },
    { revision: 1, baseSha: b, firstSign: "unsigned", unsigned: 1 },
    { revision: 2, baseSha: a, firstSign: "FAIL" },
  ]);
  expect(readFileSync(file)).toEqual(before);
  expect(readdirSync(dir)).toEqual(["offline.sqlite"]);
});

test("unknown history never inherits a later PASS or a current verdict", () => {
  const file = snapshot(`
    INSERT INTO prior_reviews VALUES
      ('T',1,'${plan}','${t(1)}','PASS'),('T',1,'${plan}','${t(1)}','FAIL'),
      ('U',NULL,NULL,'${t(1)}','PASS');
    INSERT INTO reviews VALUES ('x','${a}','PASS'),('y','${a}','PASS'),('z','${b}','PASS'),('s','${a}','PASS');
    INSERT INTO review_meta VALUES ('x','T',1),('y','T',1),('z','T',1),('s','T',NULL),('gap','U',1);
    INSERT INTO review_events VALUES
      (1,'x','open','${t(1)}',NULL), (2,'x','handoff','${t(1)}',NULL),
      (3,'y','open','${t(2)}',NULL), (4,'y','sign','${t(2)}','PASS'),
      (5,'z','open','${t(4)}',NULL), (6,'z','sign','${t(3)}','PASS'),
      (7,'s','open','${t(4)}',NULL), (8,'s','sign','${t(4)}','PASS');`);
  const { tasks } = reviewSnapshot(file, t(5), ["T", "U", "missing"]);
  expect(tasks[0]!.prior.firstBound).toBe("unknown");
  expect(tasks[0]!.reviews).toMatchObject([
    { firstSign: "unsigned", firstHandedOff: true, reopens: 1 },
    { firstSign: "unknown" },
    { firstSign: "unknown" },
  ]);
  expect(tasks[1]!.prior).toMatchObject({ firstBound: "unknown", unbound: 1 });
  expect(tasks[1]!.reviews).toMatchObject([{ firstSign: "unknown" }]);
  expect(tasks[2]!).toMatchObject({
    prior: { firstBound: "unknown" },
    reviews: "unknown",
  });
});

test("do not promote a later sign if the earlier one crosses the cutoff in reverse", () => {
  const file = snapshot(`
    INSERT INTO reviews VALUES ('x','${a}','PASS');
    INSERT INTO review_meta VALUES ('x','T',1);
    INSERT INTO review_events VALUES
      (1,'x','open','${t(1)}',NULL), (2,'x','sign','${t(6)}','PENDING'),
      (3,'x','sign','${t(2)}','PASS');`);
  expect(reviewSnapshot(file, t(5), ["T"]).tasks[0]!.reviews).toMatchObject([
    { firstSign: "unknown" },
  ]);
});

test("a new plan cannot become the first approval by moving the clock back", () => {
  const file = snapshot(`
    INSERT INTO prior_reviews VALUES
      ('T',1,'${plan}','${t(9)}','FAIL'),
      ('T',2,'${"d".repeat(64)}','${t(3)}','PASS');`);
  for (const cutoff of [t(5), t(10)]) {
    expect(reviewSnapshot(file, cutoff, ["T"]).tasks[0]!.prior).toMatchObject({
      firstBound: "unknown",
      revision: null,
      bound: cutoff === t(5) ? 1 : 2,
    });
  }
});

test("require a fixed task list and cutoff and reject SQLite sidecars without touching them", () => {
  const file = snapshot("");
  expect(() => reviewSnapshot(file, t(1), [])).toThrow();
  expect(() => reviewSnapshot(file, t(1), ["T", "T"])).toThrow();
  expect(() => reviewSnapshot(file, "yesterday", ["T"])).toThrow();
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    writeFileSync(file + suffix, "marker");
    expect(() => reviewSnapshot(file, t(1), ["T"])).toThrow("single file");
    expect(readFileSync(file + suffix, "utf8")).toBe("marker");
    rmSync(file + suffix);
  }
});

test.each([
  "PRAGMA user_version=7",
  "DROP TABLE reviews",
  "ALTER TABLE reviews RENAME TO other; CREATE VIEW reviews AS SELECT * FROM other",
  "ALTER TABLE review_events DROP COLUMN verdict",
  "PRAGMA journal_mode=WAL",
])("reject incompatible snapshot %s", (sql) => {
  const file = snapshot(sql);
  const before = readFileSync(file);
  expect(() => reviewSnapshot(file, t(1), ["T"])).toThrow();
  expect(readFileSync(file)).toEqual(before);
  expect(readdirSync(dir)).toEqual(["offline.sqlite"]);
});
