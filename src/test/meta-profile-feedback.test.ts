import { afterEach, describe, expect, it, vi } from "vitest";
import { metaProfileStatus, takeMetaCallback, type MetaProfile } from "../lib/meta-profiles";
const profile: MetaProfile = { id: "profile-one", name: "Profile", status: "connected", expires_at: null, dashboards: [] };
afterEach(() => { vi.useRealTimers(); window.history.replaceState({}, "", "/"); });
describe("saved Meta profile feedback", () => {
  it("does not describe an expired authorization as reusable", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-08T12:00:00Z"));
    expect(metaProfileStatus({ ...profile, expires_at: "2026-10-07T12:00:00Z" })).toBe("Autorização expirada");
    expect(metaProfileStatus(profile)).toBe("Autorização salva");
    expect(metaProfileStatus({ ...profile, legacy: true })).toBe("Pendente de verificação");
  });
  it("consumes OAuth state once and keeps unrelated URL parameters", () => {
    window.history.replaceState({}, "", "/onboarding?meta=existing&profile=profile-one&message=access_token_sensitive&other=value#step");
    expect(takeMetaCallback()).toEqual({ status: "existing", profileId: "profile-one" });
    expect(window.location.search).toBe("?other=value");
    expect(window.location.hash).toBe("#step");
    expect(takeMetaCallback()).toBeNull();
  });
});
