import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeStatus } from "@iris/core";

const docIds: string[] = [];

vi.mock("../../firebase/index.ts", () => ({
  getDb: () => ({}),
  getCurrentUser: () => ({ uid: "uid123" }),
  ensureSignedIn: async () => ({ uid: "uid123" }),
}));

vi.mock("firebase/firestore", async (orig) => {
  const real = await orig<typeof import("firebase/firestore")>();
  return {
    ...real,
    doc: (_db: unknown, ...path: string[]) => ({ id: path[path.length - 1], path: path.join("/") }),
    setDoc: async (ref: { id: string }) => {
      docIds.push(ref.id);
    },
  };
});

const { publishStatus } = await import("./sync.ts");

function code(name?: string, minute = 5): string {
  const r = encodeStatus({ state: "S", needs: [], t: `2026-11-18T16:0${minute}:00Z`, ...(name ? { name } : {}) });
  if (!r.ok) throw new Error("encode failed");
  return r.code;
}

describe("publishStatus doc id (iOS/Android parity)", () => {
  beforeEach(() => {
    docIds.length = 0;
  });

  it("writes my own unnamed status under the stable u-<uid> id", async () => {
    await publishStatus("fam", code(undefined, 5), { mine: true });
    await publishStatus("fam", code(undefined, 6), { mine: true });
    expect(docIds).toEqual(["u-uid123", "u-uid123"]);
  });

  it("keeps the name key for named statuses and the anon key for other people's", async () => {
    await publishStatus("fam", code("Ayse"), { mine: true });
    await publishStatus("fam", code(undefined, 7));
    expect(docIds[0]).toBe("ayse");
    expect(docIds[1]).toMatch(/^anon-/);
  });
});
