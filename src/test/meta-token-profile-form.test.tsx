import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MetaTokenProfileForm } from "../components/MetaTokenProfileForm";
const request = vi.hoisted(() => vi.fn());
vi.mock("../lib/meta-profiles", () => ({ metaProfileRequest: request }));
afterEach(() => { cleanup(); request.mockReset(); sessionStorage.clear(); });
describe("manual Meta profile credentials", () => {
  it("does not apply a late result to another dashboard after the form unmounts", async () => {
    let resolve: (value: unknown) => void = () => {};
    request.mockReturnValue(new Promise((done) => { resolve = done; }));
    const onSaved = vi.fn();
    const { unmount } = render(<MetaTokenProfileForm onSaved={onSaved} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Nome do perfil"), { target: { value: "Saved profile" } });
    fireEvent.change(screen.getByLabelText("Token de acesso Meta"), { target: { value: "test-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar e salvar perfil" }));
    unmount();
    resolve({ profile: { id: "old-project-profile" }, existing: false });
    await new Promise((done) => setTimeout(done, 0));
    expect(onSaved).not.toHaveBeenCalled();
  });
  it("masks the token, clears it during validation, blocks repeated submits and never stores it", async () => {
    let resolve: (value: unknown) => void = () => {};
    request.mockReturnValue(new Promise((done) => { resolve = done; }));
    const onSaved = vi.fn();
    render(<MetaTokenProfileForm onSaved={onSaved} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Nome do perfil"), { target: { value: "Other profile" } });
    const token = screen.getByLabelText("Token de acesso Meta");
    expect(token).toHaveAttribute("type", "password");
    expect(token).toHaveAttribute("autocomplete", "new-password");
    fireEvent.change(token, { target: { value: "test-secret-credential" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar e salvar perfil" }));
    expect(token).toHaveValue("");
    expect(screen.getByRole("button", { name: "Validando e salvando…" })).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ action: "save-token-profile", name: "Other profile", token: "test-secret-credential" });
    expect(sessionStorage.length).toBe(0);
    resolve({ profile: { id: "manual", name: "Other profile", authorization_method: "token", dashboards: [] }, existing: false });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "manual" }), false));
  });
  it("renews only the requested profile and clears a rejected credential", async () => {
    request.mockRejectedValue(new Error("Token não verificável pela Meta."));
    render(<MetaTokenProfileForm profile={{ id: "bound-profile", name: "Saved name", status: "connected", expires_at: null, dashboards: [] }} onSaved={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Token de acesso Meta"), { target: { value: "rejected-test-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar e salvar perfil" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Token não verificável pela Meta.");
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ profileId: "bound-profile" }));
    expect(screen.getByLabelText("Token de acesso Meta")).toHaveValue("");
  });
});
