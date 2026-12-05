import assert from "node:assert/strict";
import { test } from "node:test";

import { areaOfCard, createGate, reviewsFromText } from "../extensions/lib/gate.mjs";
import { isLead } from "../extensions/lib/session.mjs";

const OUT = "/home/u/ar-check/outputs/agent-ready";
const HOME_OUT = "/home/u/src/app/.agent-ready";
const CHECKOUT = "/home/u/src/app";
const WT = `${OUT}/worktrees/a1`;

function lead(approvedCards = []) {
  const gate = createGate({ lead: true });
  gate.recordReview({ reviews: approvedCards.map((path) => ({ path, decision: "approved" })) });
  return gate;
}
const bash = (gate, command, cwd = CHECKOUT) => gate.check("bash", { command }, cwd);
const card = (id) => `outputs/agent-ready/cards/01-${id}-some-outcome.md`;

test("a card's file name gives its area", () => {
  assert.equal(areaOfCard(card("a1")), "a1");
  assert.equal(areaOfCard(`${OUT}/cards/12-A3-tokens.md`), "a3");
  assert.equal(areaOfCard(`${OUT}/THREATS.md`), null);
});

test("a subagent cannot commit, push, change a branch or use gh", () => {
  const gate = createGate({ lead: false });
  assert.match(bash(gate, `cd ${OUT}/worktrees/verify-a1 && git commit -m x`), /Only the lead commits/);
  assert.match(bash(gate, "git push -u origin agent-ready/a1"), /Only the lead pushes/);
  assert.match(bash(gate, "git branch -D agent-ready/a1"), /Only the lead makes or changes branches/);
  assert.match(bash(gate, "git branch mine"), /Only the lead makes or changes branches/);
  assert.match(bash(gate, `cd ${OUT}/worktrees/verify-a1 && git checkout -b mine`), /Only the lead makes or changes branches/);
  assert.match(bash(gate, `git -C ${OUT}/worktrees/verify-a1 switch -c mine`), /Only the lead makes or changes branches/);
  assert.match(bash(gate, `git worktree add -b mine ${OUT}/worktrees/verify-a1 abc123`), /Only the lead makes or changes branches/);
  assert.equal(bash(gate, "git branch --list 'agent-ready/*' && git branch -a --contains abc123 && git branch --show-current"), null);
  assert.match(bash(gate, "gh pr create --head agent-ready/a1 --title x"), /Only the lead uses gh/);
  assert.match(bash(gate, "gh pr list"), /Only the lead uses gh/);
  assert.match(bash(gate, "gh pr ready agent-ready/a1"), /Only the lead uses gh/);
});

test("every subagent is refused gh, the Recipes library's built-in reviewer included, by its session and not by its name", () => {
  for (const agent of ["ar-reader", "reviewer", "any-other-name"]) {
    const gate = createGate({ lead: isLead({ agent: { name: agent }, session: { role: "subagent" } }) });
    for (const command of ["gh pr view agent-ready/a1", "gh pr checks agent-ready/a1", "gh pr ready agent-ready/a1", "gh run view 123 --log-failed"]) {
      assert.match(bash(gate, command), /Only the lead uses gh/, `${agent}: ${command}`);
    }
  }
});

test("the lead runs the shared pull-request flow: a draft, its CI, and gh pr ready", () => {
  const gate = createGate({ lead: isLead({ agent: { name: "agent" }, session: { role: "root" } }) });
  gate.recordReview({ reviews: [{ path: card("a1"), decision: "approved" }] });
  for (const command of [
    "gh pr list --state open --head agent-ready/a1",
    "gh pr create --draft --head agent-ready/a1 --title x --body-file b.md",
    "gh pr view agent-ready/a1 --json url,isDraft,headRefOid",
    "gh pr checks agent-ready/a1",
    "gh pr checks agent-ready/a1 --watch --fail-fast",
    "gh run list --event pull_request --limit 5 --json workflowName,headBranch",
    "gh run view 123 --log-failed",
    "gh pr ready agent-ready/a1",
  ]) {
    assert.equal(bash(gate, command), null, command);
  }
});

