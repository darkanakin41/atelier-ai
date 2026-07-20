import type { Provider } from "@atelier/shared";
import { GitLabBoardForm } from "./GitLabBoardForm";
import { JiraBoardForm } from "./JiraBoardForm";
import { GitHubBoardForm } from "./GitHubBoardForm";

type Query = Record<string, unknown>;

// Routes to the per-provider query builder for a board's connection.
export function QueryForm({
  provider,
  value,
  onChange,
}: {
  provider: Provider;
  value: Query;
  onChange: (next: Query) => void;
}) {
  switch (provider) {
    case "gitlab":
      return <GitLabBoardForm value={value} onChange={onChange} />;
    case "jira":
      return <JiraBoardForm value={value} onChange={onChange} />;
    case "github":
      return <GitHubBoardForm value={value} onChange={onChange} />;
  }
}
