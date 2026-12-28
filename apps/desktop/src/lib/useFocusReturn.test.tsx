import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useFocusReturn } from "./useFocusReturn";

function Harness({ fallback, openerStays }: { fallback?: () => void; openerStays: boolean }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const focusReturn = useFocusReturn(fallback);
  return (
    <>
      {(openerStays || !used) && <button onClick={() => { setOpen(true); setUsed(true); }}>Open</button>}
      <button id="elsewhere">Elsewhere</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined} {...focusReturn}>
          <DialogTitle>Dialog</DialogTitle>
        </DialogContent>
      </Dialog>
    </>
  );
}

it.each([
  ["where it was", true, "Open"],
  ["to the fallback when that is gone", false, "Elsewhere"],
])("puts the focus back %s", async (_, openerStays, name) => {
  const user = userEvent.setup();
  render(<Harness openerStays={openerStays} fallback={() => document.getElementById("elsewhere")?.focus()} />);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("button", { name })).toHaveFocus());
});
