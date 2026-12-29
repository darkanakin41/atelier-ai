import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatQuestionCard } from "./ChatQuestionCard";

const option = (label: string) => ({ label, description: label });
const request = {
  type: "questionRequested" as const,
  id: "q",
  questions: [
    { question: "Drink?", header: "", multiSelect: false, options: [option("Tea"), option("Coffee")] },
    { question: "Extras?", header: "", multiSelect: true, options: [option("Milk"), option("Sugar")] },
  ],
};

it("needs an answer to each question and keeps several choices apart", async () => {
  const onAnswer = vi.fn();
  render(<ChatQuestionCard agent="Claude" request={request} onAnswer={onAnswer} />);
  const submit = screen.getByRole("button", { name: "Answer" });
  await userEvent.click(screen.getByRole("radio", { name: "Tea" }));
  expect(submit).toBeDisabled();
  await userEvent.click(screen.getByRole("checkbox", { name: "Milk" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Sugar" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Milk" }));
  await userEvent.type(screen.getByLabelText("Other answer: Extras?"), "Honey");
  await userEvent.click(submit);
  expect(onAnswer).toHaveBeenCalledWith({ type: "answers", answers: [["Tea"], ["Sugar", "Honey"]] });
});

it("replaces a single choice with a written answer, and can be skipped", async () => {
  const onAnswer = vi.fn();
  render(<ChatQuestionCard agent="Claude" request={{ ...request, questions: [request.questions[0]] }} onAnswer={onAnswer} />);
  await userEvent.click(screen.getByRole("radio", { name: "Tea" }));
  await userEvent.type(screen.getByLabelText("Other answer: Drink?"), "Water");
  expect(screen.getByRole("radio", { name: "Tea" })).not.toBeChecked();
  await userEvent.click(screen.getByRole("button", { name: "Answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Skip" }));
  expect(onAnswer.mock.calls).toEqual([[{ type: "answers", answers: [["Water"]] }], [{ type: "deny" }]]);
});
