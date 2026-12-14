import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { TrackVendasProvider, useTrackVendas } from "../store/TrackVendasContext";

const mock = vi.hoisted(() => ({ calls: [] as Array<{ table: string; projectId?: string }>, fail: "", projects: [{ id: "one", name: "One" }, { id: "two", name: "Two" }], mutations: [] as string[] }));
vi.mock("../lib/supabase", () => ({
  hasSupabaseConfig: true,
  supabase: { from: (table: string) => {
    const call = { table } as { table: string; projectId?: string };
    mock.calls.push(call);
    let mutation = ""; let id = ""; let nextName = "";
    const chain = {
      select: () => chain, order: () => chain, range: () => chain, limit: () => chain,
      update: (value: { name: string }) => { mutation = "update"; nextName = value.name; return chain; },
      delete: () => { mutation = "delete"; return chain; },
      maybeSingle: async () => {
        mock.mutations.push(`${mutation}:${id}`);
        const found = mock.projects.find((project) => project.id === id);
        if (!found) return { data: null, error: null };
        mock.projects = mutation === "delete" ? mock.projects.filter((project) => project.id !== id) : mock.projects.map((project) => project.id === id ? { ...project, name: nextName } : project);
        return { data: { id }, error: null };
      },
      eq: (field: string, value: string) => { if (field === "project_id") call.projectId = value; if (field === "id") id = value; return chain; },
      then: (resolve: (result: unknown) => unknown) => Promise.resolve({
        data: table === "projects" ? mock.projects : [],
        error: call.projectId === mock.fail ? new Error("Unavailable dashboard") : null,
      }).then(resolve),
    };
    return chain;
  } },
}));

function Panel() {
  const store = useTrackVendas();
  return <><span>{store.activeProject.name}</span><button onClick={() => store.setActiveProjectId("two")}>Two</button><button onClick={() => void store.refresh()}>Refresh</button></>;
}
afterEach(() => { cleanup(); mock.calls.length = 0; mock.fail = ""; mock.projects = [{ id: "one", name: "One" }, { id: "two", name: "Two" }]; mock.mutations = []; });

it("updates cached names, refuses an incorrect confirmation and handles deleting the last dashboard", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(() => useTrackVendas(), { wrapper: ({ children }) => <QueryClientProvider client={client}><TrackVendasProvider>{children}</TrackVendasProvider></QueryClientProvider> });
  await waitFor(() => expect(view.result.current.activeProject.name).toBe("One"));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  await act(async () => { await view.result.current.renameProject("Renamed"); });
  await waitFor(() => expect(view.result.current.activeProject.name).toBe("Renamed"));
  await expect(view.result.current.deleteProject("One")).rejects.toThrow(/nome exato/);
  expect(mock.mutations).toEqual(["update:one"]);
  await act(async () => { await view.result.current.deleteProject("Renamed"); });
  await waitFor(() => expect(view.result.current.activeProject.name).toBe("Two"));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(view.result.current.projects.map((project) => project.id)).toEqual(["two"]);
  await act(async () => { await view.result.current.deleteProject("Two"); });
  await waitFor(() => expect(view.result.current.projects).toHaveLength(0));
  expect(view.result.current.activeProject.id).toBe("");
  view.unmount(); client.clear();
});

it("loads and refreshes only the selected dashboard and switches scopes", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><TrackVendasProvider><Panel /></TrackVendasProvider></QueryClientProvider>);
  await screen.findByText("One");
  const operational = () => mock.calls.filter((call) => call.table !== "projects");
  expect(operational().length).toBeGreaterThan(0);
  expect(operational().every((call) => call.projectId === "one")).toBe(true);
  mock.calls.length = 0;
  fireEvent.click(screen.getByText("Refresh"));
  await waitFor(() => expect(mock.calls.some((call) => call.table === "orders")).toBe(true));
  expect(operational().every((call) => call.projectId === "one")).toBe(true);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  mock.calls.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "Two" }));
  await waitFor(() => expect(mock.calls.some((call) => call.table === "orders")).toBe(true));
  expect(operational().every((call) => call.projectId === "two")).toBe(true);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  mock.calls.length = 0;
  mock.fail = "one";
  fireEvent.click(screen.getByText("Refresh"));
  await waitFor(() => expect(mock.calls.some((call) => call.table === "orders")).toBe(true));
  expect(operational().every((call) => call.projectId === "two")).toBe(true);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  client.clear();
});
