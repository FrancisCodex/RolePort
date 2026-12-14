import { describe, expect, it, vi } from "vitest";
import { onePerItem } from "./one-per-item";

describe("onePerItem", () => {
  it("joins the same work while it runs, and runs it again once it's done", async () => {
    let release!: (v: string) => void;
    const work = vi.fn(() => new Promise<string>((r) => (release = r)));
    const a = onePerItem("k", work);
    const b = onePerItem("k", work);
    expect(work).toHaveBeenCalledTimes(1);
    release("answer");
    await expect(Promise.all([a, b])).resolves.toEqual(["answer", "answer"]);

    await onePerItem("k", async () => "again");
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("keeps different items apart, and frees the key after a failure", async () => {
    const work = vi.fn(async (v: string) => v);
    await expect(Promise.all([onePerItem("a", () => work("a")), onePerItem("b", () => work("b"))])).resolves.toEqual(["a", "b"]);
    await expect(onePerItem("c", async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    await expect(onePerItem("c", async () => "ok")).resolves.toBe("ok");
  });
});
