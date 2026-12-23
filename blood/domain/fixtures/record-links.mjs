// Writes the tests of pull_request, telemetry, thread_link, brief_lint, approval, attachment and js_uri
// from the TS answers.
// Run from the repository root: node --no-warnings blood/domain/fixtures/record-links.mjs
import { domainImport, list, lit, opt, shown, suite } from "./blood-test.mjs";

const pull = await domainImport("pull-request.ts");
const telemetry = await domainImport("telemetry.ts");
const links = await domainImport("thread-link.ts");
const brief = await domainImport("brief-lint.ts");
const approval = await domainImport("approval.ts");
const attachment = await domainImport("attachment.ts");

const p = suite("pull_request");
const remotes = [
  null, "", "https://github.com/acme/demo.git", "https://github.com/acme/demo", "https://GitHub.com/acme/demo/", "http://user:pw@github.com:8080/acme/demo.git/",
  "git@github.com:acme/demo.git", " git@github.com:acme/demo ", "git@github.com:/acme/demo", "git@GitHub.com:acme/demo.git", "ssh://git@github.com/acme/demo.git", "ssh://git@GitHub.com/acme/demo", "git://github.com/acme/demo.git",
  "https://example.test/acme/demo", "https://github.com/acme", "https://github.com/acme/demo/tree/main", "https://github.com//acme/demo", "https://github.com/acme//demo", "https://github.com/a b/demo", "https://github.com/acme/../x/demo", "https://github.com/acme/ñ",
  "https://github.com/acme/demo?x=1#y", "file:///github.com/acme/demo", "C:/repos/demo", "../demo", "git@github.com:acme/demo.git.git", "https://github.com/acme/.git", "github.com/acme/demo", "https://www.github.com/acme/demo", "work@github.com:acme/de mo",
];
p.test("GitHub remotes name their repository", remotes.flatMap((r) => {
  const found = pull.githubRepository(r);
  return [
    [`repository_text(${opt(r)})`, found === null ? "none" : `${found.owner}|${found.name}`],
    [`shown(github_repo_url(${opt(r)}))`, shown(pull.githubRepoUrl(r))],
  ];
}));
const refs = ["12", "#12", " #12 ", "#", "12a", "007", "https://github.com/acme/demo/pull/7", " https://example.test/x ", "ftp://example.test/x", "example.test/x", "", "https://", "ssh:foo", "http:example.test", "javascript:1", "x y"];
p.test("a pull request reference resolves to a URL", refs.flatMap((ref) => [remotes[2], null].map((r) => [`shown(pull_request_href(${lit(ref)}, ${opt(r)}))`, shown(pull.pullRequestHref(ref, r))])));
p.test("the number of a pull request URL", ["https://github.com/a/b/pull/7", "https://github.com/a/b/pull/7/files", "https://x/pull/7?x", "https://x/pull/7#a", "https://x/pull/7a", "https://x/pulls/7", "/pull/08"].map((h) => [`shown_number(pull_request_number(${lit(h)}))`, shown(pull.pullRequestNumber(h))]));
const names = ["main", "feature/x y", "feature/ñ#1", "a//b", "it's(a)*!~", "100%", "😀/+&=?"];
p.test("tree and commit URLs encode what they name", names.flatMap((n) => [
  [`repository_tree_url("https://github.com/a/b", ${lit(n)})`, pull.repositoryTreeUrl("https://github.com/a/b", n)],
  [`repository_commit_url("https://github.com/a/b", ${lit(n)})`, pull.repositoryCommitUrl("https://github.com/a/b", n)],
]));
p.write([`priv fn repository_text(remote: Option<str>) -> str {
    if github_repository(remote) is .Some(found) { "\${found.owner}|\${found.name}" } else { "none" }
}`]);

const t = suite("telemetry");
const ids = ["", "a", "cheap", "claude-sonnet-5-5", "zai/glm-5.3", "ñandú", "😀", "日本", "x".repeat(300)];
t.test("an id keeps its hashed colour", ids.map((id) => [`"\${hashed_color_index(${lit(id)})}"`, telemetry.hashedColorIndex(id)]));
const views = [[], ["plan", "auto", "cheap"], ["b", "a", "b"], ["a", "b", "c", "d", "e"], ["f", "e", "d", "c", "b", "a"], ["😀", "\uffee", "Z", "z", "é", "1"]];
t.test("the entities of a view get colours", views.map((v) => [`colors_text(${list(v)})`, [...telemetry.colorIndexes(v)].map(([id, n]) => `${id}=${n}`).join(" ")]));
t.write([`priv fn colors_text(ids: Vec<str>) -> str { std.text.join(["$id=$color" for (id, color) in color_indexes(ids).entries()], " ") }`]);

