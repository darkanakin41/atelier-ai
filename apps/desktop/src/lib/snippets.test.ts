import { describe, expect, it } from "vitest";
import { toSingleLine } from "@/lib/terminalInput";
import type { Project } from "@/store/projects";
import type { Snippet } from "@/store/snippets";
import { fillSnippet, snippetProject, snippetText, snippetVariables, snippetsForProject, sortSnippets } from "./snippets";

const fill = (text: string, values: Record<string, string> = {}) => fillSnippet(text, new Map(Object.entries(values)));
const snippet = (id: string, over: Partial<Snippet> = {}): Snippet => ({ id, name: id, text: "x", createdAt: 0, ...over });
const project = (id: string): Project => ({ id, name: id, folders: [], defaultAgentId: "claude", createdAt: 0 });

describe("snippetVariables", () => {
  it("lists each variable once, in the order of the text", () => {
    expect(snippetVariables("{{b}} {{a-1}} {{b}} {{réf_2}} {{constructor}}")).toEqual(["b", "a-1", "réf_2", "constructor"]);
  });

  it("ignores anything else in braces", () => {
    expect(snippetVariables("{a} {{}} {{ a }} {{a b}} {{a.b}} {{a}")).toEqual([]);
  });
});

describe("fillSnippet", () => {
  it("marks the values, and shows the name of a variable without one", () => {
    expect(fill("On {{branch}}, {{ticket}}.", { branch: "main" })).toEqual([
      { text: "On " },
      { text: "main", variable: true },
      { text: ", " },
      { text: "ticket", variable: true },
      { text: "." },
    ]);
  });

  it("does not expand a value again", () => {
    expect(snippetText(fill("{{a}} {{b}}", { a: "{{b}}", b: "$& $1" }))).toBe("{{b}} $& $1");
  });

  it("does not take a name from the prototype of an object", () => {
    expect(snippetText(fill("{{constructor}} {{__proto__}}"))).toBe("constructor __proto__");
  });

  it("leaves anything else in braces as typed", () => {
    expect(snippetText(fill("{a} {{ a }} {{a.b}}", { a: "no" }))).toBe("{a} {{ a }} {{a.b}}");
  });

  it.each([
    ["one\n\n  two\r\nthree\r", {}],
    ["{{a}} {{b}}\n{{a}}", { a: "1", b: "2" }],
    ["a\n{{blank}}\nb", { blank: " " }],
    ["{{a}}\nx", { a: "two\nlines\r" }],
    ["tab\there \x1b[31mred\x07", {}],
    ["\x1b[200~x\x1b[201~", {}],
    ["\x1b[20{{a}}rm", { a: "1~" }],
    ["\n\n", {}],
  ])("is the line that pasteIntoSession writes: %j", (text, values: Record<string, string>) => {
    const whole = text.replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]);
    expect(snippetText(fill(text, values))).toBe(toSingleLine(whole));
  });
});

describe("snippetProject", () => {
  it("is undefined for all projects and for a deleted project", () => {
    expect(snippetProject(snippet("s", { projectId: "p1" }), [project("p1")])?.id).toBe("p1");
    expect(snippetProject(snippet("s"), [project("p1")])).toBeUndefined();
    expect(snippetProject(snippet("s", { projectId: "gone" }), [project("p1")])).toBeUndefined();
  });
});

describe("the order of snippets", () => {
  it("puts the most recently used first, then the others by name", () => {
    const list = [snippet("b"), snippet("old", { lastUsedAt: 1 }), snippet("a"), snippet("new", { lastUsedAt: 2 })];
    expect(sortSnippets(list).map((s) => s.id)).toEqual(["new", "old", "a", "b"]);
  });

  it("separates the active project from all projects, and leaves out the other projects", () => {
    const list = [
      snippet("mine", { projectId: "p1" }),
      snippet("other", { projectId: "p2" }),
      snippet("orphan", { projectId: "gone" }),
      snippet("shared"),
    ];
    const projects = [project("p1"), project("p2")];
    const ids = (projectId?: string) => {
      const { own, shared } = snippetsForProject(list, projects, projectId);
      return [own.map((s) => s.id), shared.map((s) => s.id)];
    };
    expect(ids("p1")).toEqual([["mine"], ["orphan", "shared"]]);
    expect(ids(undefined)).toEqual([[], ["orphan", "shared"]]);
  });
});
