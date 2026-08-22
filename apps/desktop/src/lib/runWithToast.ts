import { toast } from "sonner";

export async function runWithToast(
  action: () => Promise<void>,
  successMessage: string,
  errorMessage: string,
): Promise<boolean> {
  try {
    await action();
    toast.success(successMessage);
    return true;
  } catch (e) {
    console.error(e);
    toast.error(errorMessage);
    return false;
  }
}
