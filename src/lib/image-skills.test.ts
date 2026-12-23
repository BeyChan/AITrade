import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  BUILTIN_IMAGE_SKILLS,
  appendImageSkillEvolution,
  buildCustomImageSkill,
  composeImagePackPrompts,
  composeImagePrompt,
  deleteLocalImageSkill,
  deleteSkillStyleReferenceImage,
  listAvailableImageSkills,
  loadSkillStyleReferenceImages,
  readGlobalVisualRules,
  saveGlobalVisualRules,
  saveLocalImageSkill,
  saveSkillStyleReferenceImage,
} from "./image-skills.ts";

test("BUILTIN_IMAGE_SKILLS provides 5 cross-border studio skills", () => {
  assert.equal(BUILTIN_IMAGE_SKILLS.length, 5);
  assert.deepEqual(
    BUILTIN_IMAGE_SKILLS.map((item) => item.id),
    [
      "amazon-main-white",
      "us-lifestyle-scene",
      "jp-minimal-detail",
      "painpoint-callout-base",
      "packaging-flatlay",
    ],
  );
});

test("listAvailableImageSkills discovers local image skills and ignores non-image skills", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "aitrade-img-skills-"));
  try {
    await mkdir(path.join(tempRoot, "custom-studio"), { recursive: true });
    await writeFile(
      path.join(tempRoot, "custom-studio", "SKILL.md"),
      `---
name: custom-studio
display_name: 自定义棚拍 Skill
description: 专属产品金属质感棚拍规范
image_skill: true
slot: feature_image
aspect_ratio: 16:9
---

## Style Directives
Brushed aluminum studio lighting with subtle rim highlight.

## Negative Directives
plastic glare, fake badges
`,
      "utf8",
    );

    await mkdir(path.join(tempRoot, "unrelated-skill"), { recursive: true });
    await writeFile(
      path.join(tempRoot, "unrelated-skill", "SKILL.md"),
      `---
name: unrelated-skill
description: Not an image skill
---
# Ignore me
`,
      "utf8",
    );

    const skills = await listAvailableImageSkills(tempRoot);
    assert.equal(skills.length, 6);
    const local = skills.find((s) => s.id === "custom-studio");
    assert.ok(local);
    assert.equal(local.source, "local");
    assert.equal(local.slot, "feature_image");
    assert.equal(local.aspectRatio, "16:9");
    assert.match(local.styleDirectives, /Brushed aluminum/);
    assert.match(local.negativeDirectives, /plastic glare/);
    assert.equal(skills.some((s) => s.id === "unrelated-skill"), false);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("listAvailableImageSkills falls back to builtin skills if directory is missing", async () => {
  const skills = await listAvailableImageSkills("/nonexistent/aitrade-skills-path");
  assert.equal(skills.length, BUILTIN_IMAGE_SKILLS.length);
});

test("composeImagePrompt injects reference fidelity, pain points, and claimsToAvoid guardrails", () => {
  const skill = BUILTIN_IMAGE_SKILLS.find((item) => item.id === "painpoint-callout-base")!;
  const composed = composeImagePrompt(skill, {
    productName: "Quiet Stainless Pet Fountain",
    targetCustomer: "Cat owners sensitive to motor noise",
    coreDifferentiator: "Brushless quiet pump & tool-free disassembly",
    specifications: "2.5L 304 stainless steel, 5V USB pump",
    packageContents: "Fountain body, pump, 3 filters, USB cable",
    claimsToAvoid: "FDA approved, 100% silent",
    marketplace: "US",
    topPainPoints: ["pump noise at night", "hard to clean corners"],
    hasReferenceImage: true,
    customInstruction: "Soft warm kitchen counter light",
  });

  assert.equal(composed.slot, "feature_image");
  assert.equal(composed.aspectRatio, "4:5");
  assert.match(composed.prompt, /Reference Anchor Fidelity/);
  assert.match(composed.prompt, /pump noise at night/);
  assert.match(composed.prompt, /Soft warm kitchen counter light/);
  assert.match(composed.negativePrompt, /FDA approved, 100% silent/);
  assert.equal(composed.complianceNotes.length, 4);
});

test("buildCustomImageSkill constructs a custom skill and compiles prompt cleanly", () => {
  const custom = buildCustomImageSkill({
    name: "户外露营冷色调",
    slot: "lifestyle_image",
    aspectRatio: "16:9",
    styleDirectives: "Nordic pine forest campsite at dawn, subtle mist, crisp anodized metal reflections.",
    negativeDirectives: "neon lights, plastic toy look",
  });
  assert.equal(custom.id, "custom");
  assert.equal(custom.source, "custom");
  assert.equal(custom.slot, "lifestyle_image");
  assert.equal(custom.aspectRatio, "16:9");

  const composed = composeImagePrompt(custom, {
    productName: "Titanium Camping Kettle",
    hasReferenceImage: false,
    claimsToAvoid: "unbreakable",
  });
  assert.match(composed.prompt, /户外露营冷色调/);
  assert.match(composed.prompt, /Nordic pine forest campsite/);
  assert.match(composed.negativePrompt, /neon lights, plastic toy look/);
  assert.match(composed.negativePrompt, /unbreakable/);
});

test("saveLocalImageSkill and deleteLocalImageSkill persist and remove local SKILL.md safely", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "aitrade-save-skill-"));
  try {
    const saved = await saveLocalImageSkill(
      {
        name: "极简北欧厨房自然光",
        slot: "lifestyle_image",
        aspectRatio: "4:5",
        styleDirectives: "Sunlit Nordic marble kitchen counter, warm morning shadows, natural textures.",
        negativeDirectives: "watermarks, fake logos",
      },
      tempRoot,
    );

    assert.equal(saved.source, "local");
    assert.equal(saved.name, "极简北欧厨房自然光");
    assert.equal(saved.slot, "lifestyle_image");
    assert.equal(saved.aspectRatio, "4:5");

    const listed = await listAvailableImageSkills(tempRoot);
    assert.ok(listed.some((item) => item.id === saved.id && item.name === "极简北欧厨房自然光"));

    await assert.rejects(() => deleteLocalImageSkill("../escape", tempRoot));
    await assert.rejects(() => deleteLocalImageSkill("amazon-main-white", tempRoot));

    await mkdir(path.join(tempRoot, "non-image-skill"), { recursive: true });
    await writeFile(
      path.join(tempRoot, "non-image-skill", "SKILL.md"),
      "---\nname: non-image-skill\ndescription: keep me\n---\n",
      "utf8",
    );
    await assert.rejects(() => deleteLocalImageSkill("non-image-skill", tempRoot));

    await deleteLocalImageSkill(saved.id, tempRoot);
    const afterDelete = await listAvailableImageSkills(tempRoot);
    assert.equal(afterDelete.some((item) => item.id === saved.id), false);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("full SKILL.md import preserves long body without 500-char truncation and recognizes kind: image", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "aitrade-import-skill-"));
  try {
    // 1. Standard external SKILL.md using `kind: image` (no `image_skill: true` required)
    const longGuidance = "Use directional 45-degree softbox key light with clean rim separation. ".repeat(14);
    await mkdir(path.join(tempRoot, "pro-metal-studio"), { recursive: true });
    await writeFile(
      path.join(tempRoot, "pro-metal-studio", "SKILL.md"),
      `---
name: pro-metal-studio
description: 高阶不锈钢与阳极氧化金属棚拍规范
kind: image
slot: main_image
aspect_ratio: 1:1
---

# Pro Metal Studio

## Style Directives
${longGuidance}

## Camera & Lens
Shoot at 85mm equivalent, f/8, zero distortion.
`,
      "utf8",
    );

    const discovered = await listAvailableImageSkills(tempRoot);
    const external = discovered.find((s) => s.id === "pro-metal-studio");
    assert.ok(external);
    assert.ok((external.bodyMarkdown?.length ?? 0) > 900);
    assert.match(external.bodyMarkdown ?? "", /Shoot at 85mm equivalent/);
    assert.ok(external.styleDirectives.length > 600);

    // 2. Import raw Markdown without frontmatter via saveLocalImageSkill
    const imported = await saveLocalImageSkill(
      {
        rawMarkdown: "# 极简卫浴暖光规范\n\n保持瓷砖哑光纹理与真实水珠折射，严禁出现多余毛巾和塑料反光。",
        slot: "lifestyle_image",
        aspectRatio: "4:5",
      },
      tempRoot,
    );
    assert.equal(imported.name, "极简卫浴暖光规范");
    assert.match(imported.bodyMarkdown ?? "", /严禁出现多余毛巾和塑料反光/);
    assert.match(imported.rawMarkdown ?? "", /image_skill: true/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("appendImageSkillEvolution forks builtin skill override, feeds prompt, and resets cleanly on delete", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "aitrade-evolve-skill-"));
  const rulesPath = path.join(tempRoot, "rules", "visual-rules.md");
  try {
    const evolved = await appendImageSkillEvolution(
      {
        skillId: "amazon-main-white",
        lesson: "不锈钢表面必须保留真实拉丝微反光，禁止渲染成哑光塑料",
        date: "2026-12-23",
      },
      tempRoot,
    );
    assert.equal(evolved.id, "amazon-main-white");
    assert.equal(evolved.source, "local");
    assert.equal(evolved.overridesBuiltin, true);
    assert.deepEqual(evolved.evolutionNotes, [
      "*(2026-12-23)* 不锈钢表面必须保留真实拉丝微反光，禁止渲染成哑光塑料",
    ]);

    const second = await appendImageSkillEvolution(
      {
        skillId: "amazon-main-white",
        lesson: "电源线在主图中必须完全收起隐藏",
        date: "2026-12-23",
      },
      tempRoot,
    );
    assert.equal(second.evolutionNotes?.length, 2);

    const savedRules = await saveGlobalVisualRules("- 美站尺寸统一使用英制英寸与盎司", rulesPath);
    assert.match(savedRules, /英制英寸与盎司/);
    assert.equal(await readGlobalVisualRules(rulesPath), savedRules);

    const composed = composeImagePrompt(second, {
      productName: "304 Stainless Pet Fountain",
      hasReferenceImage: true,
      globalVisualRules: savedRules,
    });
    assert.match(composed.prompt, /Accumulated Skill Corrections/);
    assert.match(composed.prompt, /电源线在主图中必须完全收起隐藏/);
    assert.match(composed.prompt, /Global Visual Red-Lines/);
    assert.match(composed.prompt, /英制英寸与盎司/);

    // Deleting the local override restores the builtin skill cleanly
    await deleteLocalImageSkill("amazon-main-white", tempRoot);
    const restoredList = await listAvailableImageSkills(tempRoot);
    const restored = restoredList.find((item) => item.id === "amazon-main-white");
    assert.ok(restored);
    assert.equal(restored.source, "builtin");
    assert.equal(restored.overridesBuiltin, undefined);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("style-refs upload/load/delete and pack slots parsing work end-to-end", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "aitrade-pack-refs-"));
  try {
    const packSkill = await saveLocalImageSkill(
      {
        name: "美站 3 槽快拍套装",
        rawMarkdown: `---
name: us-3-pack
display_name: 美站 3 槽快拍套装
image_skill: true
slot: main_image
aspect_ratio: 1:1
---

# 美站 3 槽快拍套装

## Style Directives
Crisp North American e-commerce photography with natural rim light.

## 套图槽位
- main_image | 1:1 | 白底英雄主图 | 45 degree hero shot on #FFFFFF
- feature_image | 4:5 | 痛点留白图 | 35% right negative space for copy
- packaging_image | 1:1 | 开箱全家福 | Top-down flatlay with all accessories
`,
      },
      tempRoot,
    );

    assert.equal(packSkill.packSlots?.length, 3);
    assert.equal(packSkill.packSlots?.[1]?.slot, "feature_image");
    assert.equal(packSkill.packSlots?.[1]?.aspectRatio, "4:5");

    const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const uploaded = await saveSkillStyleReferenceImage(
      {
        skillId: packSkill.id,
        bytes: samplePng,
        mimeType: "image/png",
        originalName: "hero-lighting.png",
      },
      tempRoot,
    );
    assert.equal(uploaded.skill.styleRefFiles?.length, 1);

    const loadedRefs = await loadSkillStyleReferenceImages(packSkill.id, tempRoot);
    assert.equal(loadedRefs.length, 1);
    assert.equal(loadedRefs[0]!.mimeType, "image/png");

    const packPlan = composeImagePackPrompts(uploaded.skill, {
      productName: "Stainless Pet Fountain",
      hasReferenceImage: true,
    });
    assert.equal(packPlan.length, 3);
    assert.equal(packPlan[0]!.composed.slot, "main_image");
    assert.equal(packPlan[1]!.composed.aspectRatio, "4:5");
    assert.ok(packPlan[0]!.composed.complianceNotes.some((n) => n.includes("风格参考样片")));

    const afterDelete = await deleteSkillStyleReferenceImage(packSkill.id, uploaded.fileName, tempRoot);
    assert.equal(afterDelete.styleRefFiles?.length ?? 0, 0);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
