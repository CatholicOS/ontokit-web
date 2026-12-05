import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Comment, PullRequest } from "@/lib/api/pullRequests";
import type { RevisionCommit } from "@/lib/api/revisions";
import type { ProjectMember } from "@/lib/api/projects";

vi.mock("@/lib/api/pullRequests", () => ({ pullRequestsApi: {} }));
vi.mock("@/lib/api/revisions", () => ({ revisionsApi: { getDiff: vi.fn(async () => ({ files_changed: 0, changes: [] })) } }));

import { Byline } from "@/components/people/Byline";
import { WithheldNote } from "@/components/people/WithheldNote";
import { PRListItem } from "@/components/pr/PRListItem";
import { PRCommentThread } from "@/components/pr/PRCommentThread";
import { CommitDetailView } from "@/components/revision/CommitDetailView";
import { MemberList } from "@/components/projects/member-list";

const FORBIDDEN = /undefined|null|Unknown/;

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  id: "p1", project_id: "proj", pr_number: 7, title: "Add Person", source_branch: "feat", target_branch: "main",
  status: "open", author_id: "u1", author: { id: "u1", name: "Ada Lovelace" }, github_sync_status: "not_synced",
  created_at: "2026-12-01T00:00:00Z", commits_ahead: 1, ...over,
} as unknown as PullRequest);

describe("Byline", () => {
  it("shows a name and omits itself when the name is withheld", () => {
    const { container, rerender } = render(<Byline name="Ada" />);
    expect(screen.getByText("Ada")).toBeDefined();
    rerender(<Byline name={null} />);
    expect(container.textContent).toBe("");
  });
});

describe("WithheldNote", () => {
  it("tells the reader how to see who", () => {
    render(<WithheldNote />);
    expect(screen.getByText("Sign in as a project member to see who.")).toBeDefined();
  });
});

describe("PRListItem", () => {
  it("shows the author to members", () => {
    render(<PRListItem pr={pr()} projectId="proj" />);
    expect(screen.getByText("Ada Lovelace")).toBeDefined();
  });
  it("omits the byline and still shows title and date for withheld readers", () => {
    const { container } = render(<PRListItem pr={pr({ author_id: null, author: null })} projectId="proj" />);
    expect(screen.getByText("Add Person")).toBeDefined();
    expect(container.textContent).toMatch(/opened/);
    expect(container.textContent).not.toMatch(FORBIDDEN);
  });
});

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1", pull_request_id: "p1", author_id: "u1", author: { id: "u1", name: "Ada Lovelace" },
  body: "Looks good", created_at: "2026-12-01T00:00:00Z", replies: [], ...over,
});
const thread = (comments: Comment[], currentUserId?: string) => (
  <PRCommentThread projectId="proj" prNumber={7} accessToken="t" currentUserId={currentUserId}
    comments={comments} onCommentsChange={vi.fn()} />
);

describe("PRCommentThread", () => {
  const withheld = comment({
    author_id: null, author: null,
    replies: [comment({ id: "c2", author_id: null, author: null, body: "Agreed" })],
  });
  it("keeps names for members", () => {
    render(thread([comment()], "u2"));
    expect(screen.getAllByText("Ada Lovelace").length).toBeGreaterThan(0);
  });
  it("renders withheld comments and replies with bodies, no names, and no edit controls", () => {
    const { container } = render(thread([withheld], undefined));
    expect(screen.getByText("Looks good")).toBeDefined();
    expect(screen.getByText("Agreed")).toBeDefined();
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(screen.queryByTitle("Edit")).toBeNull();
  });
});

const commit = (over: Partial<RevisionCommit> = {}): RevisionCommit => ({
  hash: "abc123def456", short_hash: "abc123d", message: "Add class", author_name: "Test User",
  author_email: "test@example.com", timestamp: "2026-12-01T00:00:00Z", parent_hashes: [], ...over,
});

describe("CommitDetailView", () => {
  it("shows name and email to members", () => {
    render(<CommitDetailView projectId="proj" commits={[]} onBack={vi.fn()} commit={commit()} />);
    expect(screen.getByText("Test User")).toBeDefined();
    expect(screen.getByText("test@example.com")).toBeDefined();
  });
  it("omits the author block, with no empty mail line, when withheld", () => {
    const { container } = render(<CommitDetailView projectId="proj" commits={[]} onBack={vi.fn()} commit={commit({ author_name: null, author_email: null })} />);
    expect(screen.getByText("Add class")).toBeDefined();
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});

describe("MemberList", () => {
  const props = { currentUserId: "u1", currentUserRole: "viewer" as const, onUpdateRole: vi.fn(), onRemove: vi.fn() };
  it("explains an empty list behind a non-zero count instead of implying nobody joined", () => {
    render(<MemberList {...props} members={[]} total={3} />);
    expect(screen.getByText("3 members")).toBeDefined();
    expect(screen.getByText("Sign in as a project member to see who.")).toBeDefined();
  });
  it("shows no note when members are listed", () => {
    const member = { id: "m1", user_id: "u1", role: "owner", user: { id: "u1", name: "Ada" }, created_at: "2026-12-01T00:00:00Z" } as unknown as ProjectMember;
    render(<MemberList {...props} members={[member]} total={1} />);
    expect(screen.queryByText(/Sign in as a project member/)).toBeNull();
  });
});
