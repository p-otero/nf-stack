import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listSkills, parseSkillFrontmatter } from "../src/system/skills.ts";

const SKILLS = join(import.meta.dir, "..", "..", "..", "skills");

describe("shipped skills", () => {
  test("every SKILL.md frontmatter parses", () => {
    const names = listSkills(SKILLS);
    expect(names.length).toBeGreaterThan(0);
    const broken = names.flatMap((name) => {
      try {
        parseSkillFrontmatter(name, readFileSync(join(SKILLS, name, "SKILL.md"), "utf8"));
        return [];
      } catch (error) {
        return [`${name}: ${error instanceof Error ? error.message : String(error)}`];
      }
    });
    expect(broken).toEqual([]);
  });
});