const l = suite("thread_link");
const ENV = "4c1f0a72-2f6d-4d38-9f59-2a7b2d1c8e11";
const threads = [
  `t3-thread://v2/${ENV}/thread:delegated-task:command%3Amcp%3A8f2a1c`, `  t3-thread://v2/${ENV}/thread:a/\n`, `T3-THREAD://V2/${ENV}/x`, "", "t3-thread://v2/", `t3-thread://v2/${ENV}`, `t3-thread://v2/${ENV}/a/b`, `t3-thread://v3/${ENV}/a`,
  "t3-thread://v2/%zz/a", "t3-thread://v2/a/%ff", "t3-thread://v2/a/%C3%B1+x", "t3-thread://v2/a/b?c", "t3-thread://v2/a/b#c", `t3code://threads/${ENV}/a`, "https://example.test/threads/a/b", "t3-thread:", "t3-thread://v2/a/%", "t3-thread://v2/ñ/😀",
];
l.test("thread links name their environment and thread", threads.flatMap((s) => {
  const found = links.parseThreadLink(s);
  return [[`link_text(${lit(s)})`, found === null ? "none" : `${found.environment}|${found.thread}`], [`"\${has_thread_link_scheme(${lit(s)})}"`, links.hasThreadLinkScheme(s)]];
}));
l.write([`priv fn link_text(link: str) -> str {
    if parse_thread_link(link) is .Some(found) { "\${found.environment}|\${found.thread}" } else { "none" }
}`]);

const b = suite("brief_lint");
const DEFINER = "# Worker brief\n\nDo not name a UI library or SDK in the brief.\n\nNever patch installed library versions.\n";
const wordings = ["Never add a dependency", "### FORBIDDEN: change the lockfile", "> 1. Do not run the formatter", "It's wrong, don't do it", "It’s wrong, don’t do it", "You must not edit generated files", "You may not bump versions", "No extra SDK beyond the scaffold", "Editing the lockfile is prohibited", "- [ ] May not skip tests", "> > * [x] 2) never", "Add the tests.", "This is not required.", "Whenever the build fails, retry once.", "No. It goes beyond.", "nobody beyond", "Never añadas ÉL №5 ½ x² कि 日本 😀 _a_", "do\u00a0not", "-never", "1.never", "[x]never"].join("\n");
const briefs = [
  [DEFINER, `${DEFINER}\nDo not add, name or pin any UI library or SDK beyond what the scaffold installs\n`],
  ["  -   NEVER  name a UI library.\n", "* **Never name a UI library**\n"],
  ["Do not name a UI library or SDK in the brief.\n", "Do not name a UI library.\n"],
  [DEFINER, "- Do not name a UI library or SDK in the brief.\n- Never edit the lockfile\n"],
  ["", wordings],
  [wordings, wordings],
  ["Do not name a UI library.\r\n", "Do not name a UI library.\r\n\r\nMust not pin versions.\r\n"],
  ["", ""],
];
b.test("a worker brief is checked against its source", briefs.map(([source, worker]) => [`nf.contracts.encode(lint_brief(${lit(source)}, ${lit(worker)}))`, JSON.stringify(brief.lintBrief(source, worker))]));
b.write();

const a = suite("approval");
const criteria = ["Approved by the user", "The user's explicit approval is recorded", "The customer’s final sign-off", "Reviewer approves the copy", "Needs sign off from a stakeholder", "A stakeholder signs off on the flow", "signed-off by an owner", "Approval, after a long discussion about it, from the client", "Approval of every one of the many screens that we show, by the user", "approved. By the user", "approved\nby the user", "The board lists design tasks", "The user can filter the list", "The user can approve requests from the settings page", "superuser approval", "The users approval", "Approved by users", "human written approval", "APPROVED BY A PERSON"];
a.test("criteria that ask a person to approve", criteria.map((c) => [`"\${asks_for_person_approval(${lit(c)})}"`, approval.asksForPersonApproval(c)]));
a.write();

const f = suite("attachment");
const files = ["a.png", "a.PNG", "dir/b.jpeg", "dir.x/b", ".png", "a.", "a.b.webm", "x\\y.mov", "x.y\\z", "..", "...", "a..", "", "a.mkv ", "ñ.GIF"];
f.test("attachments are told apart by extension", files.map((x) => [`"\${attachment_extension(${lit(x)})} \${is_screenshot_file(${lit(x)})} \${is_recording_file(${lit(x)})}"`, `${attachment.attachmentExtension(x)} ${attachment.isScreenshotFile(x)} ${attachment.isRecordingFile(x)}`]));
const HASH = "0123456789abcdef".repeat(4);
const titles = ["Board light", " My  File -- (v2).final ", "...", "", "ñandú", "-a-", "A_b.C", "日本語 x", "a  -  b"];
f.test("a copy is named by its content", titles.map((x) => [`attachment_file_name(${lit(x)}, ".png", ${lit(HASH)})`, attachment.attachmentFileName(x, ".png", HASH)]));
f.test("where an attempt's files go", ["C:/data/nf", "C:\\data\\nf\\", "C:/data/../x/./nf", "\\\\host\\share\\nf"].map((home) => [`artifact_directory(${lit(home)}, "My App", "NF-001", "NF-001-A1")`, attachment.artifactDirectory(home, "My App", "NF-001", "NF-001-A1")]));
f.write();

const j = suite("js_uri");
const strings = ["a b", "ñ/é", "!'()*~-_.", "😀", "%", "+&=?#", "\u0000\n"];
j.test("URI components encode like Node", strings.map((s) => [`encode_uri_component(${lit(s)})`, encodeURIComponent(s)]));
const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};
j.test("URI components decode like Node", ["a%20b", "%C3%B1", "%c3%b1", "%", "%1", "%zz", "%ff", "%C3", "a+b", "%ED%A0%80", "%F0%9F%98%80", "", "ñ%2F"].map((s) => [`shown(decode_uri_component(${lit(s)}))`, shown(decode(s))]));
j.write();
