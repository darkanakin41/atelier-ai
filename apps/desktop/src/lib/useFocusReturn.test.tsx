import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useFocusReturn } from "./useFocusReturn";

function Harness({ returnFocus }: { returnFocus?: () => void }) {
  const [open, setOpen] = useState(false);
  const focusReturn = useFocusReturn(returnFocus);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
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
  ["where it was", undefined, "Open"],
  ["where the caller wants it", () => document.getElementById("elsewhere")?.focus(), "Elsewhere"],
])("puts the focus back %s", async (_, returnFocus, name) => {
  const user = userEvent.setup();
  render(<Harness returnFocus={returnFocus} />);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("button", { name })).toHaveFocus());
});