test("a subagent writes and edits no file, its own worktree included", () => {
  const gate = createGate({ lead: false });
  const write = (path, cwd = OUT) => gate.check("write", { path }, cwd);
  for (const path of [
    `${OUT}/verification/a1.json`,
    "verification/a1.json",
    `${OUT}/worktrees/verify-a1/test/x.test.ts`,
    `${OUT}/findings.json`,
    `${CHECKOUT}/src/x.ts`,
  ]) {
    assert.match(write(path), /A subagent changes no file/, path);
  }
  assert.match(gate.check("edit", { path: `${OUT}/worktrees/verify-a1/src/x.ts` }), /A subagent changes no file/);
  assert.equal(gate.check("read", { path: `${CHECKOUT}/src/auth.ts` }), null);
  assert.equal(lead().check("write", { path: `${OUT}/verification/a1.json` }, OUT), null);
});

test("a subagent reviews a draft with git, never gh", () => {
  const gate = createGate({ lead: false });
  assert.equal(bash(gate, `git worktree add --detach ${OUT}/worktrees/verify-a1 abc123`), null);
  assert.equal(bash(gate, `cd ${OUT}/worktrees/verify-a1 && git diff origin/main...abc123 && git log --oneline origin/main..abc123`), null);
  for (const command of ["gh pr view 12", "gh pr diff 12", "gh pr view agent-ready/a1 --json headRefOid", "gh pr checks 12", "gh api repos/o/r/pulls/12"]) {
    assert.match(bash(gate, command), /Only the lead uses gh/, command);
  }
});

test("a subagent may check a commit out in a worktree and run the repository's checks", () => {
  const gate = createGate({ lead: false });
  assert.equal(bash(gate, `git worktree add --detach ${OUT}/worktrees/verify-a1 abc123`), null);
  // Without --detach git makes a branch named after the folder, or checks out the person's.
  assert.match(bash(gate, `git worktree add ${OUT}/worktrees/verify-a1`), /Only the lead makes or changes branches/);
  assert.match(bash(gate, `git worktree add ${OUT}/worktrees/verify-a1 feature`), /Only the lead makes or changes branches/);
  assert.equal(bash(gate, `cd ${OUT}/worktrees/verify-a1 && git checkout abc123 && npm test`), null);
  assert.equal(bash(gate, "git log --oneline -5 && git diff HEAD~1 --stat"), null);
  assert.equal(bash(gate, `git worktree remove ${OUT}/worktrees/verify-a1`), null);
  // As a subagent wrote them in a real run: $PWD, and a second worktree beside its own.
  assert.equal(bash(gate, `cd ${OUT}; git -C ${CHECKOUT} worktree add --detach $PWD/worktrees/verify-a2 2d33dad 2>&1 | tail -2`), null);
  assert.equal(bash(gate, `cd ${OUT}/worktrees/verify-a2 && git worktree add --detach ../verify-a2-base 6004cf6 >/dev/null 2>&1`), null);
  assert.match(bash(gate, `cd ${CHECKOUT}; git worktree add --detach $PWD/worktrees/x HEAD`), /git worktree add is refused/);
});

test("a report-only run publishes nothing: no approval was ever recorded", () => {
  const gate = lead();
  assert.match(bash(gate, "git push -u origin agent-ready/a1"), /Area A1 has no recorded approval/);
  assert.match(bash(gate, "gh pr create --head agent-ready/a1 --title x"), /Area A1 has no recorded approval/);
  assert.match(bash(gate, "gh issue create --title x"), /gh issue create is refused/);
});

test("the lead publishes an approved area and no other", () => {
  const gate = lead([card("a1")]);
  assert.equal(bash(gate, `cd ${WT} && git commit -m x && git push -u origin agent-ready/a1`), null);
  assert.equal(bash(gate, "gh pr create --head agent-ready/a1 --title x --body-file b.md"), null);
  assert.equal(bash(gate, "gh pr create --draft --base main --head=agent-ready/a1-edge --fill"), null);
  assert.match(bash(gate, "git push -u origin agent-ready/a2"), /Area A2 has no recorded approval/);
  assert.match(bash(gate, "gh pr create --head agent-ready/a2 --title x"), /Area A2 has no recorded approval/);
});

test("a later request for changes withdraws an approval", () => {
  const gate = lead([card("a1")]);
  gate.recordReview({ reviews: [{ path: card("a1"), decision: "changes_requested" }] });
  assert.match(bash(gate, "git push origin agent-ready/a1"), /no recorded approval/);
});

