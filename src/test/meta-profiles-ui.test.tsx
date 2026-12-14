import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { OnboardingPage } from "../pages/OnboardingPage";
const mocked = vi.hoisted(() => ({ request: vi.fn(), add: vi.fn(), availableAccounts: [{ id: "old", externalId: "999", name: "Global unrelated account" }] }));
vi.mock("../store/TrackVendasContext", () => ({ useTrackVendas: () => ({ addProject: mocked.add, availableMetaAccounts: mocked.availableAccounts, isDemo: false, projects: [] }) }));
vi.mock("../lib/supabase", () => ({ supabase: { auth: { getUser: async () => ({ data: { user: { id: "current-user" } } }) } } }));
vi.mock("../lib/meta-profiles", async (original) => ({ ...await original<object>(), metaProfileRequest: mocked.request }));
beforeEach(() => {
  mocked.add.mockReset(); mocked.add.mockResolvedValue(undefined); mocked.request.mockReset();
  sessionStorage.clear(); window.history.replaceState({}, "", "/onboarding");
  mocked.request.mockImplementation(async (body) => body.action === "list-profiles" ? { profiles: [
    { id: "one", name: "Alice", status: "connected", expires_at: null, dashboards: [] },
    { id: "two", name: "Bob", status: "connected", expires_at: null, dashboards: [] },
  ] } : { accounts: [{ externalId: body.profileId === "one" ? "111" : "222", name: body.profileId === "one" ? "Alice account" : "Bob account", currency: "BRL", timezone: "UTC", metaActive: true }] });
});
afterEach(() => cleanup());
describe("Meta profile selection in dashboard creation", () => {
  it("selects a manually saved profile, isolates its accounts, and renews it without OAuth", async () => {
    const original = mocked.request.getMockImplementation()!;
    mocked.request.mockImplementation((body) => body.action === "save-token-profile" ? Promise.resolve({ profile: { id: "manual", name: "Manual profile", authorization_method: "token", status: "connected", expires_at: null, dashboards: [] }, existing: false }) : original(body));
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Alice/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Alice account/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar perfil por token" }));
    fireEvent.change(screen.getByLabelText("Nome do perfil"), { target: { value: "Manual profile" } });
    fireEvent.change(screen.getByLabelText("Token de acesso Meta"), { target: { value: "test-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar e salvar perfil" }));
    expect(await screen.findByRole("radio", { name: /Manual profile/ })).toBeChecked();
    expect(await screen.findByRole("checkbox", { name: /Bob account/ })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: /Alice account/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Renovar autorização deste perfil" }));
    expect(screen.getByRole("heading", { name: "Renovar token do perfil" })).toBeInTheDocument();
    expect(mocked.request.mock.calls.some(([body]) => body.action === "start")).toBe(false);
    expect(sessionStorage.length).toBe(0);
  });
  it("shows the verified identity immediately and preserves its dashboard references", async () => {
    mocked.request.mockImplementation(async (body) => body.action === "list-profiles"
      ? { profiles: [{ id: "one", name: "Legacy profile", status: "connected", meta_user_id: null, expires_at: null, dashboards: [{ id: "dash", name: "Existing operation" }] }] }
      : { accounts: [], profile: { id: "one", name: "Verified profile", status: "connected", meta_user_id: "meta-user", expires_at: null, legacy: false } });
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Legacy profile/ }));
    const verified = await screen.findByRole("radio", { name: /Verified profile/ });
    expect(verified).toBeChecked();
    expect(verified).toHaveAccessibleName(/Existing operation/);
    expect(screen.queryByText("Pendente de verificação")).not.toBeInTheDocument();
  });
  it("loads only selected profile accounts and clears selection when changing profile", async () => {
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Nome do dashboard"), { target: { value: "New operation" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Alice/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Alice account/ }));
    expect(screen.queryByText("Global unrelated account")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Bob/ }));
    const account = await screen.findByRole("checkbox", { name: /Bob account/ });
    expect(account).not.toBeChecked();
    fireEvent.click(account);
    await waitFor(() => expect(screen.getByRole("button", { name: "Continuar" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar dashboard" }));
    await waitFor(() => expect(mocked.add).toHaveBeenCalledWith("New operation", expect.objectContaining({ metaProfileId: "two", adAccounts: ["222"] })));
  });
  it("restores the authenticated user draft and refuses an unknown callback profile", async () => {
    sessionStorage.setItem("trackvendas:onboarding:current-user", JSON.stringify({ step: 3, name: "Saved operation", provider: "hotmart", trackingDomain: "example.com", checkoutDomain: "pay.hotmart.com" }));
    window.history.replaceState({}, "", "/onboarding?meta=connected&profile=another-users-profile");
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível concluir a autorização");
    expect(screen.getByRole("radio", { name: /Configurar Meta depois/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
    expect(screen.getByLabelText("Nome do dashboard")).toHaveValue("Saved operation");
    expect(window.location.search).toBe("");
  });
  it.each(["cancelled", "error", "connected"])("preserves saved selections after %s when the profile is unchanged", async (status) => {
    sessionStorage.setItem("trackvendas:onboarding:current-user", JSON.stringify({ step: 1, name: "Saved", profileId: "one", selectedAdAccounts: ["111"], provider: "hotmart" }));
    window.history.replaceState({}, "", `/onboarding?meta=${status}&profile=one`);
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    expect(await screen.findByRole("checkbox", { name: /Alice account/ })).toBeChecked();
  });
  it("selects a newly authorized different profile without carrying previous accounts", async () => {
    sessionStorage.setItem("trackvendas:onboarding:current-user", JSON.stringify({ step: 1, name: "Saved", profileId: "one", selectedAdAccounts: ["111"] }));
    window.history.replaceState({}, "", "/onboarding?meta=connected&profile=two");
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    expect(await screen.findByRole("checkbox", { name: /Bob account/ })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /Bob/ })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: /Alice account/ })).not.toBeInTheDocument();
  });
  it("ignores a late account response from the previous profile", async () => {
    let resolveFirst: (result: object) => void = () => {};
    const original = mocked.request.getMockImplementation()!;
    mocked.request.mockImplementation((body) => body.action === "discover-profile-accounts" && body.profileId === "one" ? new Promise((resolve) => { resolveFirst = resolve; }) : original(body));
    render(<MemoryRouter><OnboardingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Alice/ }));
    await waitFor(() => expect(mocked.request).toHaveBeenCalledWith(expect.objectContaining({ action: "discover-profile-accounts", profileId: "one" })));
    fireEvent.click(screen.getByRole("radio", { name: /Bob/ }));
    expect(await screen.findByRole("checkbox", { name: /Bob account/ })).not.toBeChecked();
    resolveFirst({ accounts: [{ externalId: "111", name: "Late Alice account", currency: "BRL" }] });
    await waitFor(() => expect(screen.queryByText("Late Alice account")).not.toBeInTheDocument());
  });
});
