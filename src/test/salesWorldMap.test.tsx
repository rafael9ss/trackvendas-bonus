import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SalesWorldMap } from "../components/SalesWorldMap";
import { demoOrders } from "../data/demo";
import type { Order } from "../types";

afterEach(cleanup);
const order = (id: string, countryCode?: string): Order => ({ ...demoOrders[0], id, countryCode, status: "approved" });

describe("SalesWorldMap interaction", () => {
  it("shows counts on keyboard focus and on touch/click, and updates when filters change", () => {
    const { container, rerender } = render(<SalesWorldMap orders={[order("a", "BR"), order("b", "BR"), order("c", "US")]}/>);
    const marker = container.querySelector<SVGGElement>('.sales-world__marker[aria-label="Brasil: 2 vendas"]')!;
    fireEvent.pointerOver(marker, { pointerType: "mouse" });
    expect(within(screen.getByRole("tooltip")).getByText("2 vendas")).toBeInTheDocument();
    fireEvent.pointerOut(marker, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.focus(marker);
    expect(within(screen.getByRole("tooltip")).getByText("2 vendas")).toBeInTheDocument();
    fireEvent.keyDown(marker, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Estados Unidos: 1 venda" })[1]);
    expect(within(screen.getByRole("tooltip")).getByText("Estados Unidos")).toBeInTheDocument();
    rerender(<SalesWorldMap orders={[order("a", "BR")]}/>);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Estados Unidos: 1 venda" })).not.toBeInTheDocument();
  });
  it("shows empty and unknown-country states without fabricating a marker", () => {
    const { container, rerender } = render(<SalesWorldMap orders={[]}/>);
    expect(screen.getByText("Sem vendas aprovadas neste período")).toBeInTheDocument();
    expect(container.querySelectorAll(".sales-world__marker")).toHaveLength(0);
    rerender(<SalesWorldMap orders={[order("a")]}/>);
    expect(screen.getByText("País ainda não informado")).toBeInTheDocument();
    expect(screen.getByText("País não informado")).toBeInTheDocument();
    expect(container.querySelectorAll(".sales-world__marker")).toHaveLength(0);
  });
});
