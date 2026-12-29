import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatQuestionCard } from "./ChatQuestionCard";

const option = (label: string) => ({ label, description: label });
const request = {
  type: "questionRequested" as const,
  id: "q",
  intro: null,
  questions: [
    { question: "Drink?", header: "", multiSelect: false, required: true, custom: true, options: [option("Tea"), option("Coffee")] },
    { question: "Extras?", header: "", multiSelect: true, required: true, custom: true, options: [option("Milk"), option("Sugar")] },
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

it("says who asks, and lets the user leave an optional question open", async () => {
  const onAnswer = vi.fn();
  const [drink, extras] = request.questions;
  const questions = [{ ...drink, custom: false }, { ...extras, required: false }];
  render(<ChatQuestionCard agent="OpenCode" request={{ ...request, intro: "tracker is requesting input", questions }} onAnswer={onAnswer} />);
  expect(screen.getByText("tracker is requesting input")).toBeInTheDocument();
  expect(screen.queryByLabelText("Other answer: Drink?")).not.toBeInTheDocument();
  expect(screen.getByText("(optional)")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "Tea" }));
  await userEvent.click(screen.getByRole("button", { name: "Answer" }));
  expect(onAnswer).toHaveBeenCalledWith({ type: "answers", answers: [["Tea"], []] });
});
