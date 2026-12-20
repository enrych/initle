// A Worker without PROGRESS_SECRET fails closed (#19): Daily/Solo guesses answer 503 with a clear message.
import { assert, fetch, test } from "./fixtures";

test("without PROGRESS_SECRET, Daily and Solo guesses fail closed", async ({ baseURL }) => {
  const post = async (path: string, body: object) => {
    const res = await fetch(baseURL + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  const { day } = await (await fetch(`${baseURL}/api/daily`)).json();
  assert(day, "the Daily puzzle itself should still load");
  const daily = await post("/api/daily/guess", { day, guess: "qqq zzz" });
  assert(daily.status === 503 && /Daily is unavailable/.test(daily.body.error), "daily guess " + JSON.stringify(daily));
  const next = await post("/api/solo/next", { packs: ["idioms"], exclude: [] });
  assert(next.status === 200, "solo next " + JSON.stringify(next));
  for (const [path, body] of [
    ["/api/solo/guess", { id: next.body.id, guess: "qqq zzz" }],
    ["/api/solo/giveup", { id: next.body.id }],
  ] as const) {
    const r = await post(path, body);
    assert(r.status === 503 && /Solo is unavailable/.test(r.body.error), `${path} ${JSON.stringify(r)}`);
  }
});
