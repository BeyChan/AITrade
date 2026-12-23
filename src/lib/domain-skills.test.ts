import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  BUILTIN_DOMAIN_SKILLS,
  appendDomainSkillEvolution,
  composeDomainSystemPrompt,
  deleteLocalDomainSkill,
  listAvailableDomainSkills,
  readGlobalIronRules,
  saveGlobalIronRules,
  saveLocalDomainSkill,
} from "./domain-skills.ts";
import {
  deleteLocalVideoSkill,
  listAvailableVideoSkills,
  saveLocalVideoSkill,
} from "./video-skills.ts";

test("BUILTIN_DOMAIN_SKILLS exposes listing, competitor verdict, red-team, and copilot skills", () => {
  assert.deepEqual(
    BUILTIN_DOMAIN_SKILLS.map((s) => s.id),
    ["listing-geo", "competitor-verdict", "competitor-red-team", "copilot-chief"],
  );
});

test("domain-skills isolates image/video skills in shared .agents/skills/ and supports evolution + reset", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "aitrade-domain-skills-"));
  const rulesPath = path.join(tempRoot, "rules", "iron-rules.md");
  try {
    // Shared directory contains an image skill and a video skill — domain registry must ignore both.
    await mkdir(path.join(tempRoot, "photo-skill"), { recursive: true });
    await writeFile(
      path.join(tempRoot, "photo-skill", "SKILL.md"),
      "---\nname: photo-skill\nimage_skill: true\n---\n# Photo\n",
      "utf8",
    );
    const savedVideo = await saveLocalVideoSkill(
      {
        name: "极简环绕运镜",
        aspectRatio: "16:9",
        durationSec: 5,
        motionDirectives: "Slow smooth orbit preserving geometry.",
      },
      tempRoot,
    );
    const videoList = await listAvailableVideoSkills(tempRoot);
    assert.ok(videoList.some((v) => v.id === savedVideo.id));

    const initialDomainSkills = await listAvailableDomainSkills(tempRoot);
    assert.equal(initialDomainSkills.length, BUILTIN_DOMAIN_SKILLS.length);
    assert.equal(initialDomainSkills.some((s) => s.id === "photo-skill"), false);

    // Evolve builtin red-team skill → materializes override
    const evolved = await appendDomainSkillEvolution(
      {
        skillId: "competitor-red-team",
        lesson: "带电饮水产品必须核查 UL 1310 电源适配器与 NSF/SDWA 饮水设备误杀风险",
        date: "2026-12-23",
      },
      tempRoot,
    );
    assert.equal(evolved.source, "local");
    assert.equal(evolved.overridesBuiltin, true);
    assert.equal(evolved.evolutionNotes.length, 1);

    // Import custom listing skill
    const imported = await saveLocalDomainSkill(
      {
        name: "日站极简文案规范",
        domain: "listing",
        rawMarkdown: "# 日站极简文案规范\n\n强调收纳尺寸（cm）与细节做工，克制表达不夸大。",
      },
      tempRoot,
    );
    assert.equal(imported.domain, "listing");
    assert.match(imported.bodyMarkdown, /收纳尺寸/);

    // Global iron rules + hard contract composition
    const rules = await saveGlobalIronRules("- 严禁口算利润，缺实价不发 GO", rulesPath);
    assert.equal(await readGlobalIronRules(rulesPath), rules);

    const prompt = composeDomainSystemPrompt({
      hardContract: "只输出严格 JSON：{\"verdict\":\"HOLD\"}",
      skill: evolved,
      ironRules: rules,
      runtimeConstraints: "当前售价 $48.99",
    });
    assert.ok(prompt.startsWith("只输出严格 JSON"));
    assert.match(prompt, /UL 1310/);
    assert.match(prompt, /严禁口算利润/);
    assert.match(prompt, /当前售价 \$48\.99/);
    assert.match(prompt, /契约优先级/);

    // Delete builtin override restores default; delete video skill works cleanly in shared root
    await deleteLocalDomainSkill("competitor-red-team", tempRoot);
    const restored = (await listAvailableDomainSkills(tempRoot)).find((s) => s.id === "competitor-red-team");
    assert.equal(restored?.source, "builtin");
    await deleteLocalVideoSkill(savedVideo.id, tempRoot);
    const videoAfterDelete = await listAvailableVideoSkills(tempRoot);
    assert.equal(videoAfterDelete.some((v) => v.id === savedVideo.id), false);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