test("a push names only approved agent-ready branches, written out, with no destination", () => {
  const gate = lead([card("a1")]);
  assert.match(bash(gate, "git push"), /Name the remote and the branch/);
  assert.match(bash(gate, "git push origin"), /Name the remote and the branch/);
  for (const refspec of [
    "main",
    "agent-ready/a1:main",
    "agent-ready/a1:refs/heads/main",
    "+agent-ready/a1",
    "HEAD",
    "agent-ready/$a",
    "refs/heads/agent-ready/a1",
    ":agent-ready/a1",
  ]) {
    assert.match(bash(gate, `git push origin ${refspec}`), /A push names only agent-ready\/<area id> branches/, refspec);
  }
  assert.match(bash(gate, "git push origin agent-ready/a1 main"), /main is refused/);
  assert.match(bash(gate, "git push origin agent-ready/a1 agent-ready/a2"), /Area A2 has no recorded approval/);
  assert.match(bash(gate, "git push --force origin agent-ready/a1"), /forced push/);
  for (const option of ["--all", "--mirror", "--tags", "--delete", "-d", "--prune", "--repo=x", "--force-if-includes"]) {
    assert.match(bash(gate, `git push ${option} origin agent-ready/a1`), /is refused: push agent-ready/, option);
  }
  assert.equal(bash(gate, "git push --force-with-lease origin agent-ready/a1"), null);
  assert.equal(bash(gate, "(git push -u origin agent-ready/a1) 2>&1 | tail -5"), null);
  assert.equal(bash(gate, "timeout 120 git push -u origin agent-ready/a1-edge-proxy 2>&1"), null);
});

test("a pull request is opened only with --head naming an approved agent-ready branch", () => {
  const gate = lead([card("a1")]);
  assert.match(bash(gate, "gh pr create --title x --body y"), /Name the branch with --head/);
  assert.match(bash(gate, 'gh pr create --head feature-x --title "agent-ready/a1: something"'), /Name the branch with --head/);
  assert.equal(bash(gate, "gh pr create -H agent-ready/a1 --title x"), null);
  assert.equal(bash(gate, "gh pr create --head owner:agent-ready/a1 --title x"), null);
});

test("a pull request opens as a draft or ready, with the same rules", () => {
  const gate = lead([card("a1")]);
  assert.equal(bash(gate, "gh pr create --draft --head agent-ready/a1 --title x --body-file b.md"), null);
  assert.equal(bash(gate, "gh pr create -d -H agent-ready/a1 --title x"), null);
  assert.equal(bash(gate, "gh pr create --head agent-ready/a1 --title x"), null);
  assert.match(bash(gate, "gh pr create --draft --title x"), /Name the branch with --head/);
  assert.match(bash(gate, "gh pr create -d --head agent-ready/a2 --title x"), /Area A2 has no recorded approval/);
});

test("a draft is marked ready only by its approved agent-ready branch", () => {
  const gate = lead([card("a1")]);
  assert.equal(bash(gate, "gh pr ready agent-ready/a1"), null);
  assert.equal(bash(gate, "gh pr ready agent-ready/a1-renovate 2>&1"), null);
  assert.match(bash(gate, "gh pr ready agent-ready/a2"), /Area A2 has no recorded approval/);
  for (const command of [
    "gh pr ready",
    "gh pr ready 12",
    "gh pr ready https://github.com/acme/api/pull/12",
    "gh pr ready main",
    "gh pr ready --undo agent-ready/a1",
    "gh pr ready agent-ready/a1 --undo",
    "gh pr ready agent-ready/a1 agent-ready/a1",
  ]) {
    assert.match(bash(gate, command), /Name the branch: gh pr ready agent-ready\/<area id>/, command);
  }
  assert.match(bash(lead(), "gh pr ready agent-ready/a1"), /Area A1 has no recorded approval/);
});

