// Ported from pigeon (github.com/hax429/pigeon at 52ae6a6), from pigeon, same owner.
// Reusable contract suite: every MailProvider must pass it.
import { describe, expect, test } from "bun:test";
import { LabelSchema, ThreadSchema, type MailProvider } from "./mail";

export function providerContract(name: string, makeProvider: () => MailProvider | Promise<MailProvider>) {
  describe(`MailProvider contract: ${name}`, () => {
    test("listLabels returns valid labels", async () => {
      const p = await makeProvider();
      const labels = await p.listLabels();
      for (const l of labels) LabelSchema.parse(l);
    });

    test("paging returns every thread exactly once", async () => {
      const p = await makeProvider();
      const seen: string[] = [];
      let pageToken: string | undefined;
      let pages = 0;
      do {
        const page = await p.listThreadIds({ pageToken, pageSize: 2 });
        seen.push(...page.ids);
        pageToken = page.nextPageToken;
        if (++pages > 10_000) throw new Error("paging never ends");
      } while (pageToken);
      expect(seen.length).toBeGreaterThan(0);
      expect(new Set(seen).size).toBe(seen.length);
      // Completeness: paging by 3 and by 500 (Gmail's cap) yields the same set as paging by 2,
      // so a provider that drops or skips a later page fails.
      for (const pageSize of [3, 500]) {
        const other: string[] = [];
        let token: string | undefined;
        do {
          const page = await p.listThreadIds({ pageToken: token, pageSize });
          other.push(...page.ids);
          token = page.nextPageToken;
        } while (token);
        expect([...other].sort()).toEqual([...seen].sort());
      }
    });

    test("getThread round trips through the zod schema for every thread", async () => {
      const p = await makeProvider();
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const page = await p.listThreadIds({ pageToken, pageSize: 50 });
        ids.push(...page.ids);
        pageToken = page.nextPageToken;
      } while (pageToken);
      for (const id of ids) {
        const t = await p.getThread(id);
        expect(t.id).toBe(id);
        expect(ThreadSchema.parse(t)).toEqual(t);
      }
    });

    test("changesSince the latest cursor returns nothing", async () => {
      const p = await makeProvider();
      const cursor = await p.latestCursor();
      const changes = await p.changesSince(cursor);
      expect(changes.threadIds).toEqual([]);
      expect(changes.cursor.value.length).toBeGreaterThan(0);
    });
  });
}
