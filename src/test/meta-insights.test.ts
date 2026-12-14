import { afterEach, describe, expect, it, vi } from "vitest";
import { actionValue, fetchMetaPages, initiatedCheckoutValue } from "../../supabase/functions/_shared/meta-insights";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("cliente de Meta Insights", () => {
  it.each(["initiate_checkout", "checkout_initiated", "offsite_conversion.fb_pixel_initiate_checkout", "omni_initiated_checkout"])("reads IC variant %s alone without double-counting", (action_type) => {
    expect(initiatedCheckoutValue([{ action_type, value: "4" }])).toBe(4);
    expect(initiatedCheckoutValue([{ action_type: "initiate_checkout", value: "2" }, { action_type, value: "2" }])).toBe(action_type === "initiate_checkout" ? 4 : 2);
  });
  it("percorre todas as páginas", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 1 }], paging: { next: "https://next" } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 2 }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchMetaPages<{ id: number }>("https://first")).resolves.toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("não repete token inválido", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "Invalid OAuth" } }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchMetaPages("https://first")).rejects.toThrow("Meta API 401");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("repete uma falha temporária", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "temporary" }), { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 1 }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = fetchMetaPages<{ id: number }>("https://first");
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual([{ id: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("prefere a ação canônica e não soma variantes Meta duplicadas", () => {
    const actions = [
      { action_type: "landing_page_view", value: "7" },
      { action_type: "omni_landing_page_view", value: "7" },
      { action_type: "initiate_checkout", value: "1" },
      { action_type: "offsite_conversion.fb_pixel_initiate_checkout", value: "1" },
      { action_type: "omni_initiated_checkout", value: "1" },
    ];
    expect(actionValue(actions, ["landing_page_view", "landing_page_view_complete"])).toBe(7);
    expect(actionValue(actions, ["initiate_checkout", "checkout_initiated"])).toBe(1);
  });
});