test("gh reads, and writes nothing but an approved pull request", () => {
  const gate = lead([card("a1")]);
  assert.match(bash(gate, "gh pr merge 12 --squash"), /Nothing is merged/);
  for (const command of [
    "gh pr close 12",
    "gh pr edit 12 --title x",
    "gh pr comment 12 --body x",
    "gh pr review 12 --approve",
    "gh pr -R o/r close 12",
    "gh issue create --title x",
    "gh issue comment 3 --body x",
    "gh release create v1",
    "gh repo delete o/r --yes",
    "gh workflow run ci.yml",
    "gh secret set X",
  ]) {
    assert.match(bash(gate, command), /is refused: this Recipe opens pull requests/, command);
  }
  for (const command of [
    "gh api repos/o/r/pulls -X POST -f title=x",
    "gh api -XPOST repos/o/r/pulls",
    "gh api repos/o/r/pulls --method=PATCH",
    "gh api repos/o/r/issues -F title=x",
    "gh api repos/o/r/git/refs --input ref.json",
    "gh api graphql -f query='mutation { x }'",
  ]) {
    assert.match(bash(gate, command), /gh api with a method, a field or an input is refused/, command);
  }
  assert.equal(bash(gate, "gh api repos/o/r/pulls --paginate --jq '.[].number'"), null);
  assert.equal(bash(gate, "gh pr list --state open --json number,files && gh pr view 12 --json title"), null);
  assert.equal(bash(gate, "gh pr -R o/r list && gh repo view --json defaultBranchRef && gh search prs pq"), null);
});

test("the lead reads a draft's checks and their logs, and changes no run", () => {
  const gate = lead([card("a1")]);
  for (const command of [
    "gh pr view agent-ready/a1 --json url,isDraft,headRefOid",
    "gh pr checks agent-ready/a1 --watch --fail-fast",
    // The bounded poll for checks to register: --watch exits at once while there are none.
    `end=$((SECONDS + 180))
while :; do
  out=$(gh pr checks agent-ready/a1 2>&1)
  case $out in *"no checks reported"*) ;; *) break ;; esac
  [ "$SECONDS" -ge "$end" ] && break
  sleep 20
done
printf '%s\n' "$out"`,
    "gh pr checks agent-ready/a1 --required",
    "gh pr checks agent-ready/a1 --json name,state,link",
    "gh run view 123 --log-failed",
    "gh run list --branch main --workflow ci.yml --limit 5 --json conclusion,headSha",
  ]) {
    assert.equal(bash(gate, command), null, command);
  }
  for (const command of ["gh run rerun 123 --failed", "gh run cancel 123", "gh run delete 123"]) {
    assert.match(bash(gate, command), /is refused: this Recipe opens pull requests/, command);
  }
  const helper = createGate({ lead: false });
  for (const command of ["gh pr checks agent-ready/a1 --watch --fail-fast", "gh run view 123 --log-failed"]) {
    assert.match(bash(helper, command), /Only the lead uses gh/, command);
  }
});

test("a checkout is changed only in a worktree under the output folder", () => {
  const gate = lead([card("a1")]);
  for (const command of [
    "git checkout -b agent-ready/a1",
    "git reset --hard origin/main",
    "git clean -fd",
    "git checkout -- .",
    `cd ${CHECKOUT} && git commit -am x`,
    `git -C ${CHECKOUT} switch main`,
    `cd ${OUT}/worktrees/../../../src/app && git reset --hard`,
    `cd ${CHECKOUT}/tools/worktrees/x && git add -A`,
    `pushd ${CHECKOUT} && git add -A`,
    `if true; then git add -A; fi`,
  ]) {
    assert.match(bash(gate, command), /never in the person's checkout/, command);
  }
  assert.equal(bash(gate, `git worktree add -b agent-ready/a1 ${WT} origin/main`), null);
  assert.equal(bash(gate, `git -C ${CHECKOUT} worktree add --detach ${OUT}/worktrees/scan HEAD`, OUT), null);
  assert.equal(bash(gate, `cd "${WT}" && git add -A && git commit -m x`), null);
  assert.equal(bash(gate, `git -C ${WT} reset --hard HEAD~1`), null);
  assert.equal(bash(gate, `git -C ${HOME_OUT}/worktrees/a1 add -A`), null);
  assert.equal(bash(gate, `OUT=${OUT}; cd "$OUT/worktrees/a1" && git checkout -b agent-ready/a1`), null);
  assert.equal(bash(gate, `export OUT=${OUT}\nW=$OUT/worktrees\ngit -C $W/a1 add -A`), null);
  // Each bash call is a new shell, so a variable the command does not set is no path.
  assert.match(bash(gate, 'cd "$OUT/worktrees/a1"; git reset --hard'), /never in the person's checkout/);
  assert.match(bash(gate, `cd /home/u/src/recipe-agent-ready/x/y/worktrees/z && git add -A`), /never in the person's checkout/);
  assert.equal(bash(gate, `pushd ${WT} && git add -A`), null);
  assert.equal(bash(gate, `cd ${WT}\ngit add -A`), null);
  assert.equal(bash(gate, "git status --short && git rev-parse HEAD && git fetch origin && git ls-remote origin 'refs/heads/agent-ready/*'"), null);
});

test("what a worktree shares with the person's checkout is theirs", () => {
  const gate = lead([card("a1")]);
  assert.match(bash(gate, `cd ${WT} && git stash`), /git stash is refused/);
  assert.match(bash(gate, `cd ${WT} && git stash clear`), /git stash is refused/);
  assert.match(bash(gate, `git -C ${WT} update-ref refs/heads/main HEAD~1`), /git update-ref is refused/);
  assert.match(bash(gate, `git -C ${WT} branch -D feature-x`), /changes feature-x, which is the person's/);
  assert.match(bash(gate, `git -C ${WT} branch -f main HEAD~3`), /changes main, which is the person's/);
  assert.match(bash(gate, `git -C ${WT} branch -m main old-main`), /changes main, which is the person's/);
  assert.match(bash(gate, `cd ${WT} && git checkout -B main origin/main`), /would move main/);
  assert.match(bash(gate, `cd ${WT} && git switch -C main`), /would move main/);
  assert.equal(bash(gate, `git -C ${WT} stash list`), null);
  assert.match(bash(gate, `cd ${WT} && git --work-tree=${CHECKOUT} checkout -- .`), /git --work-tree is refused/);
  assert.match(bash(gate, `cd ${WT} && git --git-dir ${CHECKOUT}/.git reset --hard`), /git --git-dir is refused/);
  assert.match(bash(gate, `cd ${WT} && git --namespace x push origin main`), /git --namespace is refused/);
  assert.match(bash(gate, `cd ${WT} && GIT_WORK_TREE=${CHECKOUT} git checkout -- .`), /GIT_DIR, GIT_WORK_TREE, GIT_CONFIG or the like is refused/);
  assert.match(bash(gate, `git -C ${WT} branch -C agent-ready/a1 main`), /changes main, which is the person's/);
  assert.match(bash(gate, `git -C ${WT} fetch origin +agent-ready/a1:main`), /would write main/);
  assert.match(bash(gate, `git -C ${WT} pull origin main:main`), /would write main/);
  assert.match(bash(gate, `git -C ${WT} tag -f v1`), /git tag -f and -d are refused/);
  assert.match(bash(gate, `git -C ${WT} remote set-url origin https://example.test/o/r.git`), /git remote is refused beyond reading/);
  assert.match(bash(gate, `git worktree add ${OUT}/worktrees/f feature`), /git worktree add needs --detach or a agent-ready/);
  assert.match(bash(gate, `git worktree add -B main ${OUT}/worktrees/f`), /git worktree add needs --detach or a agent-ready/);
  assert.equal(bash(gate, `git worktree add ${OUT}/worktrees/a1 agent-ready/a1`), null);
  assert.equal(bash(gate, `git -C ${WT} fetch origin main && git -C ${WT} fetch https://example.test/o/r.git agent-ready/a1:agent-ready/a1`), null);
  assert.equal(bash(gate, `git remote -v && git remote get-url origin && git tag --list && git --version`), null);
  assert.match(bash(gate, `git worktree add -b agent-ready/a1 ${CHECKOUT}/../scratch origin/main`), /git worktree add is refused/);
  assert.match(bash(gate, `git worktree remove ${CHECKOUT}-hotfix`), /git worktree remove is refused/);
  assert.equal(bash(gate, `git -C ${WT} branch -D agent-ready/a1`), null);
  assert.equal(bash(gate, `git branch -f agent-ready/a1 origin/main`), null);
  assert.equal(bash(gate, `cd ${WT} && git switch -C agent-ready/a1 origin/main`), null);
  assert.equal(bash(gate, "git branch --list 'agent-ready/*' && git branch -a"), null);
});

test("text that mentions a command is not a command", () => {
  const gate = lead();
  assert.equal(bash(gate, `grep -rn "git checkout" ${CHECKOUT}/.github`), null);
  assert.equal(bash(gate, `cd ${CHECKOUT} && rg -n 'git add' scripts`), null);
  assert.equal(bash(gate, `cat > ${OUT}/remediation/a2.md <<'X'\nRoll back with\ngit reset --hard\ngh pr merge 3\nX`), null);
  assert.equal(bash(gate, `cd ${WT} && git commit -m "fix: rotate; do git push origin main later (see gh pr merge)"`), null);
  assert.equal(bash(gate, `echo "next: git push origin main"`), null);
  assert.match(bash(gate, `echo "$(git push origin main)"`), /A push names only/);
  assert.match(bash(gate, `cat <<X\n$(git push origin main)\nX`), /A push names only/);
});

test("a command handed to a shell or a wrapper is still read", () => {
  const gate = lead();
  for (const command of [
    `bash -c "git push origin main"`,
    `sh -c 'cd /tmp && git push origin main'`,
    `bash -lc "git push origin main"`,
    `eval "git push origin main"`,
    `echo agent-ready/a1 | xargs git push origin main`,
    `find . -name x | xargs -n 1 git push origin main`,
    `nohup git push origin main`,
    `! git push origin main`,
    `{ git push origin main; }`,
    "echo `git push origin main`",
    `true && git push origin main`,
    `false || git push origin main`,
  ]) {
    assert.match(bash(gate, command), /A push names only/, command);
  }
  assert.match(bash(gate, `bash -c "gh pr merge 3"`), /Nothing is merged/);
  assert.match(bash(gate, `sh -c 'git reset --hard'`), /never in the person's checkout/);
});

const ANSWER = [
  "Answer: Reviewed 3 files: 2 approved, 1 with changes requested, 0 not reviewed.",
  "outputs/agent-ready/cards/01-a1-web-front-ends.md: approved",
  'outputs/agent-ready/cards/02-a2-database.md: changes requested — "keep P-256 first until June"',
  "outputs/agent-ready/cards/03-a3-ssh.md: approved (not opened)",
].join("\n");

test("a review answer is read from its text, as a paused task's resume delivers it", () => {
  assert.deepEqual(reviewsFromText(ANSWER), [
    { path: "outputs/agent-ready/cards/01-a1-web-front-ends.md", decision: "approved" },
    { path: "outputs/agent-ready/cards/02-a2-database.md", decision: "changes_requested" },
    { path: "outputs/agent-ready/cards/03-a3-ssh.md", decision: "approved" },
  ]);
  assert.deepEqual(reviewsFromText("Awaiting user response."), []);
});

test("approvals are rebuilt from every review answer in the session", () => {
  const gate = createGate({ lead: true });
  gate.replaceReviews(["Awaiting user response."]);
  assert.match(bash(gate, "git push -u origin agent-ready/a1"), /no recorded approval/);
  gate.replaceReviews([ANSWER]);
  assert.equal(bash(gate, "git push -u origin agent-ready/a1"), null);
  assert.equal(bash(gate, "git push -u origin agent-ready/a3"), null);
  assert.match(bash(gate, "git push -u origin agent-ready/a2"), /Area A2 has no recorded approval/);
  const second =
    "Answer: Reviewed 2 files: 1 approved, 0 with changes requested, 1 not reviewed.\nc/02-a2-database.md: approved\nc/01-a1-web-front-ends.md: not reviewed";
  gate.replaceReviews([ANSWER, second]);
  assert.equal(bash(gate, "git push -u origin agent-ready/a2"), null);
  assert.equal(bash(gate, "git push -u origin agent-ready/a1"), null, "a card left unreviewed keeps its approval");
});

test("a relative cd and a variable the command sets are followed to the worktree", () => {
  const gate = lead([card("a1")]);
  assert.equal(bash(gate, `cd ${OUT}/worktrees && (cd a1 && git add -A && git commit -qm x)`), null);
  assert.equal(bash(gate, `W=${OUT}/worktrees; git -C $W/a1 add -A && git -C $W/a1 commit -qm x`), null);
  assert.equal(bash(gate, `OUT=${OUT}; git -C "$OUT/worktrees/a1" add -A`), null);
  assert.match(bash(gate, `git -C $W/a1 reset --hard; W=${OUT}/worktrees`), /never in the person's checkout/);
  assert.match(bash(gate, `cd ${CHECKOUT} && (cd src && git add -A)`), /never in the person's checkout/);
  assert.match(bash(gate, `W=${CHECKOUT}; git -C $W reset --hard`), /never in the person's checkout/);
});

test("a command is read wherever it stands", () => {
  const gate = lead();
  for (const command of [
    "if git push origin main; then echo ok; fi",
    "if true; then :; elif git push origin main; then :; fi",
    "while git push origin main; do sleep 1; done",
    "until git push origin main; do sleep 1; done",
    "/usr/bin/git push origin main",
    "sudo -u me git push origin main",
    "timeout -s KILL 60 git push origin main",
    "find . -name x -exec git push origin main \\;",
    "echo it\\'s; git push origin main; echo 'x'",
    "# don't stop here\ngit push origin main\necho 'done'",
    '"git" push origin main',
    "git >/dev/null push origin main",
    "git 2> /tmp/log push origin main",
    "\\git push origin main",
    "git push \\\n  origin main",
    "bash <<EOF\ngit push origin main\nEOF",
  ]) {
    assert.match(bash(gate, command), /A push names only/, command);
  }
  assert.match(bash(gate, "if gh pr merge 3; then :; fi"), /Nothing is merged/);
  assert.match(bash(gate, "gh 2>/dev/null pr merge 3"), /Nothing is merged/);
  assert.match(bash(gate, "echo `git stash`"), /git stash is refused/);
  assert.match(bash(gate, "while ! gh auth logout; do :; done"), /gh auth logout is refused/);
  assert.match(bash(gate, `if git commit -am x; then :; fi`), /never in the person's checkout/);
  const helper = createGate({ lead: false });
  assert.match(bash(helper, "if gh pr list; then :; fi"), /Only the lead uses gh/);
  assert.match(bash(helper, `cd ${OUT}/worktrees/v && if git commit -m x; then :; fi`), /Only the lead commits/);
  assert.match(bash(helper, `cd ${OUT}/worktrees/v && /usr/bin/git commit -m x`), /Only the lead commits/);
  assert.equal(bash(gate, "command -v gh >/dev/null && which git && ls .git && cat .github/workflows/ci.yml"), null);
});

test("a push cannot be sent elsewhere through git's settings", () => {
  const gate = lead([card("a1")]);
  assert.match(
    bash(gate, "git -c remote.origin.push=refs/heads/agent-ready/a1:refs/heads/main push origin agent-ready/a1"),
    /git -c remote.origin.push is refused/,
  );
  assert.match(bash(gate, "git config remote.origin.push refs/heads/agent-ready/a1:refs/heads/main"), /git config is refused/);
  assert.match(bash(gate, "git config --add alias.x '!sh'"), /git config is refused/);
  assert.match(bash(gate, "git config set user.name x"), /git config is refused/);
  assert.match(
    bash(gate, "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=remote.origin.push GIT_CONFIG_VALUE_0=agent-ready/a1:main git push origin agent-ready/a1"),
    /GIT_CONFIG or the like is refused/,
  );
  assert.equal(bash(gate, "git config --get remote.origin.url && git config user.name && git config --list"), null);
  assert.equal(bash(gate, `cd ${WT} && git -c user.name=ar -c user.email=ar@example.test commit -m x`), null);
});

test("the directory is followed through popd, cd - and a subshell", () => {
  const gate = lead();
  for (const command of [
    `pushd ${WT} >/dev/null; popd >/dev/null; git reset --hard`,
    `(cd ${WT} && git status); git reset --hard`,
    `cd ${WT}; cd -; git reset --hard`,
    `cd ${WT}; cd; git reset --hard`,
    `sh -c "cd ${WT} && git status"; git reset --hard`,
  ]) {
    assert.match(bash(gate, command), /never in the person's checkout/, command);
  }
  assert.equal(bash(gate, `pushd ${CHECKOUT}; popd; cd ${WT}; git reset --hard`, OUT), null);
  assert.equal(bash(gate, `cd ${CHECKOUT}; (cd ${WT} && git add -A && git commit -m x)`), null);
  assert.equal(bash(gate, `cd ${WT}; cd ${CHECKOUT}; cd -; git add -A`), null);
});
